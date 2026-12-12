import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

import { type SiwsInput, verifySiwsProof } from './seeker-siws'

// The last Sign In With Solana proof, kept on this device only (MMKV) so the Wallet screen can still say
// "Signed in as …" after a restart. It is re-verified (ed25519) every time it is loaded; a proof that no
// longer verifies is dropped.
export type SeekerSession = {
  address: string
  input: SiwsInput
  signature: number[]
  signedMessage: number[]
  signedAt: number
  /** 'server' once the proxy has verified the signature itself (see seeker-api.ts); else 'device'. */
  verifiedBy: 'device' | 'server'
  /** Seeker Genesis Token mints reported by the server verification (only when verifiedBy === 'server'). */
  serverSeekerMints?: string[]
}

const storage = createMMKV({ id: 'token-scout-seeker' })
const KEY = 'siws-session.v1'

function stillValid(s: SeekerSession | null): s is SeekerSession {
  if (!s || typeof s.address !== 'string' || !Array.isArray(s.signature) || !Array.isArray(s.signedMessage))
    return false
  return verifySiwsProof(s.input ?? {}, {
    address: s.address,
    signature: new Uint8Array(s.signature),
    signedMessage: new Uint8Array(s.signedMessage),
  })
}

function load(): SeekerSession | null {
  try {
    const raw = storage.getString(KEY)
    const parsed = raw ? (JSON.parse(raw) as SeekerSession) : null
    return stillValid(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const seekerSession = atom<SeekerSession | null>(load())

seekerSession.listen((value) => {
  try {
    if (value) storage.set(KEY, JSON.stringify(value))
    else storage.remove(KEY)
  } catch {
    // Storage failure only costs the "signed in" label after a restart.
  }
})

export function clearSeekerSession() {
  seekerSession.set(null)
}
