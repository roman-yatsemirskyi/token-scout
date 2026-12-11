import { atom } from 'nanostores'

export type RecentScan = { address: string; symbol: string | null; label: string; score: number; at: number }

// Recent checks for this session (most recent first).
export const recentScans = atom<RecentScan[]>([])

export function rememberScan(scan: RecentScan) {
  const rest = recentScans.get().filter((s) => s.address !== scan.address)
  recentScans.set([scan, ...rest].slice(0, 10))
}
