import { useStore } from '@nanostores/react'
import { useQuery } from '@tanstack/react-query'
import { atom } from 'nanostores'

import { scoutGet, serverError } from './api'

export const CURRENCIES = [
  'usd',
  'eur',
  'gbp',
  'jpy',
  'cny',
  'inr',
  'brl',
  'try',
  'pln',
  'uah',
  'ngn',
  'sol',
  'btc',
  'eth',
] as const
export type Currency = (typeof CURRENCIES)[number]

// Crypto units are shown as a suffix ("12.4 SOL"), fiat as a prefix symbol.
const CRYPTO: Partial<Record<Currency, string>> = { btc: 'BTC', eth: 'ETH', sol: 'SOL' }

const SYMBOL: Record<Currency, string> = {
  brl: 'R$',
  btc: '',
  cny: 'CN¥',
  eth: '',
  eur: '€',
  gbp: '£',
  inr: '₹',
  jpy: '¥',
  ngn: '₦',
  pln: 'zł',
  sol: '',
  try: '₺',
  uah: '₴',
  usd: '$',
}

export const currencyStore = atom<Currency>('usd')

export function useFx() {
  return useQuery({
    queryFn: async () => {
      const { body, status } = await scoutGet<{ rates: Partial<Record<Currency, number>> }>('/api/fx')
      if (status < 200 || status >= 300 || !body?.rates) throw serverError(status, body)
      return body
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
      if (usdValue === null || usdValue === undefined) return 'no price'
      const n = usdValue * k
      const unit = CRYPTO[cur]
      const num = (v: number) => {
        if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`
        if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`
        if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`
        if (v >= 1) return v.toFixed(2)
        if (v === 0) return '0'
        if (v >= 0.0001) return v.toPrecision(3)
        // Tiny prices: 0.0000000331 -> "0.0₇331" (count of zeros as a subscript, the usual crypto notation)
        let zeros = Math.floor(-Math.log10(v))
        let n3 = Math.round(v * 10 ** (zeros + 3))
        if (n3 >= 1000) {
          zeros -= 1
          n3 = Math.round(n3 / 10)
        }
        const digits = String(n3).replace(/0+$/, '') || '0'
        const sub = String(zeros).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[Number(d)])
        return `0.0${sub}${digits}`
      }
      return unit ? `${num(n)} ${unit}` : `${SYMBOL[cur]}${num(n)}`
    },
  }
}
