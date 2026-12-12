// Pulls a Solana address out of text shared from another app (a link or a post).
// Supported sources: dexscreener.com, pump.fun, jup.ag, solscan.io, birdeye.so, geckoterminal.com, x.com, or a bare address.
// A pool/pair address (dexscreener, geckoterminal) is passed through as is: the proxy resolves a pool to its token.

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const NOT_BASE58 = /[^1-9A-HJ-NP-Za-km-z]+/

// Quote tokens that sit next to the real token in swap links (jup.ag/swap/SOL-<mint>, ...).
const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112', // wrapped SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
])

// True when the string decodes from base58 to exactly 32 bytes (a Solana public key).
// This rejects long words and other ids that only look like base58.
export function isPublicKey(s: string): boolean {
  if (s.length < 32 || s.length > 44) return false
  const bytes: number[] = []
  for (const ch of s) {
    let carry = ALPHABET.indexOf(ch)
    if (carry < 0) return false
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58
      bytes[i] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  let zeros = 0
  while (s[zeros] === '1') zeros++
  return bytes.length + zeros === 32
}

export function addressFromSharedText(text: string | null | undefined): string | null {
  if (!text) return null
  let s = text
  try {
    s = decodeURIComponent(text)
  } catch {
    // keep the raw text if it has a broken %-escape
  }
  // Split on anything that is not base58, so a longer id (e.g. an 88-char tx signature) never yields a fragment.
  const candidates = s.split(NOT_BASE58).filter(isPublicKey)
  if (!candidates.length) return null
  return candidates.find((c) => !QUOTE_MINTS.has(c)) ?? candidates[0]
}
