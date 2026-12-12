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

// timeoutMs: only for optional calls (their callers .catch() to null), so a slow provider cannot stall the report.
async function cg(path, key, timeoutMs = 0) {
  const url = (key ? PRO : PUBLIC) + path
  const headers = { accept: 'application/json' }
  if (key) headers['x-cg-pro-api-key'] = key
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, timeoutMs ? { headers, signal: AbortSignal.timeout(timeoutMs) } : { headers })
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

// ---------- On-chain extras: Token-2022 extensions, mutable metadata, Jupiter verified ----------
// Every extra is optional: any error or a 2.5 s timeout gives null and never breaks the report.
const EXTRA_TIMEOUT_MS = 2500
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'
const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112', // SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
])

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function b58decode(s) {
  let n = 0n
  for (const c of s) {
    const i = B58.indexOf(c)
    if (i < 0) throw new Error('bad base58')
    n = n * 58n + BigInt(i)
  }
  const bytes = []
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n }
  for (const c of s) { if (c === '1') bytes.unshift(0); else break }
  return Uint8Array.from(bytes)
}
function b58encode(bytes) {
  let n = 0n
  for (const b of bytes) n = (n << 8n) | BigInt(b)
  let out = ''
  while (n > 0n) { out = B58[Number(n % 58n)] + out; n /= 58n }
  for (const b of bytes) { if (b === 0) out = '1' + out; else break }
  return out
}

// ed25519 "is this 32-byte string a valid curve point" (a PDA must NOT be on the curve).
const P = 2n ** 255n - 19n
const modp = (a) => ((a % P) + P) % P
function powp(b, e) {
  let r = 1n
  b = modp(b)
  while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n }
  return r
}
const ED_D = modp(-121665n * powp(121666n, P - 2n))
const SQRT_M1 = powp(2n, (P - 1n) / 4n)
function isOnCurve(bytes) {
  let y = 0n
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i])
  const sign = y >> 255n
  y &= (1n << 255n) - 1n
  if (y >= P) return false
  const y2 = (y * y) % P
  const u = modp(y2 - 1n)
  const v = modp(ED_D * y2 + 1n)
  const v3 = (((v * v) % P) * v) % P
  const v7 = (((v3 * v3) % P) * v) % P
  let x = (((u * v3) % P) * powp(u * v7, (P - 5n) / 8n)) % P
  const vx2 = (v * ((x * x) % P)) % P
  if (vx2 === modp(-u)) x = (x * SQRT_M1) % P
  else if (vx2 !== u) return false
  if (x === 0n && sign === 1n) return false
  return true
}

async function findPda(seeds, programId) {
  const prog = b58decode(programId)
  const tail = new TextEncoder().encode('ProgramDerivedAddress')
  for (let bump = 255; bump >= 0; bump--) {
    const parts = [...seeds, Uint8Array.of(bump), prog, tail]
    const buf = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
    let o = 0
    for (const p of parts) { buf.set(p, o); o += p.length }
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
    if (!isOnCurve(h)) return b58encode(h)
  }
  throw new Error('no PDA')
}

function rpcUrl(env) {
  return env.SOLANA_RPC || (typeof process !== 'undefined' ? process.env.SOLANA_RPC : '') || 'https://api.mainnet-beta.solana.com'
}

async function rpc(env, method, params) {
  const r = await fetch(rpcUrl(env), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(EXTRA_TIMEOUT_MS),
  })
  if (!r.ok) throw new Error(`rpc ${r.status}`)
  const j = await r.json()
  if (j.error) throw new Error(`rpc error ${j.error.code}`)
  return j.result
}

// Metaplex Metadata account (borsh): key u8, updateAuthority 32, mint 32, name/symbol/uri strings,
// sellerFee u16, creators Option<Vec<34-byte Creator>>, primarySaleHappened bool, isMutable bool.
function parseMetaplexMutable(b64) {
  const d = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const dv = new DataView(d.buffer)
  let o = 65
  for (let i = 0; i < 3; i++) o += 4 + dv.getUint32(o, true)
  o += 2
  if (d[o++] === 1) o += 4 + dv.getUint32(o, true) * 34
  o += 1 // primarySaleHappened
  if (o >= d.length) return null
  return d[o] === 1
}

