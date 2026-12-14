// Usage: node scripts/test-server-guards.mjs
// Server guards without network: negative cache for "not found", the cold-report budget, cached deep health,
// and the nosniff header. Providers are stubbed via globalThis.fetch. Exit code 1 on any failure.
let calls = 0 // calls to the quota-limited data providers (CoinGecko / GeckoTerminal / DexScreener / RPC)
const seen = []
globalThis.fetch = async (url) => {
  const u = String(url?.url ?? url)
  seen.push(u)
  if (!/jup\.ag/.test(u)) calls++
  return new Response(JSON.stringify({ errors: [{ status: '404', title: 'Not Found' }] }), {
    status: 404,
    headers: { 'content-type': 'application/json' },
  })
}
const R = await import('../server/report.mjs')
const H = await import('../server/handler.mjs')

let failed = 0
function ok(name, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined && !cond ? `  ${JSON.stringify(extra)}` : ''}`)
  if (!cond) failed++
}
const req = (path) => new Request(`https://example.test${path}`, { headers: { 'x-real-ip': `t-${Math.random()}` } })

// 1. Unknown address: 404, and the second request is answered from the negative cache (no provider calls).
const ADDR = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'
let r = await H.handle(req(`/api/token?address=${ADDR}`))
ok('unknown address gives 404 not_found', r.status === 404 && (await r.json()).code === 'not_found', r.status)
ok('negative cache entry stored', R.negCache.has(ADDR))
const before = calls
r = await H.handle(req(`/api/token?address=${ADDR}`))
ok('second request for the same unknown address: 404 again', r.status === 404)
ok('second request makes no provider calls (negative cache)', calls === before, { before, after: calls })
const j2 = await r.clone().json()
ok('second 404 says it came from the negative cache', j2.cached === true, j2)
ok('nosniff header on JSON answers', r.headers.get('x-content-type-options') === 'nosniff')

// 2. Cold-report budget: COLD_PER_MIN cold builds per minute per instance, then 503 busy with Retry-After.
R.resetCold()
const t = 1_000_000
let allowed = 0
for (let i = 0; i < R.COLD_PER_MIN + 5; i++) if (R.takeCold(t + i) === 0) allowed++
ok(`budget allows exactly ${R.COLD_PER_MIN} cold builds per minute`, allowed === R.COLD_PER_MIN, allowed)
ok('budget frees up after a minute', R.takeCold(t + 60_001) === 0)
R.resetCold()
for (let i = 0; i < R.COLD_PER_MIN; i++) R.takeCold()
r = await H.handle(req('/api/token?address=So11111111111111111111111111111111111111112'))
ok('over the budget: 503 busy', r.status === 503 && (await r.json()).code === 'busy', r.status)
ok('503 busy carries Retry-After', Number(r.headers.get('retry-after')) > 0, r.headers.get('retry-after'))
r = await H.handle(req(`/api/token?address=${ADDR}`))
ok('cached answers are not limited by the budget', r.status === 404, r.status)
R.resetCold()

// 3. Deep health: two calls in a row reach the providers once.
H.resetHealthMemo()
calls = 0
r = await H.handle(req('/api/health?deep=1'))
const first = await r.json()
const afterFirst = calls
r = await H.handle(req('/api/health?deep=1'))
const second = await r.json()
ok('first deep health asks the providers', afterFirst > 0 && first.cached === false, { afterFirst, c: first.cached })
ok('second deep health within 45 s comes from memory', calls === afterFirst && second.cached === true, {
  calls,
  afterFirst,
})

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS')
process.exit(failed ? 1 : 0)
