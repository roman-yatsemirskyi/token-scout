// Usage: npx jiti scripts/test-insider-exit.mts
// Synthetic suite for the Insider Exit Alarm (src/features/scout/insider-exit.ts). Exit code 1 on any failure.
import { exitsBetween, type InsiderSnapshot } from '../src/features/scout/insider-exit.ts'

let failed = 0
function ok(name: string, cond: boolean, extra?: unknown) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined && !cond ? `  ${JSON.stringify(extra)}` : ''}`)
  if (!cond) failed++
}
const snap = (p: Partial<InsiderSnapshot>): InsiderSnapshot => ({
  at: Date.now(),
  holders: [],
  cutoffPct: 0.5,
  groups: [],
  devPct: null,
  liquidityUsd: null,
  ...p,
})
const H = (address: string, pct: number) => ({ address, pct })

// 1. No previous snapshot: nothing to compare.
ok('first snapshot gives no events', exitsBetween(undefined, snap({ holders: [H('a', 5)] })).length === 0)

// 2. Nothing moved.
const base = snap({ holders: [H('a', 8), H('b', 4), H('c', 2)], liquidityUsd: 100_000, devPct: 3 })
ok('unchanged holders give no events', exitsBetween(base, base).length === 0)

// 3. Top wallet dumped 75% of its bag.
let ev = exitsBetween(base, snap({ holders: [H('a', 2), H('b', 4), H('c', 2)], liquidityUsd: 100_000, devPct: 3 }))
ok(
  'holder dump is flagged',
  ev.some((e) => e.kind === 'holder'),
  ev,
)

// 4. Small trims are noise.
ev = exitsBetween(base, snap({ holders: [H('a', 7), H('b', 3.5), H('c', 2)], liquidityUsd: 100_000, devPct: 3 }))
ok('small trims are not flagged', ev.length === 0, ev)

// 5. Linked cluster: three wallets with one funder each sell a bit; summed it is an exit, reported once.
const clusterPrev = snap({
  holders: [H('x1', 1.2), H('x2', 1.2), H('x3', 1.2), H('big', 10)],
  groups: [{ funder: 'F', wallets: ['x1', 'x2', 'x3'], pct: 3.6 }],
})
ev = exitsBetween(
  clusterPrev,
  snap({ holders: [H('x1', 0.6), H('x2', 0.5), H('x3', 0.5), H('big', 10)], cutoffPct: 0.4 }),
)
ok(
  'linked cluster exit is flagged as danger',
  ev.some((e) => e.kind === 'cluster' && e.severity === 'danger'),
  ev,
)
ok('cluster wallets are not reported twice', ev.filter((e) => e.kind === 'holder').length === 0, ev)

// 5b. Split dump: a bag split over five wallets under 1% each. No single wallet is big enough to track or to look
//     like a dump; summed by funder it is one person selling 78% of 4.5% of the supply.
const splitPrev = snap({
  holders: ['s1', 's2', 's3', 's4', 's5'].map((a) => H(a, 0.9)).concat([H('big', 10)]),
  groups: [{ funder: 'F2', wallets: ['s1', 's2', 's3', 's4', 's5'], pct: 4.5 }],
})
ev = exitsBetween(
  splitPrev,
  snap({ holders: ['s1', 's2', 's3', 's4', 's5'].map((a) => H(a, 0.2)).concat([H('big', 10)]) }),
)
ok(
  'split dump (each wallet < 1%) is caught only as a linked cluster',
  ev.length === 1 && ev[0].kind === 'cluster' && ev[0].severity === 'danger',
  ev,
)

// 6. Wallet fell out of the top 10: counted at most the cutoff share.
ev = exitsBetween(base, snap({ holders: [H('b', 4), H('c', 2)], cutoffPct: 1, liquidityUsd: 100_000, devPct: 3 }))
ok(
  'wallet that left the top 10 is flagged',
  ev.some((e) => e.kind === 'holder'),
  ev,
)

// 7. Dev selling.
ev = exitsBetween(base, snap({ holders: base.holders, liquidityUsd: 100_000, devPct: 0.5 }))
ok(
  'developer selling is flagged',
  ev.some((e) => e.kind === 'dev'),
  ev,
)

// 8. Liquidity pulled.
ev = exitsBetween(base, snap({ holders: base.holders, liquidityUsd: 40_000, devPct: 3 }))
ok(
  'liquidity pull is flagged',
  ev.some((e) => e.kind === 'liquidity'),
  ev,
)
ev = exitsBetween(base, snap({ holders: base.holders, liquidityUsd: 85_000, devPct: 3 }))
ok('15% liquidity dip is not flagged', !ev.some((e) => e.kind === 'liquidity'), ev)

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS')
process.exit(failed ? 1 : 0)