// One RPC call: the mint (jsonParsed) + its Metaplex metadata PDA (comes back as base64).
export async function onchainExtras(mint, env = {}) {
  const out = { token2022Extensions: null, transferFeeBps: null, defaultAccountState: null, metadataMutable: null }
  const pda = await findPda([new TextEncoder().encode('metadata'), b58decode(METADATA_PROGRAM), b58decode(mint)], METADATA_PROGRAM)
  const res = await rpc(env, 'getMultipleAccounts', [[mint, pda], { encoding: 'jsonParsed' }])
  const [mintAcc, metaAcc] = res?.value ?? []
  let t22Meta // undefined = no tokenMetadata extension
  if (mintAcc?.owner === TOKEN_PROGRAM) out.token2022Extensions = []
  else if (mintAcc?.owner === TOKEN_2022_PROGRAM) {
    const exts = Array.isArray(mintAcc.data?.parsed?.info?.extensions) ? mintAcc.data.parsed.info.extensions : []
    out.token2022Extensions = exts.map((e) => String(e.extension))
    for (const e of exts) {
      if (e.extension === 'transferFeeConfig') out.transferFeeBps = num(e.state?.newerTransferFee?.transferFeeBasisPoints)
      if (e.extension === 'defaultAccountState') out.defaultAccountState = e.state?.accountState ?? null
      if (e.extension === 'tokenMetadata') t22Meta = e.state ?? null
    }
  }
  if (t22Meta !== undefined) out.metadataMutable = t22Meta ? t22Meta.updateAuthority != null : null
  else if (metaAcc?.owner === METADATA_PROGRAM && Array.isArray(metaAcc.data) && metaAcc.data[1] === 'base64') {
    try { out.metadataMutable = parseMetaplexMutable(metaAcc.data[0]) } catch { out.metadataMutable = null }
  }
  return out
}

export async function jupVerified(mint) {
  const r = await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${mint}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(EXTRA_TIMEOUT_MS),
  })
  if (!r.ok) throw new Error(`jupiter ${r.status}`)
  const list = await r.json()
  if (!Array.isArray(list)) throw new Error('jupiter shape')
  const t = list.find((x) => x?.id === mint)
  if (!t) return false // Jupiter does not list it at all: not verified
  return t.isVerified === true || (Array.isArray(t.tags) && t.tags.includes('verified'))
}

// RPC (Helius free tier: 10 req/s, 1M credits/month) and Jupiter answers barely change: cache successes 10 min per mint.
const EXTRAS_TTL_MS = 10 * 60 * 1000
const extrasCache = new Map() // 'oc:'|'jup:' + mint -> { at, value }
async function cachedExtra(kind, mint, fn) {
  const ck = kind + mint
  const hit = extrasCache.get(ck)
  if (hit && Date.now() - hit.at < EXTRAS_TTL_MS) return hit.value
  const value = await fn() // a failure throws and is not cached
  extrasCache.set(ck, { at: Date.now(), value })
  if (extrasCache.size > 2000) extrasCache.delete(extrasCache.keys().next().value)
  return value
}

function extrasFor(mint, env) {
  return Promise.all([
    cachedExtra('oc:', mint, () => onchainExtras(mint, env)).catch(() => null),
    cachedExtra('jup:', mint, () => jupVerified(mint)).catch(() => null),
  ])
}

// A pool address pasted from DEX Screener / GeckoTerminal: take its base token (or quote if base is SOL/USDC/USDT).
async function mintFromPool(address, key) {
  const p = await cg(`/networks/${NET}/pools/${address}`, key)
  const rel = p?.data?.relationships
  if (!rel) return null
  const strip = (id) => (typeof id === 'string' && id.startsWith(`${NET}_`) ? id.slice(NET.length + 1) : null)
  const base = strip(rel.base_token?.data?.id)
  const quote = strip(rel.quote_token?.data?.id)
  if (base && QUOTE_MINTS.has(base) && quote && !QUOTE_MINTS.has(quote)) return quote
  return base || quote
}

