import { getPrimarySkrDomain, getSkrDomains } from '@solana-mobile/skr-domain'
import { getSeekerGenesisTokens } from '@solana-mobile/skr-genesis-token'
import { type Address, address as toAddress } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'

import { formatTokenAmount } from '@/features/seeker/seeker-format'
import { mainnetRpc } from '@/features/wallet/data-access/mainnet-rpc'

// SKR, the Seeker ecosystem token. Mint from https://docs.solanamobile.com/solana-mobile-stack/skr
// (checked live 12.12.2026: owner = SPL Token program, 6 decimals). Read from mainnet whatever cluster the app uses.
export const SKR_MINT = toAddress('SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3')

const HOUR = 60 * 60 * 1000

export type SkrName = { isPrimary: boolean; name: string }

/**
 * Reverse .skr lookup: the wallet's chosen (primary) name, else the first name it owns (sorted), else null.
 * A non-primary name can be pushed onto any wallet by anyone, so callers show it beside the address, never alone.
 * null = no name; a thrown error = RPC failure (react-query `isError`), never "no name".
 */
export function useSkrName(address: Address | undefined) {
  return useQuery({
    enabled: !!address,
    queryFn: async (): Promise<SkrName | null> => {
      const owner = address as Address
      const primary = await getPrimarySkrDomain(mainnetRpc, owner)
      if (primary) return { isPrimary: true, name: primary }
      const owned = await getSkrDomains(mainnetRpc, owner)
      return owned[0] ? { isPrimary: false, name: owned[0] } : null
    },
    queryKey: ['seeker-skr-name', address],
    retry: 1,
    staleTime: HOUR,
  })
}

export type SeekerGenesisToken = { memberNumber: string; mint: string }

/**
 * Seeker Genesis Tokens (one Token-2022 NFT per Seeker device) held by the address, via the official
 * @solana-mobile/skr-genesis-token package (checks group membership + metadata pointer, skips zero balances).
 * [] = not a Seeker wallet. RPC failure surfaces as `isError` and must not be shown as "not a Seeker".
 */
export function useSeekerGenesisTokens(address: Address | undefined) {
  return useQuery({
    enabled: !!address,
    queryFn: async (): Promise<SeekerGenesisToken[]> => {
      const tokens = await getSeekerGenesisTokens(mainnetRpc, address as Address)
      return tokens.map((t) => ({ memberNumber: t.memberNumber.toString(), mint: t.mint }))
    },
    queryKey: ['seeker-genesis-tokens', address],
    retry: 1,
    staleTime: HOUR,
  })
}

export type SkrBalance = { amount: bigint; decimals: number; uiAmount: string }

/** SKR held in the wallet's own token accounts (staked SKR is not included). */
export function useSkrBalance(address: Address | undefined) {
  return useQuery({
    enabled: !!address,
    queryFn: async (): Promise<SkrBalance> => {
      const { value } = await mainnetRpc
        .getTokenAccountsByOwner(
          address as Address,
          { mint: SKR_MINT },
          { commitment: 'confirmed', encoding: 'jsonParsed' },
        )
        .send()
      let amount = 0n
      let decimals = 6
      for (const item of value) {
        const info = (
          item.account.data as { parsed?: { info?: { tokenAmount?: { amount?: string; decimals?: number } } } }
        ).parsed?.info?.tokenAmount
        if (!info?.amount) continue
        amount += BigInt(info.amount)
        if (typeof info.decimals === 'number') decimals = info.decimals
      }
      return { amount, decimals, uiAmount: formatTokenAmount(amount, decimals) }
    },
    queryKey: ['seeker-skr-balance', address],
    retry: 1,
    staleTime: 60 * 1000,
  })
}
