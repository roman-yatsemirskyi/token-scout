import type { SolanaSignInInput } from '@solana/wallet-standard-features'
import { createSignInMessageText } from '@solana/wallet-standard-util'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useCallback } from 'react'

import { fetchServerSiwsInput, postServerVerify } from '@/features/seeker/seeker-api'
import { seekerSession } from '@/features/seeker/seeker-session-store'
import {
  createLocalSiwsInput,
  normalizeSiwsProof,
  type SiwsInput,
  type SiwsProof,
  verifySiwsProof,
} from '@/features/seeker/seeker-siws'
import { APP_DOMAIN, APP_URI } from '@/features/wallet/util/create-sign-in-payload'
import { isNoWalletInstalled, isWalletConnectionCanceled } from '@/features/wallet/ui/wallet-ui-connect-button'

// Same proxy as the token reports (EXPO_PUBLIC_SCOUT_API); repeated here to stay out of src/features/scout.
const SCOUT_API = (process.env.EXPO_PUBLIC_SCOUT_API ?? 'https://token-scout-proxy.vercel.app').replace(/\/$/, '')

export type SiwsConnectOutcome =
  | { kind: 'signed-in'; address: string; verifiedBy: 'device' | 'server' }
  // The wallet authorized the app but does not support Sign In With Solana (no sign_in_result).
  | { kind: 'connected-without-siws'; address: string }

export class SiwsVerificationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SiwsVerificationError'
  }
}

/**
 * Connect = Sign In With Solana, in one wallet prompt (MWA authorize with a sign_in_payload).
 * 1. Payload: issued by the proxy when it has /api/seeker/nonce, else issued on the device.
 * 2. The returned signature is verified on the device (ed25519, key derived from the address).
 * 3. With a server payload, the proxy verifies it too and owns the Seeker result.
 * Wallets without SIWS support still end up connected (reported as 'connected-without-siws').
 */
export function useSiwsConnect() {
  const { chain, signIn, signMessages, store } = useMobileWallet()

  return useCallback(
    async ({ address }: { address?: string } = {}): Promise<SiwsConnectOutcome> => {
      const serverInput = await fetchServerSiwsInput(SCOUT_API)
      const input: SiwsInput = serverInput
        ? { ...serverInput, ...(address ? { address } : {}) }
        : createLocalSiwsInput({ address, chainId: chain, domain: APP_DOMAIN, uri: APP_URI })

      let proof: SiwsProof
      if (address) {
        // Already connected: sign the SIWS text ourselves as a plain message. The MWA "sign in" fallback for an
        // existing session sends the text base64url-encoded and some wallets decode it as plain base64, which
        // corrupts the signed text (seen on device with the Solana Mobile fakewallet).
        const message = new TextEncoder().encode(
          createSignInMessageText({ ...input, address, domain: input.domain ?? APP_DOMAIN } as SolanaSignInInput & {
            address: string
            domain: string
          }),
        )
        const signed = await signMessages(message)
        if (!(signed instanceof Uint8Array) || signed.length < 64) {
          throw new SiwsVerificationError(
            'The wallet did not return a signature. You are connected, but not signed in.',
          )
        }
        proof = {
          address,
          signature: signed.slice(signed.length - 64),
          signedMessage: signed.length > 64 ? signed.slice(0, signed.length - 64) : message,
        }
      } else {
        const wasConnected = !!store.$selectedAccount.get()
        let output: Awaited<ReturnType<typeof signIn>>
        try {
          output = await signIn(input as Parameters<typeof signIn>[0])
        } catch (error) {
          if (isWalletConnectionCanceled(error) || isNoWalletInstalled(error)) throw error
          // wallet-ui persists the authorization before it notices a missing sign_in_result, so the wallet
          // may be connected already: then report that this wallet does not support SIWS.
          const now = store.$selectedAccount.get()
          const noSiws = error instanceof Error && error.message.includes('Sign in result not retrieved')
          if (noSiws && now) return { address: now.address, kind: 'connected-without-siws' }
          if (!wasConnected && now) return { address: now.address, kind: 'connected-without-siws' }
          // A declined prompt also lands here (MWA reports it as ERROR_AUTHORIZATION_FAILED), so no automatic
          // second prompt: the Wallet screen offers "Connect without signing in" instead.
          throw error
        }
        proof = normalizeSiwsProof({
          address: output.account.address.toString(),
          signature: output.signature,
          signedMessage: output.signedMessage,
        })
      }
      if (!verifySiwsProof(input, proof)) {
        throw new SiwsVerificationError(
          'The wallet returned a sign-in signature that does not match the request. You are connected, but not signed in.',
        )
      }

      let verifiedBy: 'device' | 'server' = 'device'
      let serverSeekerMints: string[] | undefined
      if (serverInput?.nonce) {
        try {
          const result = await postServerVerify(SCOUT_API, { ...proof, nonce: serverInput.nonce, payload: serverInput })
          verifiedBy = 'server'
          serverSeekerMints = result.seekerMints
        } catch {
          // The device check above already passed; the server result is a bonus, not a gate.
        }
      }

      seekerSession.set({
        address: proof.address,
        input,
        serverSeekerMints,
        signature: Array.from(proof.signature),
        signedAt: Date.now(),
        signedMessage: Array.from(proof.signedMessage),
        verifiedBy,
      })
      return { address: proof.address, kind: 'signed-in', verifiedBy }
    },
    [chain, signIn, signMessages, store],
  )
}
