import { address as toAddress, type Address } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'

import { mainnetRpc } from '@/features/wallet/data-access/mainnet-rpc'

import { scoutGet, serverError } from './api'
import { assess, type ScoutReport, type Verdict } from './risk'

const TOKEN_PROGRAM = toAddress('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const TOKEN_2022_PROGRAM = toAddress('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')

export type Holding = { mint: string; amount: number }
export type CheckedHolding = Holding & {
  report: ScoutReport | null
  verdict: Verdict | null
  valueUsd: number | null
  error?: string
}

type ParsedAccount = {
  account: { data: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number | null } } } } }
}

// Real holdings live on mainnet; CoinGecko has no data for devnet test tokens.
// A failed RPC call is an error, never "no tokens": an empty wallet and an offline phone must look different.
export async function getHoldings(owner: Address): Promise<Holding[]> {
  const results = await Promise.all(
    [TOKEN_PROGRAM, TOKEN_2022_PROGRAM].map((programId) =>
      mainnetRpc
        .getTokenAccountsByOwner(owner, { programId }, { encoding: 'jsonParsed' })
        .send()
        .then((r) => r.value as unknown as ParsedAccount[]),
    ),
  ).catch(() => {
    throw new Error('Could not read this wallet from Solana right now. Check your connection and try again.')
  })
  const byMint = new Map<string, number>()
  for (const acc of results.flat()) {
    const info = acc.account.data.parsed?.info
    const amount = info?.tokenAmount?.uiAmount ?? 0
    if (info?.mint && amount > 0) byMint.set(info.mint, (byMint.get(info.mint) ?? 0) + amount)
  }
  return [...byMint.entries()].map(([mint, amount]) => ({ amount, mint }))
}

export const MAX_CHECKED = 20

export type WalletCheck = { items: CheckedHolding[]; total: number }

export async function checkHoldings(holdings: Holding[]): Promise<CheckedHolding[]> {
  if (!holdings.length) return []
  const list = holdings.slice(0, MAX_CHECKED)
  // Up to 20 tokens in one call: give the proxy more time than a single report.
  const { body, status } = await scoutGet(`/api/portfolio?addresses=${list.map((h) => h.mint).join(',')}`, 45_000)
  if (status < 200 || status >= 300 || !body?.reports) throw serverError(status, body)
  const out = list.map((h): CheckedHolding => {
    const rep = body.reports[h.mint] as (ScoutReport & { error?: string }) | null
    if (!rep || rep.error)
      return { ...h, error: rep?.error ?? 'No CoinGecko data', report: null, valueUsd: null, verdict: null }
    const verdict = assess(rep)
    return { ...h, report: rep, valueUsd: rep.token.priceUsd !== null ? rep.token.priceUsd * h.amount : null, verdict }
  })
  // Riskiest first, then by value.
  return out.sort(
    (a, b) => (a.verdict?.score ?? 101) - (b.verdict?.score ?? 101) || (b.valueUsd ?? 0) - (a.valueUsd ?? 0),
  )
}

export function useWalletCheck(owner: Address | undefined, enabled: boolean) {
  return useQuery({
    enabled: !!owner && enabled,
    queryFn: async (): Promise<WalletCheck> => {
      const holdings = await getHoldings(owner!)
      return { items: await checkHoldings(holdings), total: holdings.length }
    },
    queryKey: ['scout-wallet-check', owner],
    staleTime: 60_000,
  })
}
