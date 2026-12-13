// Shared helpers: constants, number parsing, provider stats, untrusted-text cleaning. Split out of handler.mjs; behavior unchanged.

export const PRO = 'https://pro-api.coingecko.com/api/v3/onchain'
export const PUBLIC = 'https://api.geckoterminal.com/api/v2'
export const NET = 'solana'
export const CACHE_SECONDS = 60
export const cache = new Map() // address -> { at, body }

export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

// Provider health counters (read by /api/health?deep=1 and the structured log line).
export const stats = { cgFallback: 0, dexFallback: 0, rateLimited: 0, since: new Date().toISOString() }

// Display text from a token's own metadata is attacker-controlled: strip control and bidi characters (they can
// reverse or hide parts of a name), the "|" used as the field separator in on-chain verdict memos, and cap the length.
export const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f­؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ|]/g
export function cleanText(v, max = 64) {
  if (v === null || v === undefined) return null
  const s = String(v).normalize('NFKC').replace(UNSAFE_CHARS, '').replace(/\s+/g, ' ').trim()
  if (!s) return null
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

// Token logos load straight from the user's phone, so only pass https images from known data CDNs:
// an arbitrary host in token metadata would otherwise learn the user's IP. Anything else -> initials avatar.
const IMAGE_HOSTS = new Set([
  'coin-images.coingecko.com',
  'assets.coingecko.com',
  'assets.geckoterminal.com',
  'dd.dexscreener.com',
  'cdn.dexscreener.com',
])
export function safeImage(v) {
  if (typeof v !== 'string' || v.length > 300) return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && IMAGE_HOSTS.has(u.hostname) ? u.href : null
  } catch {
    return null
  }
}

export async function cgOnce(base, path, key, timeoutMs) {
  const url = base + path
  const headers = { accept: 'application/json' }
  if (key) headers['x-cg-pro-api-key'] = key
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, timeoutMs ? { headers, signal: AbortSignal.timeout(timeoutMs) } : { headers })
    if (r.status === 404) return null
    if (r.status === 429 && attempt < 2) {
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1))) // rate limit: back off and retry
      continue
    }
    if (r.status === 429) throw Object.assign(new Error('rate limited'), { rateLimited: true })
    if (!r.ok) throw Object.assign(new Error(`coingecko ${r.status} on ${path.split('?')[0]}`), { status: r.status })
    return r.json()
  }
}

// timeoutMs: only for optional calls (their callers .catch() to null), so a slow provider cannot stall the report.
// Fallback: when the Pro API fails (outage, bad key, quota), the same onchain data is asked once from the free public
// GeckoTerminal API, so a CoinGecko Pro problem does not take the whole app down.
export async function cg(path, key, timeoutMs = 0) {
  if (!key) return cgOnce(PUBLIC, path, '', timeoutMs)
  try {
    return await cgOnce(PRO, path, key, timeoutMs)
  } catch (e) {
    if (timeoutMs && e?.name === 'TimeoutError') throw e // optional call: its caller already falls back to null
    stats.cgFallback++
    stats.lastFallbackAt = Date.now()
    return cgOnce(PUBLIC, path, '', timeoutMs)
  }
}
