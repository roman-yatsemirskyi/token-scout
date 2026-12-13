// Independent fallback: DexScreener (when both CoinGecko endpoints fail). Split out of handler.mjs; behavior unchanged.
import { cleanText, safeImage, num, stats } from './core.mjs'

// ---------- Independent fallback: DexScreener (when both CoinGecko endpoints fail) ----------
// A reduced report: price, pools, liquidity, age. Holder data and CoinGecko scores are null, so the app shows those
// checks as "unknown" instead of guessing. The report says where its data came from.
export const DEX = 'https://api.dexscreener.com'
export async function dexReport(address) {
  const r = await fetch(`${DEX}/token-pairs/v1/solana/${address}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(4000),
  })
  if (!r.ok) throw new Error(`dexscreener ${r.status}`)
  const pairs = (await r.json()) ?? []
  const own = (Array.isArray(pairs) ? pairs : []).filter((p) => p?.baseToken?.address === address)
  if (!own.length) return null
  own.sort((a, b) => (num(b?.liquidity?.usd) ?? 0) - (num(a?.liquidity?.usd) ?? 0))
  const top = own.slice(0, 5)
  const created = own.map((p) => num(p.pairCreatedAt)).filter((x) => x !== null)
  const b = top[0].baseToken ?? {}
  stats.dexFallback++
  return {
    source: 'dexscreener',
    degraded: true,
    fetchedAt: new Date().toISOString(),
    token: {
      address,
      name: cleanText(b.name),
      symbol: cleanText(b.symbol, 16),
      image: safeImage(top[0].info?.imageUrl),
      coingeckoId: null,
      priceUsd: num(top[0].priceUsd),
      fdvUsd: num(top[0].fdv),
      marketCapUsd: num(top[0].marketCap),
      totalReserveUsd: own.reduce((s, p) => s + (num(p?.liquidity?.usd) ?? 0), 0),
      gtScore: null,
      gtVerified: null,
      mintAuthority: null,
      freezeAuthority: null,
      isHoneypot: null,
      holdersCount: null,
      top10Pct: null,
      devHoldingPct: null,
      websites: [],
      twitter: null,
      lockedLiquidityPct: null,
      lockedLiquidityPool: null,
      topHolders: [],
      oldestPoolCreatedAt: created.length ? new Date(Math.min(...created)).toISOString() : null,
    },
    pools: top.map((p) => ({
      address: p.pairAddress ?? null,
      name: cleanText(`${p.baseToken?.symbol ?? '?'} / ${p.quoteToken?.symbol ?? '?'}`),
      dex: p.dexId ?? null,
      liquidityUsd: num(p?.liquidity?.usd),
      createdAt: num(p.pairCreatedAt) !== null ? new Date(num(p.pairCreatedAt)).toISOString() : null,
      buys24: num(p?.txns?.h24?.buys),
      sells24: num(p?.txns?.h24?.sells),
      volume24: num(p?.volume?.h24),
      priceChange24: num(p?.priceChange?.h24),
    })),
    trades: null,
  }
}