// Full /api/token report: CoinGecko report + on-chain extras (run in parallel); falls back to "this is a pool address".
export async function buildFullReport(address, key, env = {}) {
  let extras = extrasFor(address, env)
  let body = await buildReport(address, key)
  let resolvedPool = null
  if (!body) {
    const mint = await mintFromPool(address, key).catch(() => null)
    if (!mint || mint === address) return null
    resolvedPool = address
    extras = extrasFor(mint, env)
    body = await buildReport(mint, key)
    if (!body) return null
  }
  const [oc, jup] = await extras
  Object.assign(body.token, {
    token2022Extensions: oc?.token2022Extensions ?? null,
    transferFeeBps: oc?.transferFeeBps ?? null,
    defaultAccountState: oc?.defaultAccountState ?? null,
    metadataMutable: oc?.metadataMutable ?? null,
    jupVerified: jup ?? null,
  })
  if (resolvedPool) {
    body.resolvedFrom = 'pool'
    body.resolvedPool = resolvedPool
  }
  return body
}

// ---------- Pool selection: by real 24h volume, without wash/spam pools with fake liquidity ----------
// CoinGecko's default pool order (volume+liquidity) puts spam pools first for big tokens: e.g. "MONERO / USDC"
// with $5.9B "liquidity" for USDC. We take 2 pages sorted by h24_volume_usd_desc and drop a pool if:
//  A) volume24 < $10K and liquidity > 50 x (volume24 + $1000);
//  B) liquidity > $1M and liquidity > 100 x volume24 (nobody parks billions in a pool that trades millions);
//  C) the pool is < 30 days old, the partner token is not SOL/USDC/USDT, its FDV/market cap is known and
//     liquidity >= 0.8 x that cap (spam tokens are priced by their own pool, so cap ~= pool "liquidity").
const POOL_SORT = 'h24_volume_usd_desc'
const OPTIONAL_TIMEOUT_MS = 1800
const DAY_MS = 86_400_000

function poolPartner(p, address) {
  const strip = (id) => (typeof id === 'string' && id.startsWith(`${NET}_`) ? id.slice(NET.length + 1) : null)
  const base = strip(p.relationships?.base_token?.data?.id)
  const quote = strip(p.relationships?.quote_token?.data?.id)
  return base === address ? quote : base
}

export function isSuspiciousPool(p, address, partnerCaps = {}, now = Date.now()) {
  const a = p.attributes ?? {}
  const liq = num(a.reserve_in_usd) ?? 0
  const vol = num(a.volume_usd?.h24) ?? 0
  if (vol < 10_000 && liq > 50 * (vol + 1000)) return 'A'
  if (liq > 1_000_000 && liq > 100 * vol) return 'B'
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN
  const partner = poolPartner(p, address)
  const cap = partnerCaps[partner]
  if (Number.isFinite(created) && now - created < 30 * DAY_MS && partner && !QUOTE_MINTS.has(partner) && cap && liq >= 0.8 * cap) return 'C'
  return null
}

// FDV / market cap of partner tokens of young pools (one tokens/multi call, best effort).
async function partnerCaps(pools, address, key) {
  const now = Date.now()
  const ids = [...new Set(pools
    .filter((p) => { const c = Date.parse(p.attributes?.pool_created_at ?? ''); return Number.isFinite(c) && now - c < 30 * DAY_MS })
    .map((p) => poolPartner(p, address))
    .filter((m) => m && !QUOTE_MINTS.has(m)))].slice(0, 30)
  if (!ids.length) return {}
  const res = await cg(`/networks/${NET}/tokens/multi/${ids.join(',')}`, key, 1000)
  const caps = {}
  for (const t of res?.data ?? []) {
    const ta = t.attributes ?? {}
    const cap = Math.max(num(ta.fdv_usd) ?? 0, num(ta.market_cap_usd) ?? 0)
    if (ta.address && cap > 0) caps[ta.address] = cap
  }
  return caps
}

