// Token Scout proxy: the app never sees the CoinGecko API key.
// Standard fetch handler (Request -> Response): runs on Vercel Edge, Cloudflare Workers, Deno or Node 18+.
// GET /api/token?address=<solana mint>  -> compact JSON with everything the app needs for one report.
// GET /api/radar?kind=trending|new      -> up to 20 trending / new Solana pools with a quick risk score.

const PRO = 'https://pro-api.coingecko.com/api/v3/onchain'
const PUBLIC = 'https://api.geckoterminal.com/api/v2'
const NET = 'solana'
const CACHE_SECONDS = 60
const cache = new Map() // address -> { at, body }

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

async function cg(path, key) {
  const url = (key ? PRO : PUBLIC) + path
  const headers = { accept: 'application/json' }
  if (key) headers['x-cg-pro-api-key'] = key
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers })
    if (r.status === 404) return null
    if (r.status === 429 && attempt < 2) {
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1))) // rate limit: back off and retry
      continue
    }
    if (r.status === 429) throw Object.assign(new Error('rate limited'), { rateLimited: true })
    if (!r.ok) throw new Error(`coingecko ${r.status} on ${path.split('?')[0]}`)
    return r.json()
  }
}

export async function buildReport(address, key) {
  const [info, token, pools] = await Promise.all([
    cg(`/networks/${NET}/tokens/${address}/info`, key),
    cg(`/networks/${NET}/tokens/${address}`, key),
    cg(`/networks/${NET}/tokens/${address}/pools?page=1`, key),
  ])
  if (!info && !token) return null

  const ia = info?.data?.attributes ?? {}
  const ta = token?.data?.attributes ?? {}
  const poolList = (pools?.data ?? []).slice(0, 5).map((p) => {
    const a = p.attributes ?? {}
    const tx = a.transactions?.h24 ?? {}
    return {
      address: a.address,
      name: a.name,
      dex: p.relationships?.dex?.data?.id ?? null,
      liquidityUsd: num(a.reserve_in_usd),
      createdAt: a.pool_created_at ?? null,
      buys24: num(tx.buys),
      sells24: num(tx.sells),
      volume24: num(a.volume_usd?.h24),
      priceChange24: num(a.price_change_percentage?.h24),
    }
  })

  // Deepest pool: recent trades (sell pressure) + pool detail (locked liquidity); top holders. All in parallel, all optional.
  let trades = null
  const byDepth = [...poolList].filter((p) => p.address).sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
  const top = byDepth[0]
  // Locked liquidity is only in the pool detail and is often null for some pools: check the 3 deepest, use the deepest that reports it.
  const [t, holders, ...details] = await Promise.all([
    top ? cg(`/networks/${NET}/pools/${top.address}/trades`, key).catch(() => null) : null,
    cg(`/networks/${NET}/tokens/${address}/top_holders`, key).catch(() => null),
    ...byDepth.slice(0, 3).map((p) => cg(`/networks/${NET}/pools/${p.address}`, key).catch(() => null)),
  ])
  const lockIdx = details.findIndex((d) => num(d?.data?.attributes?.locked_liquidity_percentage) !== null)
  const lockedLiquidityPct = lockIdx >= 0 ? num(details[lockIdx].data.attributes.locked_liquidity_percentage) : null
  const lockedLiquidityPool = lockIdx >= 0 ? byDepth[lockIdx].address : null
  const topHolders = (Array.isArray(holders?.data?.attributes?.holders) ? holders.data.attributes.holders : [])
    .slice(0, 10)
    .map((h, i) => ({ rank: num(h.rank) ?? i + 1, address: String(h.address ?? ''), label: h.label ?? null, pct: num(h.percentage) }))
    .filter((h) => h.address && h.pct !== null)
  {
    const list = t?.data ?? []
    if (list.length) {
      let buys = 0, sells = 0, buyUsd = 0, sellUsd = 0
      for (const x of list) {
        const a = x.attributes ?? {}
        const usd = num(a.volume_in_usd) ?? 0
        if (a.kind === 'buy') { buys++; buyUsd += usd } else { sells++; sellUsd += usd }
      }
      trades = { pool: top.name, count: list.length, buys, sells, buyUsd, sellUsd }
    }
  }

  const dist = ia.holders?.distribution_percentage ?? {}
  return {
    source: key ? 'coingecko-pro' : 'coingecko-public',
    fetchedAt: new Date().toISOString(),
    token: {
      address,
      name: ia.name ?? ta.name ?? null,
      symbol: ia.symbol ?? ta.symbol ?? null,
      image: ia.image?.small ?? ia.image_url ?? ta.image_url ?? null,
      coingeckoId: ia.coingecko_coin_id ?? ta.coingecko_coin_id ?? null,
      priceUsd: num(ta.price_usd),
      fdvUsd: num(ta.fdv_usd),
      marketCapUsd: num(ta.market_cap_usd),
      gtScore: num(ia.gt_score),
      gtVerified: ia.gt_verified ?? null,
      mintAuthority: ia.mint_authority ?? null,
      freezeAuthority: ia.freeze_authority ?? null,
      isHoneypot: ia.is_honeypot ?? null,
      holdersCount: num(ia.holders?.count),
      top10Pct: num(dist.top_10),
      devHoldingPct: num(ia.developer_holding_percentage),
      websites: ia.websites ?? [],
      twitter: ia.twitter_handle ?? null,
      lockedLiquidityPct,
      lockedLiquidityPool,
      topHolders,
    },
    pools: poolList,
    trades,
  }
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': `public, max-age=${CACHE_SECONDS}`,
      ...extra,
    },
  })
}

