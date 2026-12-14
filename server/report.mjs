// Token report: pool selection, CoinGecko client calls, full report assembly, FX. Split out of handler.mjs; behavior unchanged.
import { CACHE_SECONDS, NET, cache, cg, cleanText, safeImage, num, stats } from './core.mjs'
import { dexReport } from './dex.mjs'
import { QUOTE_MINTS } from './onchain.mjs'
import { PARTIAL_CACHE_SECONDS, buildFullReport, holderLabel, partialReports, rpcHolderLabel } from './linked.mjs'

// ---------- Pool selection: by real 24h volume, without wash/spam pools with fake liquidity ----------
// CoinGecko's default pool order (volume+liquidity) puts spam pools first for big tokens: e.g. "MONERO / USDC"
// with $5.9B "liquidity" for USDC. We take 2 pages sorted by h24_volume_usd_desc and drop a pool if:
//  A) volume24 < $10K and liquidity > 50 x (volume24 + $1000);
//  B) liquidity > $1M and liquidity > 100 x volume24 (nobody parks billions in a pool that trades millions);
//  C) the pool is < 30 days old, the partner token is not SOL/USDC/USDT, its FDV/market cap is known and
//     liquidity >= 0.8 x that cap (spam tokens are priced by their own pool, so cap ~= pool "liquidity").
export const POOL_SORT = 'h24_volume_usd_desc'
export const OPTIONAL_TIMEOUT_MS = 1800
export const DAY_MS = 86_400_000

export function poolPartner(p, address) {
  const strip = (id) => (typeof id === 'string' && id.startsWith(`${NET}_`) ? id.slice(NET.length + 1) : null)
  const base = strip(p.relationships?.base_token?.data?.id)
  const quote = strip(p.relationships?.quote_token?.data?.id)
  return base === address ? quote : base
}

// listed: the token is a CoinGecko-listed coin (only then can a deep old pool skip the volume rules — fake USDC
// tokens have old SOL/USDC pools with "$200M" reserve priced by the fake token itself).
export function isSuspiciousPool(p, address, partnerCaps = {}, now = Date.now(), listed = false) {
  const a = p.attributes ?? {}
  const liq = num(a.reserve_in_usd) ?? 0
  const vol = num(a.volume_usd?.h24) ?? 0
  // Deep, old pool against SOL/USDC/USDT is the token's real main pool even if it barely trades today
  // (QA 14: SLERF/SOL on Raydium, $9.9M reserve, $27 volume, was dropped and SLERF read "$3.9K liquidity").
  // The spam pools these rules target are young or paired with a spam token, so they still fail A/B/C.
  const created0 = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN
  const partner0 = poolPartner(p, address)
  if (
    listed &&
    liq >= 1_000_000 &&
    Number.isFinite(created0) &&
    now - created0 >= 90 * DAY_MS &&
    partner0 &&
    QUOTE_MINTS.has(partner0)
  )
    return null
  // Rule A skips a quiet but real pool against SOL/USDC/USDT that is 30+ days old and under $1M (B still applies):
  // MYRO's main pool $MYRO/USDC ($126K, $262 volume) was dropped and MYRO read "$2.4K liquidity", lock 0% from a dust pool.
  const quietReal =
    liq < 1_000_000 &&
    Number.isFinite(created0) &&
    now - created0 >= 30 * DAY_MS &&
    partner0 &&
    QUOTE_MINTS.has(partner0)
  if (!quietReal && vol < 10_000 && liq > 50 * (vol + 1000)) return 'A'
  if (liq > 1_000_000 && liq > 100 * vol) return 'B'
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN
  const partner = poolPartner(p, address)
  const cap = partnerCaps[partner]
  if (
    Number.isFinite(created) &&
    now - created < 30 * DAY_MS &&
    partner &&
    !QUOTE_MINTS.has(partner) &&
    cap &&
    liq >= 0.8 * cap
  )
    return 'C'
  return null
}

