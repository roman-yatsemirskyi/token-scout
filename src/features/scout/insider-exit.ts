import { isPersonHolder, linkedGroups, type ScoutReport } from './risk'

// Insider Exit Alarm. The report shows who holds a token right now; this file remembers it and compares the next
// check with it. It flags the moves that come before a rug: a top wallet dumping its bag, a group of wallets funded
// by one wallet (one person behind them) selling together, the developer selling, liquidity being pulled.
// Everything stays on the phone; the comparison uses only the data each report already has.

export type InsiderSnapshot = {
  at: number
  // Person wallets of the top-10 list (pools, exchanges, burn and program accounts are not insiders).
  holders: { address: string; pct: number }[]
  // Lowest share still in the top-10 list: a wallet missing next time holds less than this.
  cutoffPct: number | null
  groups: { funder: string; wallets: string[]; pct: number }[]
  devPct: number | null
  liquidityUsd: number | null
}

export type ExitEvent = {
  kind: 'holder' | 'cluster' | 'dev' | 'liquidity'
  title: string
  detail: string
  severity: 'warn' | 'danger'
}

export const HOLDER_MIN_PCT = 1 // only wallets with at least 1% of the supply are tracked
export const SOLD_SHARE = 0.5 // a wallet that sold half of its bag or more
export const SOLD_MIN_PCT = 0.5 // ...and at least 0.5% of the whole supply
export const CLUSTER_MIN_PCT = 1
export const LIQ_DROP = 0.3 // liquidity down 30% or more
export const LIQ_MIN_USD = 5_000

function fin(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function pct(n: number): string {
  return n >= 10 ? `${n.toFixed(0)}%` : `${n.toFixed(1)}%`
}

export function snapshotOf(r: ScoutReport, now = Date.now()): InsiderSnapshot {
  const t = r.token
  const top = (t.topHolders ?? []).filter((h) => h && typeof h.pct === 'number')
  const holders = top.filter(isPersonHolder).map((h) => ({ address: h.address, pct: h.pct }))
  const liquidity = r.pools.length ? r.pools.reduce((s, p) => s + (p.liquidityUsd ?? 0), 0) : null
  return {
    at: now,
    holders,
    cutoffPct: top.length >= 10 ? Math.min(...top.map((h) => h.pct)) : null,
    groups: linkedGroups(t.linkedHolders).map((g) => ({ funder: g.funder, wallets: g.wallets, pct: g.pct })),
    devPct: fin(t.devHoldingPct),
    liquidityUsd: liquidity,
  }
}

// What changed between two snapshots of the same token. Empty when nothing worth an alert happened.
export function exitsBetween(prev: InsiderSnapshot | null | undefined, next: InsiderSnapshot): ExitEvent[] {
  if (!prev) return []
  const events: ExitEvent[] = []
  const nowPct = new Map(next.holders.map((h) => [h.address, h.pct]))
  const rankOf = new Map(prev.holders.map((h, i) => [h.address, i + 1]))
  const inGroup = new Map<string, number>()
  for (const g of prev.groups) for (const w of g.wallets) inGroup.set(w, g.wallets.length)

  // 1. Linked clusters: wallets funded by one wallet, summed. Selling spread over several wallets hides from
  //    per-wallet trackers; summed, it is one person leaving.
  const clusterWallets = new Set<string>()
  for (const g of prev.groups) {
    if (g.pct < CLUSTER_MIN_PCT) continue
    let now = 0
    let known = true
    for (const w of g.wallets) {
      const p = nowPct.get(w)
      if (p !== undefined) now += p
      else if (next.cutoffPct !== null)
        now += next.cutoffPct // upper bound: it dropped out of the top 10
      else known = false
    }
    if (!known) continue
    const sold = g.pct - now
    if (sold >= SOLD_MIN_PCT && sold / g.pct >= SOLD_SHARE) {
      for (const w of g.wallets) clusterWallets.add(w)
      events.push({
        kind: 'cluster',
        severity: 'danger',
        title: `Linked wallets are exiting: ${g.wallets.length} wallets sold ${Math.round((sold / g.pct) * 100)}% together`,
        detail: `These top wallets got their first SOL from the same wallet (${g.funder.slice(0, 4)}…${g.funder.slice(-4)}), so they are probably one person. Together they went from ${pct(g.pct)} to ${now <= 0.05 ? 'almost 0%' : `${pct(now)} or less`} of the supply.`,
      })
    }
  }

  // 2. Single top wallets (not already reported as part of a cluster that exited).
  for (const h of prev.holders) {
    if (h.pct < HOLDER_MIN_PCT || clusterWallets.has(h.address)) continue
    const p = nowPct.get(h.address)
    const now = p ?? next.cutoffPct
    if (now === null || now === undefined) continue
    const sold = h.pct - now
    if (sold >= SOLD_MIN_PCT && sold / h.pct >= SOLD_SHARE) {
      const grp = inGroup.get(h.address)
      events.push({
        kind: 'holder',
        severity: h.pct >= 5 ? 'danger' : 'warn',
        title: `Top wallet #${rankOf.get(h.address)} dumped ${Math.round((sold / h.pct) * 100)}% of its bag`,
        detail: `${h.address.slice(0, 4)}…${h.address.slice(-4)} went from ${pct(h.pct)} to ${p === undefined ? `under ${pct(now)}` : pct(now)} of the supply${grp ? ` (one of ${grp} linked wallets)` : ''}.`,
      })
    }
  }

  // 3. Developer wallet.
  if (prev.devPct !== null && next.devPct !== null && prev.devPct >= HOLDER_MIN_PCT) {
    const sold = prev.devPct - next.devPct
    if (sold >= SOLD_MIN_PCT && sold / prev.devPct >= SOLD_SHARE) {
      events.push({
        kind: 'dev',
        severity: 'danger',
        title: 'The developer is selling',
        detail: `The creator’s wallet went from ${pct(prev.devPct)} to ${pct(next.devPct)} of the supply.`,
      })
    }
  }

  // 4. Liquidity pulled.
  if (prev.liquidityUsd !== null && next.liquidityUsd !== null && prev.liquidityUsd >= LIQ_MIN_USD) {
    const drop = (prev.liquidityUsd - next.liquidityUsd) / prev.liquidityUsd
    if (drop >= LIQ_DROP) {
      events.push({
        kind: 'liquidity',
        severity: drop >= 0.6 ? 'danger' : 'warn',
        title: `Liquidity pulled: −${Math.round(drop * 100)}%`,
        detail: `Pool liquidity fell from $${Math.round(prev.liquidityUsd).toLocaleString('en-US')} to $${Math.round(next.liquidityUsd).toLocaleString('en-US')}. Selling gets harder and the price can collapse.`,
      })
    }
  }

  const order = { danger: 0, warn: 1 }
  return events.sort((a, b) => order[a.severity] - order[b.severity])
}