async function cachedReport(address, key) {
  const hit = cache.get(address)
  if (hit && Date.now() - hit.at < CACHE_SECONDS * 1000) return hit.body
  const body = await buildReport(address, key)
  if (body) {
    cache.set(address, { at: Date.now(), body })
    if (cache.size > 500) cache.delete(cache.keys().next().value)
  }
  return body
}

// Fiat rates for the currency switch: price of 1 USD in each currency (via CoinGecko's USDC price).
const FIATS = ['usd', 'eur', 'gbp', 'jpy', 'cny', 'inr', 'brl', 'try', 'pln', 'uah', 'ngn']
let fx = null
async function fiatRates(key) {
  if (fx && Date.now() - fx.at < 10 * 60 * 1000) return fx.body
  const base = key ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3'
  const headers = key ? { 'x-cg-pro-api-key': key } : {}
  const r = await fetch(`${base}/simple/price?ids=usd-coin&vs_currencies=${FIATS.join(',')}`, { headers })
  if (!r.ok) throw Object.assign(new Error(`coingecko ${r.status} on simple/price`), { rateLimited: r.status === 429 })
  const usdc = (await r.json())['usd-coin'] ?? {}
  const perUsd = usdc.usd ? Object.fromEntries(FIATS.filter((f) => usdc[f]).map((f) => [f, usdc[f] / usdc.usd])) : {}
  // Crypto units: how many SOL / BTC / ETH one US dollar buys.
  const cr = await fetch(`${base}/simple/price?ids=solana,bitcoin,ethereum&vs_currencies=usd`, { headers })
  if (cr.ok) {
    const p = await cr.json()
    for (const [id, sym] of [['solana', 'sol'], ['bitcoin', 'btc'], ['ethereum', 'eth']]) {
      if (p[id]?.usd) perUsd[sym] = 1 / p[id].usd
    }
  }
  fx = { at: Date.now(), body: { base: 'usd', rates: perUsd, fetchedAt: new Date().toISOString() } }
  return fx.body
}

// ---------- Radar: trending / new Solana pools with a quick risk score ----------
const RADAR_SECONDS = 90
const radarCache = new Map() // kind -> { at, body }
const radarInflight = new Map() // kind -> Promise (dedupe concurrent cold requests)
const PENALTY = { ok: 0, unknown: 5, warn: 12, danger: 30 }

