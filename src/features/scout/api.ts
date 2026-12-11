import { useQuery } from '@tanstack/react-query'

import type { ScoutReport } from './risk'

// Public URL of our proxy (no secrets in the app: the CoinGecko key lives only on the proxy).
export const SCOUT_API = (process.env.EXPO_PUBLIC_SCOUT_API ?? 'https://token-scout-proxy.vercel.app').replace(/\/$/, '')

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export function isTokenAddress(s: string) {
  return BASE58.test(s.trim())
}

// Accepts a raw address or common links/QR payloads (solana:<addr>?..., explorer / dex URLs).
export function extractAddress(input: string): string | null {
  const s = input.trim()
  if (isTokenAddress(s)) return s
  const m = s.match(/[1-9A-HJ-NP-Za-km-z]{32,44}/g)
  return m?.find(isTokenAddress) ?? null
}

export async function fetchReport(address: string): Promise<ScoutReport> {
  const r = await fetch(`${SCOUT_API}/api/token?address=${encodeURIComponent(address)}`)
  const body = await r.json().catch(() => null)
  if (!r.ok || !body || body.error) {
    throw new Error(body?.error ?? `Server error ${r.status}`)
  }
  return body as ScoutReport
}

export function useTokenReport(address: string | undefined) {
  return useQuery({
    enabled: !!address && isTokenAddress(address),
    queryFn: () => fetchReport(address!),
    queryKey: ['scout-report', address],
    retry: 1,
    staleTime: 60_000,
  })
}