// FDV / market cap of partner tokens of young pools (one tokens/multi call, best effort).
export async function partnerCaps(pools, address, key) {
  const now = Date.now()
  const ids = [
    ...new Set(
      pools
        .filter((p) => {
          const c = Date.parse(p.attributes?.pool_created_at ?? '')
          return Number.isFinite(c) && now - c < 30 * DAY_MS
        })
        .map((p) => poolPartner(p, address))
        .filter((m) => m && !QUOTE_MINTS.has(m)),
    ),
  ].slice(0, 30)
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

// hooks.onTopHolders(list): called as soon as the top holders arrive (the linked-holders check starts early).
export async function buildReport(address, key, hooks = {}) {
  const holdersP = cg(`/networks/${NET}/tokens/${address}/top_holders`, key, OPTIONAL_TIMEOUT_MS)
    .catch(() => null)
    .then((holders) =>
      (Array.isArray(holders?.data?.attributes?.holders) ? holders.data.attributes.holders : [])
        .slice(0, 10)
        .map((h, i) => ({
          rank: num(h.rank) ?? i + 1,
          address: String(h.address ?? ''),
          label: holderLabel(String(h.address ?? ''), h.label ?? rpcHolderLabel(String(h.address ?? ''))),
          pct: num(h.percentage),
        }))
        .filter((h) => h.address && h.pct !== null),
    )
  if (hooks.onTopHolders) holdersP.then(hooks.onTopHolders)
  const poolsP = Promise.all([
    cg(`/networks/${NET}/tokens/${address}/pools?page=1&sort=${POOL_SORT}`, key),
    cg(`/networks/${NET}/tokens/${address}/pools?page=2&sort=${POOL_SORT}`, key).catch(() => null),
  ]).then(async ([p1, p2]) => {
    const all = [...(p1?.data ?? []), ...(p2?.data ?? [])]
    const caps = await partnerCaps(all, address, key).catch(() => ({}))
    return { all, caps }
  })
  // Price + decimals go to hooks.onToken as soon as they arrive (the sell check starts there).
  const tokenP = cg(`/networks/${NET}/tokens/${address}`, key)
  if (hooks.onToken) {
    tokenP.then(
      (t) =>
        hooks.onToken({ priceUsd: num(t?.data?.attributes?.price_usd), decimals: num(t?.data?.attributes?.decimals) }),
      () => hooks.onToken(null),
    )
  }
  const [info, token, poolData] = await Promise.all([
    cg(`/networks/${NET}/tokens/${address}/info`, key),
    tokenP,
    poolsP,
  ])
  if (!info && !token) return null
  const listed = !!(info?.data?.attributes?.coingecko_coin_id ?? token?.data?.attributes?.coingecko_coin_id)
  const goodPools = poolData.all.filter((p) => !isSuspiciousPool(p, address, poolData.caps, Date.now(), listed))

  const ia = info?.data?.attributes ?? {}
  const ta = token?.data?.attributes ?? {}
  const createdTimes = goodPools
    .map((p) => Date.parse(p.attributes?.pool_created_at ?? ''))
    .filter((x) => Number.isFinite(x))
  const oldestPoolCreatedAt = createdTimes.length ? new Date(Math.min(...createdTimes)).toISOString() : null
  // Top 5 by volume, but the deepest pool is always in (a quiet main pool can rank low by volume).
  const top5 = goodPools.slice(0, 5)
  const deepest = goodPools.reduce(
    (b, p) => ((num(p.attributes?.reserve_in_usd) ?? 0) > (num(b?.attributes?.reserve_in_usd) ?? 0) ? p : b),
    null,
  )
  if (deepest && !top5.includes(deepest)) top5.splice(Math.min(top5.length, 4), 1, deepest)
  const poolList = top5.map((p) => {
    const a = p.attributes ?? {}
    const tx = a.transactions?.h24 ?? {}
    return {
      address: a.address,
      name: cleanText(a.name),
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
  const [t, topHolders, ...details] = await Promise.all([
    top ? cg(`/networks/${NET}/pools/${top.address}/trades`, key, OPTIONAL_TIMEOUT_MS).catch(() => null) : null,
    holdersP,
    ...byDepth
      .slice(0, 3)
      .map((p) => cg(`/networks/${NET}/pools/${p.address}`, key, OPTIONAL_TIMEOUT_MS).catch(() => null)),
  ])
  // The lock figure must describe the pool that holds the liquidity: the deepest reporting pool, and only if it holds
  // at least 30% of the listed liquidity (a dust pool's "0% locked" said nothing about MYRO's main pool).
  const listedLiq = poolList.reduce((sum, p) => sum + (p.liquidityUsd ?? 0), 0)
  const lockIdx = details.findIndex(
    (d, i) =>
      num(d?.data?.attributes?.locked_liquidity_percentage) !== null &&
      (byDepth[i].liquidityUsd ?? 0) >= 0.3 * listedLiq,
  )
  const lockedLiquidityPct = lockIdx >= 0 ? num(details[lockIdx].data.attributes.locked_liquidity_percentage) : null
  const lockedLiquidityPool = lockIdx >= 0 ? byDepth[lockIdx].address : null
  {
    const list = t?.data ?? []
    if (list.length) {
      let buys = 0,
        sells = 0,
        buyUsd = 0,
        sellUsd = 0
      for (const x of list) {
        const a = x.attributes ?? {}
        const usd = num(a.volume_in_usd) ?? 0
        if (a.kind === 'buy') {
          buys++
          buyUsd += usd
        } else {
          sells++
          sellUsd += usd
        }
      }
      trades = { pool: top.name, count: list.length, buys, sells, buyUsd, sellUsd }
    }
  }

  const dist = ia.holders?.distribution_percentage ?? {}
  return {
    ...(() => {
      const degraded = !!key && stats.lastFallbackAt !== undefined && Date.now() - stats.lastFallbackAt < 5000
      return { source: key && !degraded ? 'coingecko-pro' : 'coingecko-public', degraded }
    })(),
    fetchedAt: new Date().toISOString(),
    token: {
      address,
      name: cleanText(ia.name ?? ta.name),
      symbol: cleanText(ia.symbol ?? ta.symbol, 16),
      image: safeImage(ia.image?.small ?? ia.image_url ?? ta.image_url),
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

export function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': `public, max-age=${CACHE_SECONDS}`,
      'x-content-type-options': 'nosniff',
      ...extra,
    },
  })
}

// Errors are always JSON: { error, message, code }. `error` stays a human sentence (the app shows body.error),
// `code` is a short machine code, `message` repeats the sentence.
export function fail(status, code, message, extra = {}, headers = {}) {
  const cc = status >= 500 || status === 429 ? 'no-store' : `public, max-age=${CACHE_SECONDS}`
  return json({ error: message, message, code, ...extra }, status, { 'cache-control': cc, ...headers })
}

export const TOKEN_CACHE_HEADER = `public, max-age=${CACHE_SECONDS}, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=300`
export const inflight = new Map() // cache key -> Promise (dedupe concurrent cold requests)

// Negative cache: an address CoinGecko has no data for stays "not found" for 10 minutes, so probing random
// addresses does not spend the CoinGecko quota again and again (per serverless instance, like every cache here).
export const NEG_SECONDS = 600
export const negCache = new Map() // address -> at
export function isNegCached(address, now = Date.now()) {
  const at = negCache.get(address)
  return at !== undefined && now - at < NEG_SECONDS * 1000
}
// Cold-report budget per serverless instance: at most COLD_PER_MIN reports built from the providers per minute.
// Over it the request gets 503 busy with Retry-After; cached answers are never limited.
export const COLD_PER_MIN = 60
const coldTimes = []
export function takeCold(now = Date.now()) {
  while (coldTimes.length && now - coldTimes[0] >= 60_000) coldTimes.shift()
  if (coldTimes.length >= COLD_PER_MIN) return Math.max(1, Math.ceil((60_000 - (now - coldTimes[0])) / 1000))
  coldTimes.push(now)
  return 0
}
export function resetCold() {
  coldTimes.length = 0
}
export class BusyError extends Error {
  constructor(retryAfter) {
    super('busy')
    this.busy = true
    this.retryAfter = retryAfter
  }
}

// full = /api/token report with on-chain extras; portfolio uses the lighter CoinGecko-only report.
export async function cachedReport(address, key, full = false, env = {}) {
  const ck = (full ? 'full:' : 'cg:') + address
  const hit = cache.get(ck)
  if (
    hit &&
    Date.now() - hit.at <
      (partialReports.has(hit.body) || hit.body.degraded ? PARTIAL_CACHE_SECONDS : CACHE_SECONDS) * 1000
  )
    return hit.body
  if (isNegCached(address)) return null
  if (inflight.has(ck)) return inflight.get(ck)
  const wait = takeCold()
  if (wait) throw new BusyError(wait)
  const pr = (full ? buildFullReport(address, key, env) : buildReport(address, key))
    // Both CoinGecko endpoints down or rate limited: a reduced report from DexScreener (an independent provider).
    .catch(async (e) => {
      const alt = await dexReport(address).catch(() => null)
      if (alt) return alt
      throw e
    })
    .then((body) => {
      if (body) {
        cache.set(ck, { at: Date.now(), body })
        if (cache.size > 500) cache.delete(cache.keys().next().value)
        negCache.delete(address)
      } else if (body === null) {
        negCache.set(address, Date.now())
        if (negCache.size > 5000) negCache.delete(negCache.keys().next().value)
      }
      return body
    })
    .finally(() => inflight.delete(ck))
  inflight.set(ck, pr)
  return pr
}

// Fiat rates for the currency switch: price of 1 USD in each currency (via CoinGecko's USDC price).
export const FIATS = ['usd', 'eur', 'gbp', 'jpy', 'cny', 'inr', 'brl', 'try', 'pln', 'uah', 'ngn']
export let fx = null
export async function fiatRates(key) {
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
    for (const [id, sym] of [
      ['solana', 'sol'],
      ['bitcoin', 'btc'],
      ['ethereum', 'eth'],
    ]) {
      if (p[id]?.usd) perUsd[sym] = 1 / p[id].usd
    }
  }
  fx = { at: Date.now(), body: { base: 'usd', rates: perUsd, fetchedAt: new Date().toISOString() } }
  return fx.body
}
