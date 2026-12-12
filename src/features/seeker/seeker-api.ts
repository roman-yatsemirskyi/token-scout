// Optional server-side SIWS + Seeker Genesis Token verification (contract handed to the proxy owner, order 18).
// While the proxy does not have these routes (404 / network error / timeout) the app falls back to on-device
// verification, so nothing breaks before or after the server side ships.
// Pure module: no React Native imports, so it can be tested under plain Node.
import type { SiwsInput } from './seeker-siws'

export type ServerVerifyResult = {
  address: string
  /** Seeker Genesis Token mints held by the verified address (device identities). Empty = not a Seeker. */
  seekerMints: string[]
  verified: true
}

const TIMEOUT_MS = 6000

async function postJson(url: string, body: unknown, timeoutMs = TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, {
      body: JSON.stringify(body ?? {}),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

function isServerInput(value: unknown): value is SiwsInput & { nonce: string; domain: string } {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return (
    typeof v.nonce === 'string' &&
    v.nonce.length >= 8 &&
    typeof v.domain === 'string' &&
    typeof v.statement === 'string' &&
    typeof v.issuedAt === 'string' &&
    v.address === undefined
  )
}

/**
 * POST {base}/api/seeker/nonce → 200 { payload: SiwsInput without address }.
 * Returns null when the route is missing or unreachable (=> use a device-issued payload).
 */
export async function fetchServerSiwsInput(base: string): Promise<SiwsInput | null> {
  try {
    const res = await postJson(`${base}/api/seeker/nonce`, {}, 4000)
    if (!res.ok) return null
    const json = (await res.json()) as { payload?: unknown }
    return isServerInput(json?.payload) ? json.payload : null
  } catch {
    return null
  }
}

export class ServerVerifyError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ServerVerifyError'
    this.status = status
  }
}

/**
 * POST {base}/api/seeker/verify { address, nonce, payload, signature: number[64], signedMessage: number[] }
 *   (`payload` = the issued payload echoed back, so a stateless server can re-authenticate it, e.g. by HMAC.)
 *   200 { verified: true, address, seekerMints: string[] }
 *   401 bad/expired nonce or signature · 503 RPC outage (never reported as "not a Seeker").
 */
export async function postServerVerify(
  base: string,
  args: { address: string; nonce: string; payload?: SiwsInput; signature: Uint8Array; signedMessage: Uint8Array },
): Promise<ServerVerifyResult> {
  const res = await postJson(`${base}/api/seeker/verify`, {
    address: args.address,
    nonce: args.nonce,
    payload: args.payload,
    signature: Array.from(args.signature),
    signedMessage: Array.from(args.signedMessage),
  })
  let json: Record<string, unknown> = {}
  try {
    json = (await res.json()) as Record<string, unknown>
  } catch {
    // keep {}
  }
  if (!res.ok) {
    throw new ServerVerifyError(
      typeof json.message === 'string' ? json.message : `Server verification failed (${res.status})`,
      res.status,
    )
  }
  if (json.verified !== true || json.address !== args.address || !Array.isArray(json.seekerMints)) {
    throw new ServerVerifyError('Server returned an unexpected verification result', 502)
  }
  return {
    address: args.address,
    seekerMints: (json.seekerMints as unknown[]).filter((m): m is string => typeof m === 'string'),
    verified: true,
  }
}
