// Usage: node scripts/test-risk.mts <mint> [<mint>...]
// SCOUT_API=http://localhost:8787 to test a local proxy. LOCK=0 forces lockedLiquidityPct (stress test of the lock check).
import { assess, memoFor } from '../src/features/scout/risk.ts'
const api = (process.env.SCOUT_API ?? 'https://token-scout-proxy.vercel.app').replace(/\/$/, '')
for (const a of process.argv.slice(2)) {
  const r = await (await fetch(`${api}/api/token?address=${a}`)).json()
  if (r.error) {
    console.log(a, 'ERROR', r.error)
    continue
  }
  if (process.env.LOCK !== undefined) r.token.lockedLiquidityPct = Number(process.env.LOCK)
  const v = assess(r)
  console.log(`\n== ${r.token.name} (${r.token.symbol}) -> ${v.label} ${v.score}/100\n   ${v.summary}`)
  console.log(
    `   lockedLiquidityPct=${r.token.lockedLiquidityPct} topHolders=${r.token.topHolders?.length ?? 'missing'}`,
  )
  for (const c of v.checks) console.log(`   [${c.level}] ${c.title}`)
  console.log('   memo:', memoFor(r, v), `(${memoFor(r, v).length} chars)`)
}
