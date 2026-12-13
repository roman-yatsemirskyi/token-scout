// Server-side Sign In With Solana + Seeker Genesis Token check (order 18 contract, built in order 17).
// POST /api/seeker/nonce  -> 200 { payload }   (SIWS input without address; nonce = HMAC of the payload, TTL 5 min)
// POST /api/seeker/verify -> 200 { verified, address, seekerMints } | 400 | 401 { message } | 503 { message }
// Stateless on Vercel: the nonce is the first 32 hex chars of HMAC-SHA256(SEEKER_HMAC_SECRET, canonical payload
// without nonce), so the server re-authenticates the payload the client echoes back. Replays inside the 5 minutes
// are refused by an in-memory used-nonce set (per instance; the signature still binds the nonce to one wallet).
import { address as toAddress, getAddressEncoder, createSolanaRpc } from '@solana/kit'
import { verifySignIn } from '@solana/wallet-standard-util'
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token'

export const SIWS_DOMAIN = 'token-scout-proxy.vercel.app'
export const SIWS_URI = 'https://token-scout-proxy.vercel.app'
export const SIWS_STATEMENT =
  'Sign in to Token Scout. This proves you own this wallet; it costs nothing and moves no funds.'
export const SIWS_CHAIN = 'solana:mainnet'
export const NONCE_TTL_MS = 5 * 60 * 1000
const FIELDS = ['domain', 'statement', 'uri', 'version', 'chainId', 'issuedAt', 'expirationTime']

function secretOf(env) {
  const s = env.SEEKER_HMAC_SECRET || (typeof process !== 'undefined' ? process.env.SEEKER_HMAC_SECRET : '') || ''
  return s.length >= 32 ? s : null
}

// Canonical JSON of the signed fields (fixed order, nonce and address excluded).
function canonical(p) {
  return JSON.stringify(FIELDS.map((k) => [k, typeof p[k] === 'string' ? p[k] : null]))
}

async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)))
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

export async function issuePayload(env = {}, now = Date.now()) {
  const secret = secretOf(env)
  if (!secret) throw Object.assign(new Error('not configured'), { status: 503 })
  // A random salt in the URI makes two payloads issued in the same millisecond (and so their nonces) different.
  const salt = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')
  const payload = {
    domain: SIWS_DOMAIN,
    statement: SIWS_STATEMENT,
    uri: `${SIWS_URI}/?s=${salt}`,
    version: '1',
    chainId: SIWS_CHAIN,
    issuedAt: new Date(now).toISOString(),
    expirationTime: new Date(now + NONCE_TTL_MS).toISOString(),
  }
  const nonce = (await hmacHex(secret, canonical(payload))).slice(0, 32)
  return { ...payload, nonce }
}

const used = new Map() // nonce -> expiry ms
function markUsed(nonce, exp) {
  const now = Date.now()
  for (const [n, e] of used) if (e < now) used.delete(n)
  if (used.has(nonce)) return false
  used.set(nonce, exp)
  return true
}

const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
function bytesOf(v, len) {
  if (!Array.isArray(v) || (len !== undefined && v.length !== len) || v.length === 0 || v.length > 4096) return null
  if (!v.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return null
  return Uint8Array.from(v)
}

// Returns { status, body }. rpcFactory is injectable for tests.
export async function verifyRequest(body, env = {}, { now = Date.now(), seekerTokens } = {}) {
  const deny = (message) => ({ status: 401, body: { message } })
  const bad = (message) => ({ status: 400, body: { message } })
  const secret = secretOf(env)
  if (!secret) return { status: 503, body: { message: 'Seeker verification is not configured.' } }
  if (!body || typeof body !== 'object') return bad('JSON body required.')
  const { address, nonce, payload } = body
  if (typeof address !== 'string' || !B58.test(address)) return bad('Bad address.')
  let publicKey
  try {
    publicKey = new Uint8Array(getAddressEncoder().encode(toAddress(address)))
  } catch {
    return bad('Bad address.')
  }
  if (publicKey.length !== 32) return bad('Bad address.')
  const signature = bytesOf(body.signature, 64)
  const signedMessage = bytesOf(body.signedMessage)
  if (!signature) return bad('signature must be 64 bytes.')
  if (!signedMessage) return bad('signedMessage must be a byte array.')
  if (!payload || typeof payload !== 'object' || typeof nonce !== 'string' || payload.nonce !== nonce)
    return deny('Unknown nonce.')
  // The payload must be one this server issued (HMAC) and still valid.
  const expected = (await hmacHex(secret, canonical(payload))).slice(0, 32)
  if (!timingSafeEqual(expected, nonce)) return deny('Unknown nonce.')
  if (payload.domain !== SIWS_DOMAIN || payload.chainId !== SIWS_CHAIN) return deny('Unknown nonce.')
  const exp = Date.parse(payload.expirationTime)
  if (!Number.isFinite(exp) || now >= exp) return deny('Nonce expired.')
  if (payload.address !== undefined && payload.address !== address) return deny('Signed for another address.')
  // The key comes only from `address`: verifySignIn alone does not bind the key to the address.
  let ok = false
  try {
    const input = Object.fromEntries(
      [...FIELDS, 'nonce'].filter((k) => typeof payload[k] === 'string').map((k) => [k, payload[k]]),
    )
    ok = verifySignIn(
      { ...input, address },
      { account: { address, publicKey, chains: [], features: [] }, signature, signedMessage },
    )
  } catch {
    ok = false
  }
  if (!ok) return deny('Signature does not match.')
  if (!markUsed(nonce, exp)) return deny('Nonce already used.')
  let mints
  try {
    const list = seekerTokens
      ? await seekerTokens(address)
      : await getSeekerGenesisTokens(createSolanaRpc(rpcUrl(env)), toAddress(address), {
          abortSignal: AbortSignal.timeout(6000),
        })
    mints = list.map((t) => String(t.mint))
  } catch {
    used.delete(nonce) // the user may retry the same signature after an RPC outage
    return { status: 503, body: { message: 'Could not check Seeker Genesis Tokens right now. Try again.' } }
  }
  return { status: 200, body: { verified: true, address, seekerMints: mints } }
}

function rpcUrl(env) {
  return (
    env.SOLANA_RPC ||
    (typeof process !== 'undefined' ? process.env.SOLANA_RPC : '') ||
    'https://api.mainnet-beta.solana.com'
  )
}

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
      'cache-control': 'no-store',
    },
  })
}

export async function handleSeeker(request, env = {}) {
  const url = new URL(request.url)
  if (request.method === 'OPTIONS') return reply(204, {})
  if (request.method !== 'POST') return reply(405, { message: 'Use POST.' })
  try {
    if (url.pathname.endsWith('/seeker/nonce')) return reply(200, { payload: await issuePayload(env) })
    if (url.pathname.endsWith('/seeker/verify')) {
      let body = null
      try {
        body = await request.json()
      } catch {
        return reply(400, { message: 'JSON body required.' })
      }
      const r = await verifyRequest(body, env)
      return reply(r.status, r.body)
    }
    return reply(404, { message: 'Not found.' })
  } catch (e) {
    return reply(e?.status === 503 ? 503 : 500, {
      message: e?.status === 503 ? 'Seeker verification is not configured.' : 'Server error.',
    })
  }
}
