import { useStore } from '@nanostores/react'
import { useQuery } from '@tanstack/react-query'
import { atom } from 'nanostores'

import { SCOUT_API } from './api'

export const CURRENCIES = ['usd', 'eur', 'uah', 'gbp', 'pln', 'try', 'inr', 'brl', 'ngn', 'jpy'] as const
export type Currency = (typeof CURRENCIES)[number]

const SYMBOL: Record<Currency, string> = {
  brl: 'R$',
  eur: '€',
  gbp: '£',
  inr: '₹',
  jpy: '¥',
  ngn: '₦',
  pln: 'zł',
  try: '₺',
  uah: '₴',
  usd: '$',
}

export const currencyStore = atom<Currency>('usd')

export function useFx() {
  return useQuery({
    queryFn: async () => {
      const r = await fetch(`${SCOUT_API}/api/fx`)
      if (!r.ok) throw new Error(`fx ${r.status}`)
      return (await r.json()) as { rates: Partial<Record<Currency, number>> }
    },
    queryKey: ['scout-fx'],
    staleTime: 10 * 60_000,
  })
}

// Returns a formatter that shows a USD amount in the user's chosen currency (falls back to USD).
export function useMoney() {
  const currency = useStore(currencyStore)
  const fx = useFx()
  const rate = currency === 'usd' ? 1 : (fx.data?.rates[currency] ?? null)
  const cur: Currency = rate === null ? 'usd' : currency
  const k = rate ?? 1
  return {
    currency: cur,
    format(usdValue: number | null | undefined) {
      if (usdValue === null || usdValue === undefined) return 'n/a'
      const n = usdValue * k
      const s = SYMBOL[cur]
      if (n >= 1e9) return `${s}${(n / 1e9).toFixed(2)}B`
      if (n >= 1e6) return `${s}${(n / 1e6).toFixed(2)}M`
      if (n >= 1e3) return `${s}${(n / 1e3).toFixed(1)}K`
      if (n >= 1) return `${s}${n.toFixed(2)}`
      if (n === 0) return `${s}0`
      return `${s}${n.toPrecision(3)}`
    },
  }
}
