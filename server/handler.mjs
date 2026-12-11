// Token Scout proxy: the app never sees the CoinGecko API key.
// Standard fetch handler (Request -> Response): runs on Vercel Edge, Cloudflare Workers, Deno or Node 18+.
// GET /api/token?address=<solana mint>  -> compact JSON with everything the app needs for one report.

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

  // Recent trades in the deepest pool -> sell pressure in plain numbers.
  let trades = null
  const top = [...poolList].sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0]
  if (top?.address) {
    const t = await cg(`/networks/${NET}/pools/${top.address}/trades`, key).catch(() => null)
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
const FIATS = ['usd', 'eur', 'uah', 'gbp', 'pln', 'try', 'inr', 'brl', 'ngn', 'jpy']
let fx = null
async function fiatRates(key) {
  if (fx && Date.now() - fx.at < 10 * 60 * 1000) return fx.body
  const base = key ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3'
  const headers = key ? { 'x-cg-pro-api-key': key } : {}
  const r = await fetch(`${base}/simple/price?ids=usd-coin&vs_currencies=${FIATS.join(',')}`, { headers })
  if (!r.ok) throw Object.assign(new Error(`coingecko ${r.status} on simple/price`), { rateLimited: r.status === 429 })
  const usdc = (await r.json())['usd-coin'] ?? {}
  const perUsd = usdc.usd ? Object.fromEntries(FIATS.filter((f) => usdc[f]).map((f) => [f, usdc[f] / usdc.usd])) : {}
  fx = { at: Date.now(), body: { base: 'usd', rates: perUsd, fetchedAt: new Date().toISOString() } }
  return fx.body
}

export async function handle(request, env = {}) {
  const url = new URL(request.url)
  if (url.pathname.endsWith('/health')) return json({ ok: true })
  const key = env.COINGECKO_API_KEY || (typeof process !== 'undefined' ? process.env.COINGECKO_API_KEY : '') || ''

  try {
    if (url.pathname.endsWith('/fx')) return json(await fiatRates(key))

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