export async function buildReport(address, key) {
  const poolsP = Promise.all([
    cg(`/networks/${NET}/tokens/${address}/pools?page=1&sort=${POOL_SORT}`, key),
    cg(`/networks/${NET}/tokens/${address}/pools?page=2&sort=${POOL_SORT}`, key).catch(() => null),
  ]).then(async ([p1, p2]) => {
    const all = [...(p1?.data ?? []), ...(p2?.data ?? [])]
    const caps = await partnerCaps(all, address, key).catch(() => ({}))
    return all.filter((p) => !isSuspiciousPool(p, address, caps))
  })
  const [info, token, goodPools] = await Promise.all([
    cg(`/networks/${NET}/tokens/${address}/info`, key),
    cg(`/networks/${NET}/tokens/${address}`, key),
    poolsP,
  ])
  if (!info && !token) return null

  const ia = info?.data?.attributes ?? {}
  const ta = token?.data?.attributes ?? {}
  const createdTimes = goodPools.map((p) => Date.parse(p.attributes?.pool_created_at ?? '')).filter((x) => Number.isFinite(x))
  const oldestPoolCreatedAt = createdTimes.length ? new Date(Math.min(...createdTimes)).toISOString() : null
  const poolList = goodPools.slice(0, 5).map((p) => {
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
    top ? cg(`/networks/${NET}/pools/${top.address}/trades`, key, OPTIONAL_TIMEOUT_MS).catch(() => null) : null,
    cg(`/networks/${NET}/tokens/${address}/top_holders`, key, OPTIONAL_TIMEOUT_MS).catch(() => null),
    ...byDepth.slice(0, 3).map((p) => cg(`/networks/${NET}/pools/${p.address}`, key, OPTIONAL_TIMEOUT_MS).catch(() => null)),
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
      totalReserveUsd: num(ta.total_reserve_in_usd),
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
      oldestPoolCreatedAt,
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

// Errors are always JSON: { error, message, code }. `error` stays a human sentence (the app shows body.error),
// `code` is a short machine code, `message` repeats the sentence.
function fail(status, code, message, extra = {}) {
  const cc = status >= 500 || status === 429 ? 'no-store' : `public, max-age=${CACHE_SECONDS}`
  return json({ error: message, message, code, ...extra }, status, { 'cache-control': cc })
}

const TOKEN_CACHE_HEADER = `public, max-age=${CACHE_SECONDS}, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=300`
const inflight = new Map() // cache key -> Promise (dedupe concurrent cold requests)

// full = /api/token report with on-chain extras; portfolio uses the lighter CoinGecko-only report.
async function cachedReport(address, key, full = false, env = {}) {
  const ck = (full ? 'full:' : 'cg:') + address
  const hit = cache.get(ck)
  if (hit && Date.now() - hit.at < CACHE_SECONDS * 1000) return hit.body
  if (inflight.has(ck)) return inflight.get(ck)
  const pr = (full ? buildFullReport(address, key, env) : buildReport(address, key))
    .then((body) => {
      if (body) {
        cache.set(ck, { at: Date.now(), body })
        if (cache.size > 500) cache.delete(cache.keys().next().value)
      }
      return body
    })
    .finally(() => inflight.delete(ck))
  inflight.set(ck, pr)
  return pr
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
      if (!list.length) return fail(400, 'bad_address', 'No valid token addresses.')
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
    if (!BASE58.test(address)) return fail(400, 'bad_address', 'Not a valid Solana token address.')
    const body = await cachedReport(address, key, true, env)
    if (!body) return fail(404, 'not_found', 'CoinGecko has no onchain data for this address on Solana (not a token or a known pool).')
    return json(body, 200, { 'cache-control': TOKEN_CACHE_HEADER })
  } catch (e) {
    if (e.rateLimited) return fail(429, 'rate_limited', 'Too many requests right now. Please try again in a minute.')
    return fail(502, 'provider_error', 'Data provider error, try again in a moment.', { detail: String(e.message || e) })
  }
}

export default { fetch: handle } // Cloudflare Workers / Deno style
