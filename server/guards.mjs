// Two "can I get my money back" checks for /api/token (order 17):
//  1) sellCheck: can the token actually be sold? A Jupiter quote for selling ~$100 of it into USDC.
//     Static checks (mint/freeze/honeypot flags) do not see a token with no sell route or a pool that eats the sale.
//  2) impostorOf: a token that copies the ticker of a top CoinGecko coin (by market cap) but has a different address.
//     Fake $USDC / $JUP / $SKR tokens are the main trap for new users.
// Both are optional: any provider error gives null and never breaks the report.

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
const JUP_QUOTE = 'https://lite-api.jup.ag/swap/v1/quote'
export const SELL_USD = 100
export const SELL_BUDGET_MS = 800
const SELL_TTL_MS = 60 * 1000
// Jupiter answers 400 with these codes when nothing can buy the token from you.
const NO_ROUTE_CODES = new Set(['COULD_NOT_FIND_ANY_ROUTE', 'TOKEN_NOT_TRADABLE', 'NO_ROUTES_FOUND'])

function setCapped(map, k, v, max) {
  map.delete(k)
  map.set(k, v)
  if (map.size > max) map.delete(map.keys().next().value)
}

// Resolves to fallback after ms; the promise itself keeps running (and fills its cache for the next request).
function within(promise, ms, fallback) {
  if (ms <= 0) return Promise.resolve(fallback)
  let timer
  return Promise.race([
    promise,
    new Promise((res) => {
      timer = setTimeout(() => res(fallback), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

// ---------- 1. Sell check (Jupiter quote) ----------
// { routable, priceImpactPct (percent, Jupiter's estimate), inUsd, outUsd, outMint, checkedAt } | throws on provider error.
export async function sellQuote(mint, priceUsd, decimals, fetchImpl = fetch) {
  if (!(priceUsd > 0) || !Number.isInteger(decimals) || decimals < 0 || decimals > 18)
    throw new Error('no price/decimals')
  const outMint = mint === USDC ? USDT : USDC // both have 6 decimals and trade at ~$1
  const raw = Math.round((SELL_USD / priceUsd) * 10 ** decimals)
  if (!(raw >= 1) || raw > 1.8e19) throw new Error('amount out of range') // u64
  const amount = BigInt(raw).toString()
  const url = `${JUP_QUOTE}?inputMint=${mint}&outputMint=${outMint}&amount=${amount}&slippageBps=300`
  // Up to 2 tries inside the budget: the first call of a cold function sometimes spends most of it on TLS.
  const r = await fetchImpl(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(SELL_BUDGET_MS + 1500),
  })
  const checkedAt = new Date().toISOString()
  const inUsd = Math.round((raw / 10 ** decimals) * priceUsd * 100) / 100
  if (r.status === 400) {
    const j = await r.json().catch(() => null)
    if (j && NO_ROUTE_CODES.has(j.errorCode))
      return { routable: false, priceImpactPct: null, inUsd, outUsd: null, outMint, checkedAt, error: j.errorCode }
    throw new Error(`jupiter 400 ${j?.errorCode ?? ''}`)
  }
  if (!r.ok) throw new Error(`jupiter ${r.status}`)
  const j = await r.json()
  const out = Number(j?.outAmount)
  if (!Number.isFinite(out)) throw new Error('jupiter shape')
  const imp = Number(j?.priceImpactPct)
  return {
    routable: out > 0,
    priceImpactPct: Number.isFinite(imp) ? Math.round(imp * 100 * 100) / 100 : null, // Jupiter gives a fraction
    inUsd,
    outUsd: Math.round((out / 1e6) * 100) / 100,
    outMint,
    checkedAt,
  }
}

const sellCache = new Map() // mint -> { at, value } (successes only)
const sellInflight = new Map()
export function cachedSell(mint, priceUsd, decimals) {
  const hit = sellCache.get(mint)
  if (hit && Date.now() - hit.at < SELL_TTL_MS) return Promise.resolve(hit.value)
  if (sellInflight.has(mint)) return sellInflight.get(mint)
  const p = sellQuote(mint, priceUsd, decimals)
    .then((value) => {
      setCapped(sellCache, mint, { at: Date.now(), value }, 2000)
      return value
    })
    .finally(() => sellInflight.delete(mint))
  sellInflight.set(mint, p)
  return p
}

// Sell check started as soon as the token's price and decimals arrive. Resolves within the budget (null if not done).
export function sellHook(mint, deadline) {
  let start
  const value = new Promise((res) => {
    start = res
  }).then((tok) => {
    if (!tok || !(tok.priceUsd > 0) || !Number.isInteger(tok.decimals)) return null
    const ms = Math.min(SELL_BUDGET_MS, deadline - Date.now())
    return within(
      cachedSell(mint, tok.priceUsd, tok.decimals).catch(() => null),
      ms,
      null,
    )
  })
  return { value, onToken: start }
}

// ---------- 2. Impostor: top CoinGecko ticker, different address ----------
const TOP_TTL_MS = 6 * 3600 * 1000
const TOP_PAGES = 2 // 2 x 250 = top 500 by market cap
// Solana tokens that are checked even if the market list is unavailable or they fall out of the top 500.
// Addresses verified against CoinGecko /coins/{id} platforms.solana on 12.12.2026.
// SOL is native; as an SPL token it is wrapped SOL (So111…), the only "SOL" mint that is real.
export const PINNED = [
  { id: 'solana', name: 'Solana', symbol: 'SOL', realMint: 'So11111111111111111111111111111111111111112' },
  { id: 'usd-coin', name: 'USDC', symbol: 'USDC', realMint: USDC },
  { id: 'tether', name: 'Tether', symbol: 'USDT', realMint: USDT },
  {
    id: 'jupiter-exchange-solana',
    name: 'Jupiter',
    symbol: 'JUP',
    realMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  },
  { id: 'bonk', name: 'Bonk', symbol: 'BONK', realMint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { id: 'seeker', name: 'Seeker', symbol: 'SKR', realMint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3' },
  { id: 'dogwifcoin', name: 'dogwifhat', symbol: 'WIF', realMint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm' },
  {
    id: 'pyth-network',
    name: 'Pyth Network',
    symbol: 'PYTH',
    realMint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  },
  { id: 'jito-governance-token', name: 'Jito', symbol: 'JTO', realMint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL' },
  { id: 'raydium', name: 'Raydium', symbol: 'RAY', realMint: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R' },
  {
    id: 'official-trump',
    name: 'Official Trump',
    symbol: 'TRUMP',
    realMint: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN',
  },
]

// Cyrillic / Greek letters that look like Latin ones: "ВОNК" (Cyrillic В, О, К) must still match BONK.
const LOOKALIKE = {
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'H',
  О: 'O',
  Р: 'P',
  С: 'C',
  Т: 'T',
  Х: 'X',
  У: 'Y',
  І: 'I',
  Ј: 'J',
  Ѕ: 'S',
  а: 'A',
  в: 'B',
  е: 'E',
  к: 'K',
  м: 'M',
  н: 'H',
  о: 'O',
  р: 'P',
  с: 'C',
  т: 'T',
  х: 'X',
  у: 'Y',
  і: 'I',
  ј: 'J',
  ѕ: 'S',
  Α: 'A',
  Β: 'B',
  Ε: 'E',
  Ζ: 'Z',
  Η: 'H',
  Ι: 'I',
  Κ: 'K',
  Μ: 'M',
  Ν: 'N',
  Ο: 'O',
  Ρ: 'P',
  Τ: 'T',
  Υ: 'Y',
  Χ: 'X',
  α: 'A',
  ε: 'E',
  ι: 'I',
  κ: 'K',
  ν: 'V',
  ο: 'O',
  ρ: 'P',
  τ: 'T',
  υ: 'U',
  χ: 'X',
}
export function normSymbol(s) {
  if (typeof s !== 'string') return ''
  return s
    .normalize('NFKC') // fullwidth ＢＯＮＫ, math letters
    .replace(/[​-‏⁠﻿\s]/g, '') // zero-width and spaces
    .replace(/^\$+/, '')
    .replace(/./gu, (c) => LOOKALIKE[c] ?? c)
    .toUpperCase()
}

let top = null // { at, lists: { bySymbol: Map(SYMBOL -> [{ id, name, symbol, rank }]), byId: Map(id -> { rank, marketCap }) } }
let topInflight = null
async function loadTop(key) {
  const base = key ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3'
  const headers = key ? { 'x-cg-pro-api-key': key, accept: 'application/json' } : { accept: 'application/json' }
  const pages = await Promise.all(
    Array.from({ length: TOP_PAGES }, (_, i) =>
      fetch(`${base}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${i + 1}`, {
        headers,
        signal: AbortSignal.timeout(8000),
      }).then((r) => {
        if (!r.ok) throw new Error(`coingecko ${r.status} on coins/markets`)
        return r.json()
      }),
    ),
  )
  const bySymbol = new Map()
  const byId = new Map()
  for (const c of pages.flat()) {
    if (!c?.id || !c.symbol) continue
    byId.set(c.id, {
      rank: c.market_cap_rank ?? null,
      marketCap: typeof c.market_cap === 'number' ? c.market_cap : null,
    })
    const sym = normSymbol(c.symbol)
    if (!sym) continue
    if (!bySymbol.has(sym)) bySymbol.set(sym, [])
    bySymbol
      .get(sym)
      .push({ id: c.id, name: c.name ?? c.id, symbol: String(c.symbol).toUpperCase(), rank: c.market_cap_rank ?? null })
  }
  if (bySymbol.size < 100) throw new Error('coins/markets too short')
  return { bySymbol, byId }
}
// Top-500 list { bySymbol, byId }, cached 6 h; on a failed refresh the old list stays in use.
export function topCoinsNow() {
  return top?.lists ?? null
}
export function topCoins(key) {
  if (top && Date.now() - top.at < TOP_TTL_MS) return Promise.resolve(top.lists)
  if (!topInflight) {
    topInflight = loadTop(key)
      .then((lists) => {
        top = { at: Date.now(), lists }
        return lists
      })
      .catch((e) => {
        if (top) return top.lists
        throw e
      })
      .finally(() => {
        topInflight = null
      })
  }
  return topInflight
}

// Solana address of a CoinGecko coin: string, null (no Solana token), throws on error. Cached 6 h.
const realMintCache = new Map()
async function realSolanaMint(id, key) {
  const hit = realMintCache.get(id)
  if (hit && Date.now() - hit.at < TOP_TTL_MS) return hit.value
  const base = key ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3'
  const headers = key ? { 'x-cg-pro-api-key': key, accept: 'application/json' } : { accept: 'application/json' }
  const r = await fetch(
    `${base}/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
    { headers, signal: AbortSignal.timeout(4000) },
  )
  if (!r.ok) throw new Error(`coingecko ${r.status} on coins/${id}`)
  const j = await r.json()
  const sol = j?.platforms?.solana
  const value = typeof sol === 'string' && sol ? sol : null
  setCapped(realMintCache, id, { at: Date.now(), value }, 1000)
  return value
}

// Pure decision (exported for tests). candidates: top coins + pinned entries with this symbol.
// Returns 'real' | 'listed' | { coin } (needs realMint) | null (no top coin with this ticker).
export function impostorCandidate(mint, coingeckoId, candidates) {
  if (!candidates.length) return null
  if (candidates.some((c) => c.realMint && c.realMint === mint)) return 'real'
  if (coingeckoId && candidates.some((c) => c.id === coingeckoId)) return 'real'
  // CoinGecko lists this mint as its own coin (it vets listings): a ticker shared by two real projects, not a copy.
  if (coingeckoId) return 'listed'
  const best = candidates.slice().sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9))[0]
  return { coin: best }
}

// { id, name, symbol, realMint | null, marketCapRank } | null. Never throws.
// A mint whose real address could not be looked up is not flagged (no false alarms on provider errors).
// jup (optional): { bySymbol(sym) -> [{ id, name, symbol, mcap }], verified(mint) -> bool } from the Jupiter lists.
// Second reference after CoinGecko: a Jupiter-verified token ($1M+ cap) with the same ticker. Used only when no top
// CoinGecko coin has this ticker, the mint is not verified itself and CoinGecko does not list it.
export function jupiterImpostor(mint, sym, coingeckoId, jup) {
  if (!jup || coingeckoId || jup.verified(mint)) return null
  const refs = jup.bySymbol(sym).filter((r) => r.id !== mint)
  if (!refs.length) return null
  const best = refs.slice().sort((a, b) => (b.mcap ?? 0) - (a.mcap ?? 0))[0]
  return {
    id: best.id,
    name: best.name,
    symbol: best.symbol,
    realMint: best.id,
    marketCapRank: null,
    source: 'jupiter',
  }
}

export async function impostorOf({ mint, symbol, coingeckoId }, key, budgetMs = 1000, jup = null) {
  const sym = normSymbol(symbol)
  if (!sym) return null
  const lists = await within(
    topCoins(key).catch(() => null),
    budgetMs,
    null,
  )
  const fromTop = lists?.bySymbol.get(sym) ?? []
  const pinned = PINNED.filter((p) => p.symbol === sym)
  const rankOf = (id) => lists?.byId.get(id)?.rank ?? null
  const candidates = [
    ...pinned.map((p) => ({ ...p, rank: rankOf(p.id) })),
    ...fromTop.filter((c) => !pinned.some((p) => p.id === c.id)),
  ]
  const d = impostorCandidate(mint, coingeckoId, candidates)
  if (d === null) return jupiterImpostor(mint, sym, coingeckoId, jup)
  if (typeof d === 'string') return null
  const coin = d.coin
  let realMint = coin.realMint
  if (realMint === undefined) {
    realMint = await within(
      realSolanaMint(coin.id, key).catch(() => undefined),
      budgetMs,
      undefined,
    )
    if (realMint === undefined) return null
    if (realMint === mint) return null
  }
  return {
    id: coin.id,
    name: coin.name,
    symbol: coin.symbol,
    realMint: realMint ?? null,
    marketCapRank: coin.rank ?? null,
    source: 'coingecko',
  }
}
