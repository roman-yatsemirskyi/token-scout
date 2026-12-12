import { useQuery } from '@tanstack/react-query'

import { addressFromSharedText, isPublicKey } from '@/features/alerts/address-from-text'

import type { ScoutReport } from './risk'

// Public URL of our proxy (no secrets in the app: the CoinGecko key lives only on the proxy).
export const SCOUT_API = (process.env.EXPO_PUBLIC_SCOUT_API ?? 'https://token-scout-proxy.vercel.app').replace(
  /\/$/,
  '',
)

// A real Solana public key: base58 that decodes to exactly 32 bytes (a regex alone also accepts
// 44-char slices of a transaction signature or random words).
export function isTokenAddress(s: string) {
  return isPublicKey(s.trim())
}

// Accepts a raw address or common links/QR payloads (solana:<addr>?..., explorer / dex URLs).
export function extractAddress(input: string): string | null {
  const s = input.trim()
  if (isTokenAddress(s)) return s
  return addressFromSharedText(s)
}

export const NO_INTERNET = 'No internet connection. Check your connection and try again.'
export const TOO_SLOW = 'The server is taking too long — try again.'

// Low-level network failures (no connection, DNS, TLS, refused) as the JS layer reports them:
// RN "Network request failed", expo/fetch "fetch failed: java.net.UnknownHostException: …", etc.
const OFFLINE_RE =
  /network request failed|fetch failed|unknownhost|unable to resolve host|no address associated|enotfound|econnrefused|econnreset|failed to connect|connection (?:refused|reset|abort)|network is unreachable|internet connection appears to be offline|sslhandshake|ssl handshake/i
const TIMEOUT_RE = /timed? ?out|timeout|sockettimeout|aborted|aborterror/i

// What the user sees for any error: friendly text for network trouble, the server's own message as is.
export function friendlyError(e: unknown): string {
  const msg =
    e instanceof Error
      ? e.message
      : e && typeof e === 'object' && 'message' in e
        ? String((e as { message: unknown }).message)
        : typeof e === 'string'
          ? e
          : ''
  const name = e instanceof Error ? e.name : ''
  if (msg === NO_INTERNET || msg === TOO_SLOW) return msg
  if (name === 'AbortError' || name === 'TimeoutError' || TIMEOUT_RE.test(msg)) return TOO_SLOW
  if (OFFLINE_RE.test(msg)) return NO_INTERNET
  return msg.trim() || 'Something went wrong. Try again.'
}

/** True for "no internet" / "too slow" errors: worth retrying on a timer, unlike a server's answer. */
export function isNetworkError(e: unknown) {
  if (!e) return false
  const text = friendlyError(e)
  return text === NO_INTERNET || text === TOO_SLOW
}

// GET a JSON endpoint of our proxy with a timeout. Network trouble becomes friendly text; a server error
// shows the server's own error/message field as is, otherwise "Server error <status>".
export async function scoutGet<T = any>(path: string, timeoutMs = 25_000): Promise<{ status: number; body: T | null }> {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ctrl.abort()
  }, timeoutMs)
  try {
    const r = await fetch(`${SCOUT_API}${path}`, { signal: ctrl.signal })
    const body = (await r.json().catch(() => null)) as T | null
    return { body, status: r.status }
  } catch (e) {
    throw new Error(timedOut ? TOO_SLOW : friendlyError(e))
  } finally {
    clearTimeout(timer)
  }
}

export function serverError(status: number, body: unknown): Error {
  const b = body as { error?: unknown; message?: unknown } | null
  const text = typeof b?.error === 'string' ? b.error : typeof b?.message === 'string' ? b.message : null
  return new Error(text ?? `Server error ${status}`)
}

export async function fetchReport(address: string): Promise<ScoutReport> {
  const { body, status } = await scoutGet(`/api/token?address=${encodeURIComponent(address)}`)
  if (status < 200 || status >= 300 || !body || body.error) throw serverError(status, body)
  return body as ScoutReport
}

export function useTokenReport(address: string | undefined) {
  return useQuery({
    enabled: !!address && isTokenAddress(address),
    queryFn: () => fetchReport(address!),
    queryKey: ['scout-report', address],
    // No netinfo in this app: while the report is in an error state, try again every 10 s so it recovers by
    // itself when the connection comes back (QA 12, bug B13).
    refetchInterval: (q) => (isNetworkError(q.state.error) ? 10_000 : false),
    retry: 1,
    staleTime: 60_000,
  })
}
