import { assess, memoFor } from '../src/features/scout/risk.ts'
for (const a of process.argv.slice(2)) {
  const r = await (await fetch(`http://localhost:8787/api/token?address=${a}`)).json()
  if (r.error) { console.log(a, 'ERROR', r.error); continue }
  const v = assess(r)
  console.log(`\n== ${r.token.name} (${r.token.symbol}) -> ${v.label} ${v.score}/100\n   ${v.summary}`)
  for (const c of v.checks) console.log(`   [${c.level}] ${c.title}`)
  console.log('   memo:', memoFor(r, v), `(${memoFor(r, v).length} chars)`)
}
