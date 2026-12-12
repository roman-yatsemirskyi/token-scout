// Sign In With Solana (SIWS) for the Connect flow: build the payload and verify what the wallet returned.
// Pure module (no React Native imports, relative imports only) so it can be tested under plain Node.
import { address as toAddress, getAddressEncoder } from '@solana/kit'
import type { SolanaSignInInput } from '@solana/wallet-standard-features'
import { verifySignIn } from '@solana/wallet-standard-util'

// The fields we put in a payload. Mirrors the MWA `SignInPayload` / wallet-standard `SolanaSignInInput`.
export type SiwsInput = {
  address?: string
  chainId?: string
  domain?: string
  expirationTime?: string
  issuedAt?: string
  nonce?: string
  statement?: string
  uri?: string
  version?: string
}

// What the wallet hands back from `signIn`, reduced to plain values.
export type SiwsProof = {
  address: string
  signature: Uint8Array
  signedMessage: Uint8Array
}

export const SIWS_STATEMENT =
  'Sign in to Token Scout. This proves you own this wallet; it costs nothing and moves no funds.'
export const SIWS_TTL_SECONDS = 5 * 60

function randomNonce(length = 16) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('')
}

/**
 * A device-issued payload for "Connect = Sign in". No `address`: the wallet picks the account in the same prompt.
 * Kept to the core SIWS fields (no resources / requestId / notBefore) for the widest wallet compatibility.
 */
export function createLocalSiwsInput({
  address,
  chainId,
  domain,
  now = new Date(),
  uri,
}: {
  address?: string
  chainId: string
  domain: string
  now?: Date
  uri: string
}): SiwsInput {
  return {
    ...(address ? { address } : {}),
    chainId,
    domain,
    expirationTime: new Date(now.getTime() + SIWS_TTL_SECONDS * 1000).toISOString(),
    issuedAt: now.toISOString(),
    nonce: randomNonce(),
    statement: SIWS_STATEMENT,
    uri,
    version: '1',
  }
}

/**
 * Verifies a SIWS result against the payload we asked the wallet to sign.
 * - Every field the wallet signed must equal what we requested (domain, nonce, statement, chain, times...).
 * - The ed25519 key is derived from the address, never taken from the wallet's account object: `verifySignIn`
 *   alone does not bind the key to the address, so a throwaway key could otherwise "sign in" as anyone.
 * Returns false for any malformed input instead of throwing.
 */
export function verifySiwsProof(input: SiwsInput, proof: SiwsProof): boolean {
  if (!(proof.signature instanceof Uint8Array) || proof.signature.length !== 64) return false
  if (!(proof.signedMessage instanceof Uint8Array) || proof.signedMessage.length === 0) return false
  // When we asked for a specific account, a signature from any other account is not an answer.
  if (input.address && input.address !== proof.address) return false
  let publicKey: Uint8Array
  try {
    publicKey = new Uint8Array(getAddressEncoder().encode(toAddress(proof.address)))
  } catch {
    return false
  }
  if (publicKey.length !== 32) return false
  try {
    return verifySignIn({ ...input, address: proof.address } as SolanaSignInInput, {
      account: { address: proof.address, chains: [], features: [], publicKey },
      signature: proof.signature,
      signedMessage: proof.signedMessage,
    })
  } catch {
    return false
  }
}

const B64_TEXT = /^[A-Za-z0-9+/_-]+={0,2}$/
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const SIWS_HEADER = ' wants you to sign in with your Solana account:'

function base64ToBytes(text: string): Uint8Array | null {
  const clean = text.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  if (clean.length % 4 === 1) return null
  const out: number[] = []
  let buffer = 0
  let bits = 0
  for (const char of clean) {
    const value = B64_ALPHABET.indexOf(char)
    if (value < 0) return null
    buffer = ((buffer << 6) | value) & 0xffffff
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >> bits) & 0xff)
    }
  }
  return Uint8Array.from(out)
}

function asciiText(bytes: Uint8Array) {
  let text = ''
  for (const byte of bytes) {
    if (byte > 0x7e || byte < 0x20) return null
    text += String.fromCharCode(byte)
  }
  return text
}

function decodeBase64Bytes(bytes: Uint8Array) {
  const text = asciiText(bytes)
  return text && B64_TEXT.test(text) ? base64ToBytes(text) : null
}

/**
 * MWA returns `sign_in_result.signature` / `signed_message` as base64 strings, and wallet-ui's `signIn` turns those
 * strings into bytes with TextEncoder instead of decoding them. Undo that here; real bytes pass through unchanged.
 */
export function normalizeSiwsProof(proof: SiwsProof): SiwsProof {
  let { signature, signedMessage } = proof
  if (signature instanceof Uint8Array && signature.length !== 64) {
    const decoded = decodeBase64Bytes(signature)
    if (decoded && decoded.length === 64) signature = decoded
  }
  if (signedMessage instanceof Uint8Array && !signedMessageText(signedMessage).includes(SIWS_HEADER)) {
    const decoded = decodeBase64Bytes(signedMessage)
    if (decoded && signedMessageText(decoded).includes(SIWS_HEADER)) signedMessage = decoded
  }
  return { address: proof.address, signature, signedMessage }
}

/** True while `now` is inside the payload's validity window. */
export function isSiwsInputFresh(input: SiwsInput, now = Date.now()) {
  const exp = input.expirationTime ? Date.parse(input.expirationTime) : NaN
  return Number.isFinite(exp) ? now < exp : true
}

export function signedMessageText(bytes: Uint8Array) {
  try {
    return new TextDecoder().decode(bytes)
  } catch {
    return ''
  }
}
