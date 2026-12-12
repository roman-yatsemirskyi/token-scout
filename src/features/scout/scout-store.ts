import { atom } from 'nanostores'

export type RecentScan = { address: string; symbol: string | null; label: string; score: number; at: number }

// Recent checks for this session (most recent first).
export const recentScans = atom<RecentScan[]>([])

// Ignores a second navigation within 800 ms, so a double tap does not stack two copies of the same screen.
let lastNav = 0
export function navigateOnce(go: () => void) {
  const now = Date.now()
  if (now - lastNav < 800) return
  lastNav = now
  go()
}

export function rememberScan(scan: RecentScan) {
  const rest = recentScans.get().filter((s) => s.address !== scan.address)
  recentScans.set([scan, ...rest].slice(0, 10))
}
