// Token Scout proxy: the app never sees the CoinGecko API key.
// Standard fetch handler (Request -> Response): runs on Vercel Edge, Cloudflare Workers, Deno or Node 18+.
// GET /api/token?address=<solana mint>  -> compact JSON with everything the app needs for one report.
// GET /api/radar?kind=trending|new      -> up to 20 trending / new Solana pools with a quick risk score.
import { impostorOf } from './guards.mjs'
import { BASE58, NET, PRO, PUBLIC, cgOnce, stats } from './core.mjs'
import { DEX } from './dex.mjs'
import { jupBulk, jupRefs, jupStatus, rpc } from './onchain.mjs'
import { PARTIAL_CACHE_SECONDS, partialReports } from './linked.mjs'
import { TOKEN_CACHE_HEADER, cachedReport, fail, fiatRates, isNegCached, json } from './report.mjs'
import { RADAR_SECONDS, cachedRadar } from './radar.mjs'
export * from './core.mjs'
export * from './dex.mjs'
export * from './onchain.mjs'
export * from './linked.mjs'
export * from './report.mjs'
export * from './radar.mjs'

// ---------- Abuse protection: per-IP token bucket (per function instance) ----------
// Each request costs tokens: a report 1, radar 2, a portfolio 1 per address. A burst of 30, refilled at 1 per second,
// is far above what one person tapping in the app needs and stops a script from burning the shared API quotas.
const BUCKET_SIZE = 30
const REFILL_PER_S = 1
const buckets = new Map() // ip -> { tokens, at }
export function takeTokens(ip, cost, now = Date.now()) {
  const b = buckets.get(ip) ?? { tokens: BUCKET_SIZE, at: now }
  b.tokens = Math.min(BUCKET_SIZE, b.tokens + ((now - b.at) / 1000) * REFILL_PER_S)
  b.at = now
  const ok = b.tokens >= cost
  if (ok) b.tokens -= cost
  buckets.delete(ip)
  buckets.set(ip, b)
  if (buckets.size > 10_000) buckets.delete(buckets.keys().next().value)
  return ok ? 0 : Math.ceil((cost - b.tokens) / REFILL_PER_S)
}
function clientIp(request) {
  const h = request.headers
  return (
    h.get('x-real-ip') ||
    (h.get('x-forwarded-for') || '').split(',')[0] ||
    h.get('cf-connecting-ip') ||
    'local'
  ).trim()
}

// One JSON line per request: path, status, time, source. No addresses of users, no keys.
function logLine(entry) {
  try {
    console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }))
  } catch {}
}