function yesNo(v) {
  if (v === null || v === undefined) return null
  const s = String(v).toLowerCase()
  if (s === 'yes' || s === 'true') return 'yes'
  if (s === 'no' || s === 'false') return 'no'
  return null
}

function shortUsd(n) {
  if (n === null || n === undefined) return 'n/a'
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`
  return `$${Math.round(n)}`
}

// Same spirit as the app's engine (src/features/scout/risk.ts), on the data a pool list + token info gives.
export function quickAssess({ liquidityUsd, ageHours, priceChange24, info }) {
  const flags = [] // { level, text, order }
  const add = (level, text, order) => flags.push({ level, text, order })
  const ia = info?.data?.attributes
  if (!ia) {
    for (const t of ['mint', 'freeze', 'holders']) add('unknown', null, 9)
  } else {
    const mint = yesNo(ia.mint_authority)
    add(mint === 'yes' ? 'danger' : mint === 'no' ? 'ok' : 'unknown', 'Mint authority active', 1)
    const freeze = yesNo(ia.freeze_authority)
    add(freeze === 'yes' ? 'danger' : freeze === 'no' ? 'ok' : 'unknown', 'Freeze authority active', 1)
    const hp = yesNo(ia.is_honeypot)
    if (hp === 'yes') add('danger', 'Flagged as honeypot', 0)
    else if (hp === 'no') add('ok', null, 9)
    const top10 = num(ia.holders?.distribution_percentage?.top_10)
    if (top10 === null) add('unknown', null, 9)
    else add(top10 > 70 ? 'danger' : top10 > 45 ? 'warn' : 'ok', `Top 10 hold ${Math.round(top10)}%`, 3)
    const gt = num(ia.gt_score)
    if (gt !== null) add(gt < 25 ? 'warn' : 'ok', `Trust score ${Math.round(gt)}/100`, 5)
  }
  if (liquidityUsd === null) add('danger', 'No liquidity data', 2)
  else add(liquidityUsd < 10_000 ? 'danger' : liquidityUsd < 100_000 ? 'warn' : 'ok', `Liquidity ${shortUsd(liquidityUsd)}`, 2)
  if (ageHours !== null) {
    const age = ageHours < 1 ? 'Pool <1h old' : ageHours < 24 ? `Pool ${Math.round(ageHours)}h old` : `Pool ${Math.round(ageHours / 24)}d old`
    add(ageHours < 24 ? 'danger' : ageHours < 24 * 7 ? 'warn' : 'ok', age, 2)
  }
  if (priceChange24 !== null && priceChange24 < -30) add('warn', `Price ${Math.round(priceChange24)}% in 24h`, 4)

  const score = Math.round(Math.max(0, Math.min(100, 100 - flags.reduce((s, f) => s + PENALTY[f.level], 0))))
  const hasDanger = flags.some((f) => f.level === 'danger')
  const level = hasDanger || score < 45 ? 'danger' : score < 75 ? 'warn' : 'ok'
  const rank = { danger: 0, warn: 1 }
  const reasons = flags
    .filter((f) => (f.level === 'danger' || f.level === 'warn') && f.text)
    .sort((a, b) => rank[a.level] - rank[b.level] || a.order - b.order)
    .slice(0, 3)
    .map((f) => f.text)
  if (!ia && reasons.length < 3) reasons.push('Token checks unavailable')
  return { quickScore: score, quickLevel: level, reasons }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let i = 0
  const worker = async () => {
    while (i < items.length) {
      const idx = i++
      out[idx] = await fn(items[idx], idx)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

export async function buildRadar(kind, key) {
  const path = kind === 'new' ? 'new_pools' : 'trending_pools'
  const res = await cg(`/networks/${NET}/${path}?page=1`, key)
  const seen = new Set()
  const pools = []
  for (const p of res?.data ?? []) {
    const id = p.relationships?.base_token?.data?.id ?? ''
    const mint = id.startsWith(`${NET}_`) ? id.slice(NET.length + 1) : null
    if (!mint || seen.has(mint)) continue
    seen.add(mint)
    pools.push({ mint, p })
    if (pools.length >= 20) break
  }
  const now = Date.now()
  const items = await mapLimit(pools, 5, async ({ mint, p }) => {
    const a = p.attributes ?? {}
    const tx = a.transactions?.h24 ?? {}
    const info = await cg(`/networks/${NET}/tokens/${mint}/info`, key).catch(() => null)
    const ia = info?.data?.attributes ?? {}
    const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN
    const ageHours = Number.isFinite(created) ? Math.round(((now - created) / 3_600_000) * 10) / 10 : null
    const liquidityUsd = num(a.reserve_in_usd)
    const priceChange24 = num(a.price_change_percentage?.h24)
    const poolName = a.name ?? null
    return {
      address: mint,
      symbol: ia.symbol ?? (poolName ? poolName.split(' / ')[0] : null),
      name: ia.name ?? null,
      image: ia.image?.small ?? ia.image_url ?? null,
      poolAddress: a.address ?? null,
      poolName,
      dex: p.relationships?.dex?.data?.id ?? null,
      priceUsd: num(a.base_token_price_usd),
      liquidityUsd,
      volume24: num(a.volume_usd?.h24),
      priceChange24,
      ageHours,
      buys24: num(tx.buys),
      sells24: num(tx.sells),
      ...quickAssess({ liquidityUsd, ageHours, priceChange24, info }),
    }
  })
  return { kind, fetchedAt: new Date().toISOString(), items }
}

async function cachedRadar(kind, key) {
  const hit = radarCache.get(kind)
  if (hit && Date.now() - hit.at < RADAR_SECONDS * 1000) return hit.body
  if (radarInflight.has(kind)) return radarInflight.get(kind)
  const pr = buildRadar(kind, key)
    .then((body) => {
      radarCache.set(kind, { at: Date.now(), body })
      return body
    })
    .finally(() => radarInflight.delete(kind))
  radarInflight.set(kind, pr)
  return pr
}

export async function handle(request, env = {}) {
  const url = new URL(request.url)
  if (url.pathname.endsWith('/health')) return json({ ok: true })
  const key = env.COINGECKO_API_KEY || (typeof process !== 'undefined' ? process.env.COINGECKO_API_KEY : '') || ''

  try {
    if (url.pathname.endsWith('/fx')) return json(await fiatRates(key))

    // Radar: trending or brand-new Solana pools, each with a quick risk score.
    if (url.pathname.endsWith('/radar')) {
      const kind = url.searchParams.get('kind') === 'new' ? 'new' : 'trending'
      return json(await cachedRadar(kind, key), 200, { 'cache-control': `public, max-age=${RADAR_SECONDS}` })
    }

    // Wallet check: many tokens at once (the app sends the mints it found in the connected wallet).
    if (url.pathname.endsWith('/portfolio')) {
      const list = [...new Set((url.searchParams.get('addresses') || '').split(',').map((s) => s.trim()))]
        .filter((a) => BASE58.test(a))
        .slice(0, 20)
      if (!list.length) return json({ error: 'No valid token addresses.' }, 400)
      const reports = {}
      const queue = [...list]
      const worker = async () => {
        while (queue.length) {
          const a = queue.shift()
          try {
            reports[a] = await cachedReport(a, key)
          } catch (e) {
            reports[a] = { error: e.rateLimited ? 'rate limited' : 'unavailable' }
          }
        }
      }
      await Promise.all([worker(), worker(), worker()])
      return json({ reports })
    }

    const address = (url.searchParams.get('address') || '').trim()
    if (!BASE58.test(address)) return json({ error: 'Not a valid Solana token address.' }, 400)
    const body = await cachedReport(address, key)
    if (!body) return json({ error: 'CoinGecko has no onchain data for this address on Solana.' }, 404)
    return json(body)
  } catch (e) {
    if (e.rateLimited) return json({ error: 'Too many requests right now. Please try again in a minute.' }, 429)
    return json({ error: 'Data provider error, try again in a moment.', detail: String(e.message || e) }, 502)
  }
}

export default { fetch: handle } // Cloudflare Workers / Deno style