// Deep health: asks every provider with a short timeout, so an outage is seen before users report it.
async function probe(name, fn) {
  const t0 = Date.now()
  try {
    const ok = await fn()
    return { name, ok: !!ok, ms: Date.now() - t0 }
  } catch (e) {
    return { name, ok: false, ms: Date.now() - t0, error: e?.name === 'TimeoutError' ? 'timeout' : 'error' }
  }
}
async function deepHealth(key, env) {
  const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const checks = await Promise.all([
    probe(
      'coingecko',
      async () => (await cgOnce(key ? PRO : PUBLIC, `/networks/${NET}/tokens/${USDC_MINT}`, key, 3000))?.data,
    ),
    probe(
      'geckoterminal-public',
      async () => (await cgOnce(PUBLIC, `/networks/${NET}/tokens/${USDC_MINT}`, '', 3000))?.data,
    ),
    probe(
      'dexscreener',
      async () => (await fetch(`${DEX}/token-pairs/v1/solana/${USDC_MINT}`, { signal: AbortSignal.timeout(3000) })).ok,
    ),
    probe('solana-rpc', async () => (await rpc(env, 'getSlot', [], 3000)) > 0),
    probe(
      'jupiter',
      async () =>
        (
          await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${USDC_MINT}`, {
            signal: AbortSignal.timeout(3000),
          })
        ).ok,
    ),
  ])
  const core = checks.filter(
    (c) => c.name === 'coingecko' || c.name === 'geckoterminal-public' || c.name === 'dexscreener',
  )
  return { ok: core.some((c) => c.ok), degraded: checks.some((c) => !c.ok), checks, stats }
}

// deep=1 asks 5 providers, so its result is kept for 45 s per instance: repeated calls (monitors, curious users)
// do not spend the providers' quotas, including the public GeckoTerminal fallback.
export const HEALTH_SECONDS = 45
let healthMemo = null // { at, body }
export async function cachedDeepHealth(key, env, now = Date.now()) {
  if (healthMemo && now - healthMemo.at < HEALTH_SECONDS * 1000)
    return { ...healthMemo.body, cached: true, ageS: Math.round((now - healthMemo.at) / 1000) }
  const body = await deepHealth(key, env)
  healthMemo = { at: now, body }
  return { ...body, cached: false, ageS: 0 }
}
export function resetHealthMemo() {
  healthMemo = null
}

const COST = { radar: 2, fx: 1, token: 1 }

export async function handle(request, env = {}) {
  const t0 = Date.now()
  const url = new URL(request.url)
  const route = url.pathname.split('/').filter(Boolean).pop() || 'token'
  const key = env.COINGECKO_API_KEY || (typeof process !== 'undefined' ? process.env.COINGECKO_API_KEY : '') || ''
  const res = await route_(request, url, route, key, env)
  logLine({
    route,
    status: res.status,
    ms: Date.now() - t0,
    cgFallback: stats.cgFallback,
    dexFallback: stats.dexFallback,
  })
  return res
}

async function route_(request, url, route, key, env) {
  if (route === 'health') {
    if (url.searchParams.get('deep') !== '1') return json({ ok: true }, 200, { 'cache-control': 'no-store' })
    if (takeTokens(clientIp(request), 5))
      return fail(429, 'rate_limited', 'Too many requests right now. Please try again in a minute.')
    const h = await cachedDeepHealth(key, env)
    return json(h, h.ok ? 200 : 503, { 'cache-control': 'no-store' })
  }
  const nAddr =
    route === 'portfolio'
      ? Math.min(20, (url.searchParams.get('addresses') || '').split(',').filter(Boolean).length)
      : 0
  const wait = takeTokens(clientIp(request), route === 'portfolio' ? Math.max(1, nAddr) : (COST[route] ?? 1))
  if (wait) {
    stats.rateLimited++
    return fail(
      429,
      'rate_limited',
      'Too many requests from this device. Please wait a moment.',
      {},
      { 'retry-after': String(wait) },
    )
  }
  jupBulk().catch(() => {}) // Jupiter verified/lst lists: load once per instance (no-op when fresh)

  try {
    if (route === 'fx') return json(await fiatRates(key))

    // Radar: trending or brand-new Solana pools, each with a quick risk score.
    if (route === 'radar') {
      const kind = url.searchParams.get('kind') === 'new' ? 'new' : 'trending'
      return json(await cachedRadar(kind, key, env), 200, { 'cache-control': `public, max-age=${RADAR_SECONDS}` })
    }

    // Wallet check: many tokens at once (the app sends the mints it found in the connected wallet).
    if (route === 'portfolio') {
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
            const r = await cachedReport(a, key)
            // Fake-ticker check for every holding, so a fake $BONK next to the real one gets the FAKE tag.
            if (r?.token && r.token.impostorOf === undefined) {
              const [imp, jup] = await Promise.all([
                impostorOf(
                  { mint: r.token.address ?? a, symbol: r.token.symbol, coingeckoId: r.token.coingeckoId },
                  key,
                  800,
                  jupRefs(),
                ).catch(() => null),
                jupStatus(a, 800).catch(() => null),
              ])
              reports[a] = {
                ...r,
                token: { ...r.token, impostorOf: imp ?? null, jupVerified: jup ? jup.verified : null },
              }
            } else reports[a] = r
          } catch (e) {
            reports[a] = { error: e.busy ? 'busy' : e.rateLimited ? 'rate limited' : 'unavailable' }
          }
        }
      }
      await Promise.all([worker(), worker(), worker()])
      return json({ reports })
    }

    const address = (url.searchParams.get('address') || '').trim()
    if (!BASE58.test(address)) return fail(400, 'bad_address', 'Not a valid Solana token address.')
    const negHit = isNegCached(address)
    const body = await cachedReport(address, key, true, env)
    if (!body)
      return fail(
        404,
        'not_found',
        'CoinGecko has no onchain data for this address on Solana (not a token or a known pool).',
        { cached: negHit },
      )
    // Partial linked-holders data: no CDN stale-while-revalidate, so the next request reaches us and gets it complete.
    const short = partialReports.has(body) || body.degraded
    const cc = short
      ? `public, max-age=${PARTIAL_CACHE_SECONDS}, s-maxage=${PARTIAL_CACHE_SECONDS}`
      : TOKEN_CACHE_HEADER
    return json(body, 200, { 'cache-control': cc })
  } catch (e) {
    // Internal error text stays in the log only; the client gets a stable code and a human sentence.
    logLine({ route, error: String(e?.message || e).slice(0, 200) })
    if (e.busy)
      return fail(
        503,
        'busy',
        'Token Scout is busy right now. Please try again in a moment.',
        {},
        { 'retry-after': String(e.retryAfter) },
      )
    if (e.rateLimited) return fail(429, 'rate_limited', 'Too many requests right now. Please try again in a minute.')
    return fail(502, 'provider_error', 'Data provider error, try again in a moment.')
  }
}

export default { fetch: handle } // Cloudflare Workers / Deno style
