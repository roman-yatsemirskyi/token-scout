// Token Scout proxy: the app never sees the CoinGecko API key.
// Standard fetch handler (Request -> Response): runs on Vercel Edge, Cloudflare Workers, Deno or Node 18+.
// GET /api/token?address=<solana mint>  -> compact JSON with everything the app needs for one report.
// GET /api/radar?kind=trending|new      -> up to 20 trending / new Solana pools with a quick risk score.

import { sellHook, impostorOf, topCoins, topCoinsNow, normSymbol } from './guards.mjs'

const PRO = 'https://pro-api.coingecko.com/api/v3/onchain'
const PUBLIC = 'https://api.geckoterminal.com/api/v2'
const NET = 'solana'
const CACHE_SECONDS = 60
const cache = new Map() // address -> { at, body }

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

function num(v) {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

// Provider health counters (read by /api/health?deep=1 and the structured log line).
export const stats = { cgFallback: 0, dexFallback: 0, rateLimited: 0, since: new Date().toISOString() }

// Display text from a token's own metadata is attacker-controlled: strip control and bidi characters (they can
// reverse or hide parts of a name), the "|" used as the field separator in on-chain verdict memos, and cap the length.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f­؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ|]/g
export function cleanText(v, max = 64) {
  if (v === null || v === undefined) return null
  const s = String(v).normalize('NFKC').replace(UNSAFE_CHARS, '').replace(/\s+/g, ' ').trim()
  if (!s) return null
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

async function cgOnce(base, path, key, timeoutMs) {
  const url = base + path
  const headers = { accept: 'application/json' }
  if (key) headers['x-cg-pro-api-key'] = key
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, timeoutMs ? { headers, signal: AbortSignal.timeout(timeoutMs) } : { headers })
    if (r.status === 404) return null
    if (r.status === 429 && attempt < 2) {
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1))) // rate limit: back off and retry
      continue
    }
    if (r.status === 429) throw Object.assign(new Error('rate limited'), { rateLimited: true })
    if (!r.ok) throw Object.assign(new Error(`coingecko ${r.status} on ${path.split('?')[0]}`), { status: r.status })
    return r.json()
  }
}

// timeoutMs: only for optional calls (their callers .catch() to null), so a slow provider cannot stall the report.
// Fallback: when the Pro API fails (outage, bad key, quota), the same onchain data is asked once from the free public
// GeckoTerminal API, so a CoinGecko Pro problem does not take the whole app down.
async function cg(path, key, timeoutMs = 0) {
  if (!key) return cgOnce(PUBLIC, path, '', timeoutMs)
  try {
    return await cgOnce(PRO, path, key, timeoutMs)
  } catch (e) {
    if (timeoutMs && e?.name === 'TimeoutError') throw e // optional call: its caller already falls back to null
    stats.cgFallback++
    stats.lastFallbackAt = Date.now()
    return cgOnce(PUBLIC, path, '', timeoutMs)
  }
}

// ---------- Independent fallback: DexScreener (when both CoinGecko endpoints fail) ----------
// A reduced report: price, pools, liquidity, age. Holder data and CoinGecko scores are null, so the app shows those
// checks as "unknown" instead of guessing. The report says where its data came from.
const DEX = 'https://api.dexscreener.com'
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
      image: top[0].info?.imageUrl ?? null,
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

// ---------- On-chain extras: Token-2022 extensions, mutable metadata, Jupiter verified ----------
// Every extra is optional: any error or a 2.5 s timeout gives null and never breaks the report.
const EXTRA_TIMEOUT_MS = 2500
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'
const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112', // SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
])

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function b58decode(s) {
  let n = 0n
  for (const c of s) {
    const i = B58.indexOf(c)
    if (i < 0) throw new Error('bad base58')
    n = n * 58n + BigInt(i)
  }
  const bytes = []
  while (n > 0n) {
    bytes.unshift(Number(n & 255n))
    n >>= 8n
  }
  for (const c of s) {
    if (c === '1') bytes.unshift(0)
    else break
  }
  return Uint8Array.from(bytes)
}
function b58encode(bytes) {
  let n = 0n
  for (const b of bytes) n = (n << 8n) | BigInt(b)
  let out = ''
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out
    n /= 58n
  }
  for (const b of bytes) {
    if (b === 0) out = '1' + out
    else break
  }
  return out
}

// ed25519 "is this 32-byte string a valid curve point" (a PDA must NOT be on the curve).
const P = 2n ** 255n - 19n
const modp = (a) => ((a % P) + P) % P
function powp(b, e) {
  let r = 1n
  b = modp(b)
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P
    b = (b * b) % P
    e >>= 1n
  }
  return r
}
const ED_D = modp(-121665n * powp(121666n, P - 2n))
const SQRT_M1 = powp(2n, (P - 1n) / 4n)
function isOnCurve(bytes) {
  let y = 0n
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes[i])
  const sign = y >> 255n
  y &= (1n << 255n) - 1n
  if (y >= P) return false
  const y2 = (y * y) % P
  const u = modp(y2 - 1n)
  const v = modp(ED_D * y2 + 1n)
  const v3 = (((v * v) % P) * v) % P
  const v7 = (((v3 * v3) % P) * v) % P
  let x = (((u * v3) % P) * powp(u * v7, (P - 5n) / 8n)) % P
  const vx2 = (v * ((x * x) % P)) % P
  if (vx2 === modp(-u)) x = (x * SQRT_M1) % P
  else if (vx2 !== u) return false
  if (x === 0n && sign === 1n) return false
  return true
}

async function findPda(seeds, programId) {
  const prog = b58decode(programId)
  const tail = new TextEncoder().encode('ProgramDerivedAddress')
  for (let bump = 255; bump >= 0; bump--) {
    const parts = [...seeds, Uint8Array.of(bump), prog, tail]
    const buf = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
    let o = 0
    for (const p of parts) {
      buf.set(p, o)
      o += p.length
    }
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
    if (!isOnCurve(h)) return b58encode(h)
  }
  throw new Error('no PDA')
}

function rpcUrl(env) {
  return (
    env.SOLANA_RPC ||
    (typeof process !== 'undefined' ? process.env.SOLANA_RPC : '') ||
    'https://api.mainnet-beta.solana.com'
  )
}

async function rpc(env, method, params, timeoutMs = EXTRA_TIMEOUT_MS, url = rpcUrl(env)) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!r.ok) throw new Error(`rpc ${r.status}`)
  const j = await r.json()
  if (j.error) throw new Error(`rpc error ${j.error.code}`)
  return j.result
}

// Metaplex Metadata account (borsh): key u8, updateAuthority 32, mint 32, name/symbol/uri strings,
// sellerFee u16, creators Option<Vec<34-byte Creator>>, primarySaleHappened bool, isMutable bool.
function parseMetaplexMutable(b64) {
  const d = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const dv = new DataView(d.buffer)
  let o = 65
  for (let i = 0; i < 3; i++) o += 4 + dv.getUint32(o, true)
  o += 2
  if (d[o++] === 1) o += 4 + dv.getUint32(o, true) * 34
  o += 1 // primarySaleHappened
  if (o >= d.length) return null
  return d[o] === 1
}

// Mint / freeze authority as the chain has it: 'yes' | 'no'. The System Program address (1111…) cannot sign
// anything, so an authority set to it is revoked in practice (seen live: PONKE, MYRO — CoinGecko said "yes").
const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com'
export function authorityState(a) {
  if (a === null || a === SYSTEM_PROGRAM) return 'no'
  return typeof a === 'string' && a ? 'yes' : null
}

// getMultipleAccounts with one retry: Helius sometimes answers 429 or stalls when several reports run at once,
// and then every on-chain check silently vanished (QA 14: 10 of 68 tokens). The retry goes to the public RPC.
async function rpcAccounts(env, keys) {
  const params = [keys, { encoding: 'jsonParsed' }]
  try {
    return await rpc(env, 'getMultipleAccounts', params, 1300)
  } catch {
    await sleep(150)
    return rpc(env, 'getMultipleAccounts', params, 1200, PUBLIC_RPC)
  }
}

// One RPC call: the mint (jsonParsed) + its Metaplex metadata PDA (comes back as base64).
export async function onchainExtras(mint, env = {}) {
  const out = {
    token2022Extensions: null,
    transferFeeBps: null,
    defaultAccountState: null,
    metadataMutable: null,
    transferHookProgramId: undefined, // string | null (hook extension present, no program set) | undefined (no extension)
    mintAuthority: null, // 'yes' | 'no' from the chain
    freezeAuthority: null,
    mintAuthorityAddress: null,
    freezeAuthorityAddress: null,
  }
  const pda = await findPda(
    [new TextEncoder().encode('metadata'), b58decode(METADATA_PROGRAM), b58decode(mint)],
    METADATA_PROGRAM,
  )
  const res = await rpcAccounts(env, [mint, pda])
  const [mintAcc, metaAcc] = res?.value ?? []
  const info = mintAcc?.data?.parsed?.info
  if (info && (mintAcc.owner === TOKEN_PROGRAM || mintAcc.owner === TOKEN_2022_PROGRAM)) {
    out.mintAuthority = authorityState(info.mintAuthority ?? null)
    out.freezeAuthority = authorityState(info.freezeAuthority ?? null)
    if (out.mintAuthority === 'yes') out.mintAuthorityAddress = info.mintAuthority
    if (out.freezeAuthority === 'yes') out.freezeAuthorityAddress = info.freezeAuthority
    // Off-curve authority = a program (PDA) holds it, e.g. Helium's emission program for HNT; no person can sign.
    out.mintAuthorityIsProgram = out.mintAuthorityAddress ? !isWalletAddress(out.mintAuthorityAddress) : null
    out.freezeAuthorityIsProgram = out.freezeAuthorityAddress ? !isWalletAddress(out.freezeAuthorityAddress) : null
  }
  let t22Meta // undefined = no tokenMetadata extension
  if (mintAcc?.owner === TOKEN_PROGRAM) out.token2022Extensions = []
  else if (mintAcc?.owner === TOKEN_2022_PROGRAM) {
    const exts = Array.isArray(mintAcc.data?.parsed?.info?.extensions) ? mintAcc.data.parsed.info.extensions : []
    out.token2022Extensions = exts.map((e) => String(e.extension))
    for (const e of exts) {
      if (e.extension === 'transferFeeConfig')
        out.transferFeeBps = num(e.state?.newerTransferFee?.transferFeeBasisPoints)
      if (e.extension === 'defaultAccountState') out.defaultAccountState = e.state?.accountState ?? null
      if (e.extension === 'tokenMetadata') t22Meta = e.state ?? null
      // PYUSD: transferHook { authority, programId: null } — a hook can be switched on, none runs today.
      if (e.extension === 'transferHook')
        out.transferHookProgramId = typeof e.state?.programId === 'string' ? e.state.programId : null
    }
  }
  if (t22Meta !== undefined) out.metadataMutable = t22Meta ? t22Meta.updateAuthority != null : null
  else if (metaAcc?.owner === METADATA_PROGRAM && Array.isArray(metaAcc.data) && metaAcc.data[1] === 'base64') {
    try {
      out.metadataMutable = parseMetaplexMutable(metaAcc.data[0])
    } catch {
      out.metadataMutable = null
    }
  }
  return out
}

// Jupiter status of one mint: { verified, lst }. Per-mint search: the fallback while the bulk lists below load.
export async function jupSearch(mint) {
  const r = await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${mint}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(EXTRA_TIMEOUT_MS),
  })
  if (!r.ok) throw new Error(`jupiter ${r.status}`)
  const list = await r.json()
  if (!Array.isArray(list)) throw new Error('jupiter shape')
  const t = list.find((x) => x?.id === mint)
  if (!t) return { verified: false, lst: false } // Jupiter does not list it at all
  const tags = Array.isArray(t.tags) ? t.tags : []
  return {
    verified: t.isVerified === true || tags.includes('verified') || tags.includes('strict'),
    lst: tags.includes('lst'),
  }
}

// Bulk lists (QA 14: per-mint search got HTTP 429 after ~5 calls, so cold instances returned jupVerified=null and
// RAY / mSOL / MEW / PNUT flipped between "Looks OK" and "High risk"). One call per tag per instance every 12 h:
// /tokens/v2/tag?query=verified (~3.8K tokens, 5 MB) and ?query=lst. A failed refresh keeps the old lists.
const JUP_LIST_TTL_MS = 12 * 3600 * 1000
let jupLists = null // { at, verified: Set, lst: Set }
let jupListsInflight = null
async function fetchJupTag(tag) {
  const r = await fetch(`https://lite-api.jup.ag/tokens/v2/tag?query=${tag}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  })
  if (!r.ok) throw new Error(`jupiter tag ${r.status}`)
  const list = await r.json()
  if (!Array.isArray(list)) throw new Error('jupiter tag shape')
  return list.filter((t) => typeof t?.id === 'string')
}
// Verified tokens with a $1M+ market cap by ticker: the reference for copies of tokens outside CoinGecko's top 500
// (QA 14: a fake PUNCH next to the real, Jupiter-verified Punch).
const JUP_REF_MIN_MCAP = 1_000_000
export function jupBulk() {
  if (jupLists && Date.now() - jupLists.at < JUP_LIST_TTL_MS) return Promise.resolve(jupLists)
  if (!jupListsInflight) {
    jupListsInflight = Promise.all([fetchJupTag('verified'), fetchJupTag('lst')])
      .then(([vList, lList]) => {
        if (vList.length < 500) throw new Error('jupiter verified list too short')
        const bySymbol = new Map()
        for (const t of vList) {
          if (!(t.mcap >= JUP_REF_MIN_MCAP)) continue
          const sym = normSymbol(t.symbol)
          if (!sym) continue
          if (!bySymbol.has(sym)) bySymbol.set(sym, [])
          bySymbol
            .get(sym)
            .push({ id: t.id, name: String(t.name ?? t.symbol), symbol: String(t.symbol).toUpperCase(), mcap: t.mcap })
        }
        jupLists = {
          at: Date.now(),
          verified: new Set(vList.map((t) => t.id)),
          lst: new Set(lList.map((t) => t.id)),
          bySymbol,
        }
        return jupLists
      })
      .catch((e) => {
        if (jupLists) return jupLists
        throw e
      })
      .finally(() => {
        jupListsInflight = null
      })
  }
  return jupListsInflight
}
// For impostorOf(): Jupiter-verified tokens by ticker + "is this mint verified", or null while the lists load.
function jupRefs() {
  if (!jupLists) return null
  const l = jupLists
  return { bySymbol: (sym) => l.bySymbol.get(sym) ?? [], verified: (mint) => l.verified.has(mint) || l.lst.has(mint) }
}
function fromLists(l, mint) {
  return { verified: l.verified.has(mint) || l.lst.has(mint), lst: l.lst.has(mint) }
}
// { verified, lst } | null. Lists if loaded (no call at all); otherwise whichever answers first: the lists or the
// per-mint search (cached 24 h, last good value on error).
export async function jupStatus(mint, budgetMs = EXTRA_TIMEOUT_MS) {
  if (jupLists) {
    jupBulk().catch(() => {}) // refresh in the background when stale
    return fromLists(jupLists, mint)
  }
  const bulk = jupBulk().then((l) => fromLists(l, mint))
  const search = cachedExtra('jup2:', mint, () => jupSearch(mint), JUP_TTL_MS, true)
  const first = await new Promise((res) => {
    let left = 2
    const miss = () => {
      if (--left === 0) res(null)
    }
    bulk.then(res, miss)
    search.then(res, miss)
    setTimeout(() => res(null), budgetMs)
  })
  return first
}

// RPC (Helius free tier: 10 req/s, 1M credits/month) and Jupiter answers barely change: cache successes per mint
// (RPC 10 min, Jupiter 24 h). staleOnError: if the provider fails, return the last known value of any age.
// Jupiter failing on Vercel made USDC/PYUSD lose "established" (jupVerified null) and drop to High risk.
const EXTRAS_TTL_MS = 10 * 60 * 1000
const JUP_TTL_MS = 24 * 60 * 60 * 1000
const extrasCache = new Map() // 'oc:'|'jup:' + mint -> { at, value }
async function cachedExtra(kind, mint, fn, ttlMs = EXTRAS_TTL_MS, staleOnError = false) {
  const ck = kind + mint
  const hit = extrasCache.get(ck)
  if (hit && Date.now() - hit.at < ttlMs) return hit.value
  let value
  try {
    value = await fn() // a failure is not cached
  } catch (e) {
    if (staleOnError && hit) return hit.value
    throw e
  }
  extrasCache.delete(ck) // re-insert: keeps recently refreshed entries at the end of the eviction order
  extrasCache.set(ck, { at: Date.now(), value })
  if (extrasCache.size > 2000) extrasCache.delete(extrasCache.keys().next().value)
  return value
}

// On-chain extras: last good value on error too (a mint's program, extensions and authorities rarely change).
function extrasFor(mint, env) {
  return Promise.all([
    cachedExtra('oc:', mint, () => onchainExtras(mint, env), EXTRAS_TTL_MS, true).catch(() => null),
    jupStatus(mint).catch(() => null),
  ])
}

// ---------- Linked holders: top wallets whose first SOL came from the same wallet ----------
// Helius Wallet API "funded-by" is paid-only (403 on the free plan), so we use Helius RPC getTransactionsForAddress
// (oldest first, 10 full transactions = 10 credits) and take the first SOL transfer into the wallet.
const LINKED_TTL_MS = 30 * 60 * 1000 // complete results per mint
// Everything optional must be done this long after the request started, so /api/token answers in <= 3 s.
// What is not done by then goes out as a partial result (checked N of M) and is finished by the next request
// thanks to the per-wallet caches below.
const REPORT_DEADLINE_MS = 2400 // 2700 gave 3.0 s at the client (network on top)
const FUNDER_TTL_MS = 7 * 24 * 3600 * 1000 // a wallet's first funder never changes
const EXCHANGE_TTL_MS = 6 * 3600 * 1000
const PARTIAL_CACHE_SECONDS = 10 // a report with partial linked data is cached briefly so the next request completes it
const LINKED_PARALLEL = 5
const RPC_GAP_MS = 150 // Helius free: 10 requests/s; getTransactionsForAddress held 5/s for 100 calls in a row
const LINKED_FIRST_TXS = 10
const SYSTEM_PROGRAM = '11111111111111111111111111111111'
// Same as isPersonHolder() in src/features/scout/risk.ts: labels of pools, exchanges, burn/lock contracts.
const NOT_A_WALLET =
  /\bLP\b|pool|raydium|orca|meteora|pump|binance|exchange|burn|lock|bybit|okx|coinbase|kraken|gate\.io|kucoin|jupiter|vault/i
// Known exchange hot wallets: being funded by one is not a link between holders.
const EXCHANGE_WALLETS = new Set([
  '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9', // Binance
  '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', // Binance
  '2ojv9BAiHUrvsm9gxDe7fJSzbNZSJcxZvf8dqmWGHG8S', // Binance
  '3yFwqXBfZY4jBVUafQ1YEXw189y2dN3V5KQq9uzBDy1E', // Binance
  'H8sMJSCQxfKiFTCfDR3DUMLPwcRbM61LGFJ8N4dK3WjS', // Coinbase
  'GJRs4FwHtemZ5ZE9x3FNvJ8TMwitKTh21yxdRPqn7npE', // Coinbase
  '2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm', // Coinbase
  '5VCwKtCXgCJ6kit5FybXjvriW3xELsFDhYrPSqtJNmcD', // OKX
  'AC5RDfQFmDS1deWZos921JfqscXdByf8BKHs5ACWjtW2', // Bybit
  'FWznbcNXWQuHTawe9RxvQ2LdCENssh12dsznf4RiouN5', // Kraken
  'BmFdpraQhkiDQE6SnfG5omcA1VwzqfXrwtNYBwWTymy6', // KuCoin
  'u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w', // Gate.io
  'ASTyfSima4LLAdDgoFGkgqoKowG1LZFDr9fAQrg7iaJZ', // MEXC
  'A77HErqtfN1hLLpvZ9pCtu66FEtM8BveoaKbbMoZ4RiR', // Bitget
])
// A known exchange hot wallet among top holders is labelled "exchange": risk.ts, the radar and the linked check then
// skip it like a pool (QA 14: Binance 9WzD…AWWM held 20% of PNUT as "Wallet 3" and showed up as a whale).
export function holderLabel(address, label) {
  return EXCHANGE_WALLETS.has(address) ? 'exchange' : (label ?? null)
}
const linkedCache = new Map() // mint -> { at, value } (complete results only)
const funderCache = new Map() // wallet -> { at, funder: string | null }
const exchangeCache = new Map() // funder -> { at, value: boolean }
let rpcNextAt = 0

function cacheSet(map, k, v, max = 5000) {
  map.delete(k)
  map.set(k, v)
  if (map.size > max) map.delete(map.keys().next().value)
}
const sleep = (ms) => new Promise((res) => setTimeout(res, ms))
// Resolves to fallback at the deadline; the promise itself keeps running (and fills its cache).
function byDeadline(promise, deadline, fallback) {
  const left = deadline - Date.now()
  if (left <= 0) return Promise.resolve(fallback)
  let timer
  return Promise.race([
    promise,
    new Promise((res) => {
      timer = setTimeout(() => res(fallback), left)
    }),
  ]).finally(() => clearTimeout(timer))
}

// Paced Helius call; a 429 is retried twice (getTransactionsForAddress hits 429 in bursts after ~70 calls at 9/s).
// A call whose turn would come after the deadline is not made at all, so the queue never piles up behind a report.
async function rpcPaced(env, method, params, deadline = Infinity) {
  for (let attempt = 0; ; attempt++) {
    const now = Date.now()
    const at = Math.max(now, rpcNextAt)
    if (at > deadline) throw new Error('deadline')
    rpcNextAt = at + RPC_GAP_MS
    if (at > now) await sleep(at - now)
    try {
      return await rpc(env, method, params)
    } catch (e) {
      if (attempt >= 2 || e?.message !== 'rpc 429') throw e
      await new Promise((res) => setTimeout(res, 300 * (attempt + 1)))
    }
  }
}

// Who sent this wallet its first SOL: null if none of its first transactions is a SOL transfer into it.
async function firstFunder(wallet, env, deadline = Infinity) {
  const res = await rpcPaced(
    env,
    'getTransactionsForAddress',
    [
      wallet,
      {
        sortOrder: 'asc',
        limit: LINKED_FIRST_TXS,
        transactionDetails: 'full',
        encoding: 'jsonParsed',
        maxSupportedTransactionVersion: 1, // v1 transactions exist on mainnet; 0 makes the whole call fail
        filters: { status: 'succeeded' },
      },
    ],
    deadline,
  )
  const txs = Array.isArray(res?.data) ? res.data : null
  if (!txs) throw new Error('getTransactionsForAddress shape')
  for (const tx of txs) {
    const ins = [
      ...(tx?.transaction?.message?.instructions ?? []),
      ...(tx?.meta?.innerInstructions ?? []).flatMap((x) => x?.instructions ?? []),
    ]
    for (const i of ins) {
      const type = String(i?.parsed?.type ?? '')
      const info = i?.parsed?.info ?? {}
      // SOL sent through a temporary wrapped-SOL account: the sender closes it with the wallet as destination
      // (seen live: 8 top holders of one new token funded this way in one transaction).
      // The temp account's owner is a throwaway key, so the funder is whoever put the SOL into that account.
      if ((i?.program === 'spl-token' || i?.program === 'spl-token-2022') && type === 'closeAccount') {
        if (info.destination !== wallet || info.owner === wallet) continue
        const filler = ins.find(
          (x) =>
            x?.program === 'system' &&
            ['transfer', 'createAccount'].includes(x.parsed?.type) &&
            (x.parsed?.info?.destination === info.account || x.parsed?.info?.newAccount === info.account),
        )?.parsed?.info?.source
        if (isWalletAddress(filler) && filler !== wallet) return filler
        continue
      }
      if (i?.program !== 'system') continue
      const isCreate = type === 'createAccount' || type === 'createAccountWithSeed'
      if (!isCreate && type !== 'transfer' && type !== 'transferWithSeed') continue
      const to = isCreate ? info.newAccount : info.destination
      if (to !== wallet || typeof info.source !== 'string' || info.source === wallet) continue
      // Created as a program-owned account (LP / vault / escrow): not a person's wallet, no funder.
      if (isCreate && info.owner !== SYSTEM_PROGRAM) return null
      if (!isWalletAddress(info.source)) continue // a program PDA paying out (fee vault, etc.) is not a funder
      return info.source
    }
  }
  return null
}

function isWalletAddress(addr) {
  if (typeof addr !== 'string') return false
  try {
    const b = b58decode(addr)
    return b.length === 32 && isOnCurve(b)
  } catch {
    return false
  }
}

// Exchange-like funder: a hot wallet funds strangers all day. Either 1000 transactions within 6 hours or a balance of
// 50,000+ SOL. Seen live: iGdFcQ… (88K SOL, 1000 tx in 3 h) funded top holders of several unrelated new tokens.
const BUSY_WINDOW_S = 6 * 3600
const EXCHANGE_MIN_SOL = 50_000 // 5,000 also caught PONKE treasury-like wallets (12K and 17K SOL) that fund top holders
async function isExchangeLike(addr, env, deadline = Infinity) {
  const [sigs, bal] = await Promise.all([
    rpcPaced(env, 'getSignaturesForAddress', [addr, { limit: 1000 }], deadline),
    rpcPaced(env, 'getBalance', [addr], deadline).catch(() => null),
  ])
  if (typeof bal?.value === 'number' && bal.value >= EXCHANGE_MIN_SOL * 1e9) return true
  if (!Array.isArray(sigs) || sigs.length < 1000) return false
  const newest = sigs[0]?.blockTime
  const oldest = sigs[sigs.length - 1]?.blockTime
  return typeof newest === 'number' && typeof oldest === 'number' && newest - oldest < BUSY_WINDOW_S
}

function isPersonWallet(h) {
  if (h.label && NOT_A_WALLET.test(h.label)) return false
  try {
    const b = b58decode(h.address)
    return b.length === 32 && isOnCurve(b) // a PDA (pool, vault, bonding curve) is off the curve
  } catch {
    return false
  }
}

const funderInflight = new Map() // wallet -> Promise (a lookup still running from an earlier, timed-out report)
function cachedFunder(wallet, env, deadline) {
  const hit = funderCache.get(wallet)
  if (hit && Date.now() - hit.at < FUNDER_TTL_MS) return Promise.resolve(hit.funder)
  if (funderInflight.has(wallet)) return funderInflight.get(wallet)
  const p = firstFunder(wallet, env, deadline) // a failure throws and is not cached
    .then((funder) => {
      cacheSet(funderCache, wallet, { at: Date.now(), funder })
      return funder
    })
    .finally(() => funderInflight.delete(wallet))
  funderInflight.set(wallet, p)
  return p
}

async function cachedExchange(addr, env, deadline) {
  if (EXCHANGE_WALLETS.has(addr)) return true
  const hit = exchangeCache.get(addr)
  if (hit && Date.now() - hit.at < EXCHANGE_TTL_MS) return hit.value
  const value = await isExchangeLike(addr, env, deadline)
  cacheSet(exchangeCache, addr, { at: Date.now(), value })
  return value
}

// { groups: [{ funder, wallets, pct }], checked, people, partial, excluded } | null.
// A group = 2+ top-10 person wallets with one funder. Always resolves by the deadline: whatever is not known by then
// makes the result partial (checked < people, or a group whose funder was not yet checked for being an exchange —
// such a group is held back, not shown).
export async function linkedHolders(topHolders, env = {}, deadline = Infinity) {
  const people = (topHolders ?? []).slice(0, 10).filter(isPersonWallet)
  if (people.length < 2) return null
  const funders = new Array(people.length) // string | null (no SOL transfer found) | undefined (unknown)
  let next = 0
  const worker = async () => {
    while (next < people.length && Date.now() < deadline - 150) {
      const i = next++
      funders[i] = await byDeadline(
        cachedFunder(people[i].address, env, deadline).catch(() => undefined),
        deadline,
        undefined,
      )
    }
  }
  await Promise.all(Array.from({ length: Math.min(LINKED_PARALLEL, people.length) }, worker))
  const known = funders.filter((f) => f !== undefined).length
  const checked = funders.filter((f) => typeof f === 'string').length
  let partial = known < people.length
  const byAddr = new Map(people.map((h) => [h.address, h]))
  const byFunder = new Map() // funder -> Set of holder addresses
  funders.forEach((f, i) => {
    if (typeof f !== 'string') return
    if (!byFunder.has(f)) byFunder.set(f, new Set())
    byFunder.get(f).add(people[i].address)
  })
  const groups = []
  for (const [funder, set] of byFunder) {
    if (byAddr.has(funder)) set.add(funder) // a top holder funded other top holders: it is in the group too
    if (set.size < 2) continue
    const wallets = [...set].sort((a, b) => (byAddr.get(b)?.pct ?? 0) - (byAddr.get(a)?.pct ?? 0))
    const pct = Math.round(wallets.reduce((s, a) => s + (byAddr.get(a)?.pct ?? 0), 0) * 100) / 100
    groups.push({ funder, wallets, pct })
  }
  const exchange = await Promise.all(
    groups.map((g) =>
      byDeadline(
        cachedExchange(g.funder, env, deadline).catch(() => undefined),
        deadline,
        undefined,
      ),
    ),
  )
  if (exchange.some((x) => x === undefined)) partial = true
  const excluded = groups.filter((_, i) => exchange[i] === true).map((g) => ({ ...g, reason: 'exchange' }))
  const linked = groups.filter((_, i) => exchange[i] === false).sort((a, b) => b.pct - a.pct)
  if (!checked && !partial) return null // nobody's first SOL transfer found
  return { groups: linked, checked, people: people.length, partial, excluded }
}

// Complete results are cached 30 min per mint; partial ones are not (the per-wallet caches make the next run fast).
async function linkedFor(mint, topHolders, env, deadline) {
  const hit = linkedCache.get(mint)
  if (hit && Date.now() - hit.at < LINKED_TTL_MS) return hit.value
  const value = await linkedHolders(topHolders, env, deadline).catch(() => null)
  if (value && !value.partial) cacheSet(linkedCache, mint, { at: Date.now(), value }, 500)
  return value
}

// A pool address pasted from DEX Screener / GeckoTerminal: take its base token (or quote if base is SOL/USDC/USDT).
async function mintFromPool(address, key) {
  const p = await cg(`/networks/${NET}/pools/${address}`, key)
  const rel = p?.data?.relationships
  if (!rel) return null
  const strip = (id) => (typeof id === 'string' && id.startsWith(`${NET}_`) ? id.slice(NET.length + 1) : null)
  const base = strip(rel.base_token?.data?.id)
  const quote = strip(rel.quote_token?.data?.id)
  if (base && QUOTE_MINTS.has(base) && quote && !QUOTE_MINTS.has(quote)) return quote
  return base || quote
}

// Fallback top holders from Solana RPC (CoinGecko has none for tokens younger than ~30-40 min):
// getTokenLargestAccounts + getTokenSupply -> getMultipleAccounts(jsonParsed) -> owner wallet, summed per owner.
// Same shape as CoinGecko's list. Owners off the ed25519 curve are PDAs (pools, bonding curves, vaults): labelled so that
// isPersonHolder() in risk.ts and the linked check skip them.
const BURN_WALLETS = new Set(['1nc1nerator11111111111111111111111111111111'])
function rpcHolderLabel(addr) {
  if (BURN_WALLETS.has(addr)) return 'burn address'
  try {
    const b = b58decode(addr)
    if (b.length === 32 && !isOnCurve(b)) return 'pool / program account'
  } catch {}
  return null
}
// These 3 calls skip the pacing queue: they must not wait behind funder lookups of other reports.
async function rpcTopHoldersRaw(mint, env) {
  const [largest, supply] = await Promise.all([
    rpc(env, 'getTokenLargestAccounts', [mint]),
    rpc(env, 'getTokenSupply', [mint]),
  ])
  const total = Number(supply?.value?.amount)
  const accs = (Array.isArray(largest?.value) ? largest.value : []).filter((a) => Number(a?.amount) > 0)
  if (!accs.length || !(total > 0)) return []
  const infos = await rpc(env, 'getMultipleAccounts', [accs.map((a) => a.address), { encoding: 'jsonParsed' }])
  const byOwner = new Map()
  accs.forEach((a, i) => {
    const owner = infos?.value?.[i]?.data?.parsed?.info?.owner
    if (typeof owner === 'string') byOwner.set(owner, (byOwner.get(owner) ?? 0) + Number(a.amount))
  })
  return [...byOwner]
    .map(([address, amount]) => ({ address, pct: (amount / total) * 100 }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 10)
    .map((h, i) => ({
      rank: i + 1,
      address: h.address,
      label: holderLabel(h.address, rpcHolderLabel(h.address)),
      pct: Math.round(h.pct * 1e4) / 1e4,
    }))
}
function rpcTopHolders(mint, env, deadline) {
  // One retry: right after launch the first RPC answer for a new mint sometimes fails (seen live: 0 holders, then 3).
  const work = rpcTopHoldersRaw(mint, env)
    .catch(() => sleep(300).then(() => rpcTopHoldersRaw(mint, env)))
    .catch(() => [])
  return byDeadline(work, deadline, [])
}

// Full /api/token report: CoinGecko report + on-chain extras (run in parallel); falls back to "this is a pool address".
// Linked holders start as soon as CoinGecko returns the top holders (or, if it has none, the RPC fallback list),
// in parallel with the rest of the report. The whole block (RPC holders + funders) shares one budget.
function linkedHook(mint, env, deadline) {
  let start
  const holders = new Promise((res) => {
    start = res
  }).then(async (list) => {
    if (list.length) return { list, source: 'coingecko' }
    const rpcList = await rpcTopHolders(mint, env, deadline)
    return { list: rpcList, source: rpcList.length ? 'rpc' : null }
  })
  const value = holders.then((h) => (h.list.length ? linkedFor(mint, h.list, env, deadline) : null))
  return { value, holders, hooks: { onTopHolders: start } }
}

// Share of the top-10 list held by person wallets: pools, bonding curves, program accounts, LP, burn and exchange
// labels excluded. For pump tokens the pool/curve holds 50-99%, which says nothing about a holder dumping on you.
function top10ExPools(list) {
  if (!list?.length) return null
  return (
    Math.round(
      list
        .slice(0, 10)
        .filter(isPersonWallet)
        .reduce((s, h) => s + (h.pct ?? 0), 0) * 100,
    ) / 100
  )
}

const partialReports = new WeakSet() // bodies whose linked-holders data is partial: cached briefly

export async function buildFullReport(address, key, env = {}) {
  const deadline = Date.now() + REPORT_DEADLINE_MS
  topCoins(key).catch(() => {}) // top-500 CoinGecko list (impostor check, market caps): warm it now
  let extras = extrasFor(address, env)
  let linked = linkedHook(address, env, deadline)
  let sell = sellHook(address, deadline)
  let body = await buildReport(address, key, { ...linked.hooks, onToken: sell.onToken })
  let resolvedPool = null
  if (!body) {
    const mint = await mintFromPool(address, key).catch(() => null)
    if (!mint || mint === address) return null
    resolvedPool = address
    extras = extrasFor(mint, env)
    linked = linkedHook(mint, env, deadline)
    sell = sellHook(mint, deadline)
    body = await buildReport(mint, key, { ...linked.hooks, onToken: sell.onToken })
    if (!body) return null
  }
  const mint = body.token.address
  const impostorP = impostorOf(
    { mint, symbol: body.token.symbol, coingeckoId: body.token.coingeckoId },
    key,
    Math.max(0, Math.min(1000, deadline - Date.now())),
    jupRefs(),
  ).catch(() => null)
  const [[oc, jup], lh, hs, sellCheck, impostor] = await Promise.all([
    extras,
    linked.value.catch(() => null),
    linked.holders.catch(() => null),
    sell.value.catch(() => null),
    impostorP,
  ])
  // CoinGecko market cap of the coin from the top-500 list (GeckoTerminal's on-chain market_cap_usd can be partial).
  const cgCap = body.token.coingeckoId ? (topCoinsNow()?.byId.get(body.token.coingeckoId)?.marketCap ?? null) : null
  // CoinGecko has no holders yet (fresh token): use the RPC list, same shape. topHoldersSource says where they came from.
  if (!body.token.topHolders?.length && hs?.source === 'rpc') body.token.topHolders = hs.list
  body.token.topHoldersSource = body.token.topHolders?.length ? (hs?.source ?? 'coingecko') : null
  body.token.top10ExPoolsPct = top10ExPools(body.token.topHolders)
  const people = (body.token.topHolders ?? []).slice(0, 10).filter(isPersonWallet).length
  if (lh?.partial || (!lh && people >= 2 && hs?.source)) partialReports.add(body)
  // Mint / freeze authority: the chain wins over CoinGecko (CoinGecko said "yes" for PONKE/MYRO whose authority is
  // 1111…, and null for cbBTC/PYUSD/bSOL that do have one). authoritySource says where the values came from.
  const chainAuth = oc?.mintAuthority != null && oc?.freezeAuthority != null
  Object.assign(body.token, {
    mintAuthority: chainAuth ? oc.mintAuthority : body.token.mintAuthority,
    freezeAuthority: chainAuth ? oc.freezeAuthority : body.token.freezeAuthority,
    mintAuthorityAddress: chainAuth ? oc.mintAuthorityAddress : null,
    freezeAuthorityAddress: chainAuth ? oc.freezeAuthorityAddress : null,
    authoritySource: chainAuth
      ? 'chain'
      : body.token.mintAuthority != null || body.token.freezeAuthority != null
        ? 'coingecko'
        : null,
    token2022Extensions: oc?.token2022Extensions ?? null,
    transferFeeBps: oc?.transferFeeBps ?? null,
    defaultAccountState: oc?.defaultAccountState ?? null,
    transferHookProgramId: oc ? oc.transferHookProgramId : undefined,
    metadataMutable: oc?.metadataMutable ?? null,
    mintAuthorityIsProgram: chainAuth ? (oc.mintAuthorityIsProgram ?? null) : null,
    freezeAuthorityIsProgram: chainAuth ? (oc.freezeAuthorityIsProgram ?? null) : null,
    jupVerified: jup ? jup.verified : null,
    jupLst: jup ? jup.lst : null,
    cgMarketCapUsd: cgCap,
    linkedHolders: lh ?? null,
    sellCheck: sellCheck ?? null,
    impostorOf: impostor ?? null,
  })
  if (resolvedPool) {
    body.resolvedFrom = 'pool'
    body.resolvedPool = resolvedPool
  }
  return body
}

// ---------- Pool selection: by real 24h volume, without wash/spam pools with fake liquidity ----------
// CoinGecko's default pool order (volume+liquidity) puts spam pools first for big tokens: e.g. "MONERO / USDC"
// with $5.9B "liquidity" for USDC. We take 2 pages sorted by h24_volume_usd_desc and drop a pool if:
//  A) volume24 < $10K and liquidity > 50 x (volume24 + $1000);
//  B) liquidity > $1M and liquidity > 100 x volume24 (nobody parks billions in a pool that trades millions);
//  C) the pool is < 30 days old, the partner token is not SOL/USDC/USDT, its FDV/market cap is known and
//     liquidity >= 0.8 x that cap (spam tokens are priced by their own pool, so cap ~= pool "liquidity").
const POOL_SORT = 'h24_volume_usd_desc'
const OPTIONAL_TIMEOUT_MS = 1800
const DAY_MS = 86_400_000

function poolPartner(p, address) {
  const strip = (id) => (typeof id === 'string' && id.startsWith(`${NET}_`) ? id.slice(NET.length + 1) : null)
  const base = strip(p.relationships?.base_token?.data?.id)
  const quote = strip(p.relationships?.quote_token?.data?.id)
  return base === address ? quote : base
}

// listed: the token is a CoinGecko-listed coin (only then can a deep old pool skip the volume rules — fake USDC
// tokens have old SOL/USDC pools with "$200M" reserve priced by the fake token itself).
export function isSuspiciousPool(p, address, partnerCaps = {}, now = Date.now(), listed = false) {
  const a = p.attributes ?? {}
  const liq = num(a.reserve_in_usd) ?? 0
  const vol = num(a.volume_usd?.h24) ?? 0
  // Deep, old pool against SOL/USDC/USDT is the token's real main pool even if it barely trades today
  // (QA 14: SLERF/SOL on Raydium, $9.9M reserve, $27 volume, was dropped and SLERF read "$3.9K liquidity").
  // The spam pools these rules target are young or paired with a spam token, so they still fail A/B/C.
  const created0 = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN
  const partner0 = poolPartner(p, address)
  if (
    listed &&
    liq >= 1_000_000 &&
    Number.isFinite(created0) &&
    now - created0 >= 90 * DAY_MS &&
    partner0 &&
    QUOTE_MINTS.has(partner0)
  )
    return null
  // Rule A skips a quiet but real pool against SOL/USDC/USDT that is 30+ days old and under $1M (B still applies):
  // MYRO's main pool $MYRO/USDC ($126K, $262 volume) was dropped and MYRO read "$2.4K liquidity", lock 0% from a dust pool.
  const quietReal =
    liq < 1_000_000 &&
    Number.isFinite(created0) &&
    now - created0 >= 30 * DAY_MS &&
    partner0 &&
    QUOTE_MINTS.has(partner0)
  if (!quietReal && vol < 10_000 && liq > 50 * (vol + 1000)) return 'A'
  if (liq > 1_000_000 && liq > 100 * vol) return 'B'
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN
  const partner = poolPartner(p, address)
  const cap = partnerCaps[partner]
  if (
    Number.isFinite(created) &&
    now - created < 30 * DAY_MS &&
    partner &&
    !QUOTE_MINTS.has(partner) &&
    cap &&
    liq >= 0.8 * cap
  )
    return 'C'
  return null
}

// FDV / market cap of partner tokens of young pools (one tokens/multi call, best effort).
async function partnerCaps(pools, address, key) {
  const now = Date.now()
  const ids = [
    ...new Set(
      pools
        .filter((p) => {
          const c = Date.parse(p.attributes?.pool_created_at ?? '')
          return Number.isFinite(c) && now - c < 30 * DAY_MS
        })
        .map((p) => poolPartner(p, address))
        .filter((m) => m && !QUOTE_MINTS.has(m)),
    ),
  ].slice(0, 30)
  if (!ids.length) return {}
  const res = await cg(`/networks/${NET}/tokens/multi/${ids.join(',')}`, key, 1000)
  const caps = {}
  for (const t of res?.data ?? []) {
    const ta = t.attributes ?? {}
    const cap = Math.max(num(ta.fdv_usd) ?? 0, num(ta.market_cap_usd) ?? 0)
    if (ta.address && cap > 0) caps[ta.address] = cap
  }
  return caps
}

// hooks.onTopHolders(list): called as soon as the top holders arrive (the linked-holders check starts early).
export async function buildReport(address, key, hooks = {}) {
  const holdersP = cg(`/networks/${NET}/tokens/${address}/top_holders`, key, OPTIONAL_TIMEOUT_MS)
    .catch(() => null)
    .then((holders) =>
      (Array.isArray(holders?.data?.attributes?.holders) ? holders.data.attributes.holders : [])
        .slice(0, 10)
        .map((h, i) => ({
          rank: num(h.rank) ?? i + 1,
          address: String(h.address ?? ''),
          label: holderLabel(String(h.address ?? ''), h.label ?? rpcHolderLabel(String(h.address ?? ''))),
          pct: num(h.percentage),
        }))
        .filter((h) => h.address && h.pct !== null),
    )
  if (hooks.onTopHolders) holdersP.then(hooks.onTopHolders)
  const poolsP = Promise.all([
    cg(`/networks/${NET}/tokens/${address}/pools?page=1&sort=${POOL_SORT}`, key),
    cg(`/networks/${NET}/tokens/${address}/pools?page=2&sort=${POOL_SORT}`, key).catch(() => null),
  ]).then(async ([p1, p2]) => {
    const all = [...(p1?.data ?? []), ...(p2?.data ?? [])]
    const caps = await partnerCaps(all, address, key).catch(() => ({}))
    return { all, caps }
  })
  // Price + decimals go to hooks.onToken as soon as they arrive (the sell check starts there).
  const tokenP = cg(`/networks/${NET}/tokens/${address}`, key)
  if (hooks.onToken) {
    tokenP.then(
      (t) =>
        hooks.onToken({ priceUsd: num(t?.data?.attributes?.price_usd), decimals: num(t?.data?.attributes?.decimals) }),
      () => hooks.onToken(null),
    )
  }
  const [info, token, poolData] = await Promise.all([
    cg(`/networks/${NET}/tokens/${address}/info`, key),
    tokenP,
    poolsP,
  ])
  if (!info && !token) return null
  const listed = !!(info?.data?.attributes?.coingecko_coin_id ?? token?.data?.attributes?.coingecko_coin_id)
  const goodPools = poolData.all.filter((p) => !isSuspiciousPool(p, address, poolData.caps, Date.now(), listed))

  const ia = info?.data?.attributes ?? {}
  const ta = token?.data?.attributes ?? {}
  const createdTimes = goodPools
    .map((p) => Date.parse(p.attributes?.pool_created_at ?? ''))
    .filter((x) => Number.isFinite(x))
  const oldestPoolCreatedAt = createdTimes.length ? new Date(Math.min(...createdTimes)).toISOString() : null
  // Top 5 by volume, but the deepest pool is always in (a quiet main pool can rank low by volume).
  const top5 = goodPools.slice(0, 5)
  const deepest = goodPools.reduce(
    (b, p) => ((num(p.attributes?.reserve_in_usd) ?? 0) > (num(b?.attributes?.reserve_in_usd) ?? 0) ? p : b),
    null,
  )
  if (deepest && !top5.includes(deepest)) top5.splice(Math.min(top5.length, 4), 1, deepest)
  const poolList = top5.map((p) => {
    const a = p.attributes ?? {}
    const tx = a.transactions?.h24 ?? {}
    return {
      address: a.address,
      name: cleanText(a.name),
      dex: p.relationships?.dex?.data?.id ?? null,
      liquidityUsd: num(a.reserve_in_usd),
      createdAt: a.pool_created_at ?? null,
      buys24: num(tx.buys),
      sells24: num(tx.sells),
      volume24: num(a.volume_usd?.h24),
      priceChange24: num(a.price_change_percentage?.h24),
    }
  })

  // Deepest pool: recent trades (sell pressure) + pool detail (locked liquidity); top holders. All in parallel, all optional.
  let trades = null
  const byDepth = [...poolList].filter((p) => p.address).sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
  const top = byDepth[0]
  // Locked liquidity is only in the pool detail and is often null for some pools: check the 3 deepest, use the deepest that reports it.
  const [t, topHolders, ...details] = await Promise.all([
    top ? cg(`/networks/${NET}/pools/${top.address}/trades`, key, OPTIONAL_TIMEOUT_MS).catch(() => null) : null,
    holdersP,
    ...byDepth
      .slice(0, 3)
      .map((p) => cg(`/networks/${NET}/pools/${p.address}`, key, OPTIONAL_TIMEOUT_MS).catch(() => null)),
  ])
  // The lock figure must describe the pool that holds the liquidity: the deepest reporting pool, and only if it holds
  // at least 30% of the listed liquidity (a dust pool's "0% locked" said nothing about MYRO's main pool).
  const listedLiq = poolList.reduce((sum, p) => sum + (p.liquidityUsd ?? 0), 0)
  const lockIdx = details.findIndex(
    (d, i) =>
      num(d?.data?.attributes?.locked_liquidity_percentage) !== null &&
      (byDepth[i].liquidityUsd ?? 0) >= 0.3 * listedLiq,
  )
  const lockedLiquidityPct = lockIdx >= 0 ? num(details[lockIdx].data.attributes.locked_liquidity_percentage) : null
  const lockedLiquidityPool = lockIdx >= 0 ? byDepth[lockIdx].address : null
  {
    const list = t?.data ?? []
    if (list.length) {
      let buys = 0,
        sells = 0,
        buyUsd = 0,
        sellUsd = 0
      for (const x of list) {
        const a = x.attributes ?? {}
        const usd = num(a.volume_in_usd) ?? 0
        if (a.kind === 'buy') {
          buys++
          buyUsd += usd
        } else {
          sells++
          sellUsd += usd
        }
      }
      trades = { pool: top.name, count: list.length, buys, sells, buyUsd, sellUsd }
    }
  }

  const dist = ia.holders?.distribution_percentage ?? {}
  return {
    ...(() => {
      const degraded = !!key && stats.lastFallbackAt !== undefined && Date.now() - stats.lastFallbackAt < 5000
      return { source: key && !degraded ? 'coingecko-pro' : 'coingecko-public', degraded }
    })(),
    fetchedAt: new Date().toISOString(),
    token: {
      address,
      name: cleanText(ia.name ?? ta.name),
      symbol: cleanText(ia.symbol ?? ta.symbol, 16),
      image: ia.image?.small ?? ia.image_url ?? ta.image_url ?? null,
      coingeckoId: ia.coingecko_coin_id ?? ta.coingecko_coin_id ?? null,
      priceUsd: num(ta.price_usd),
      fdvUsd: num(ta.fdv_usd),
      marketCapUsd: num(ta.market_cap_usd),
      totalReserveUsd: num(ta.total_reserve_in_usd),
      gtScore: num(ia.gt_score),
      gtVerified: ia.gt_verified ?? null,
      mintAuthority: ia.mint_authority ?? null,
      freezeAuthority: ia.freeze_authority ?? null,
      isHoneypot: ia.is_honeypot ?? null,
      holdersCount: num(ia.holders?.count),
      top10Pct: num(dist.top_10),
      devHoldingPct: num(ia.developer_holding_percentage),
      websites: ia.websites ?? [],
      twitter: ia.twitter_handle ?? null,
      lockedLiquidityPct,
      lockedLiquidityPool,
      topHolders,
      oldestPoolCreatedAt,
    },
    pools: poolList,
    trades,
  }
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'cache-control': `public, max-age=${CACHE_SECONDS}`,
      ...extra,
    },
  })
}

// Errors are always JSON: { error, message, code }. `error` stays a human sentence (the app shows body.error),
// `code` is a short machine code, `message` repeats the sentence.
function fail(status, code, message, extra = {}, headers = {}) {
  const cc = status >= 500 || status === 429 ? 'no-store' : `public, max-age=${CACHE_SECONDS}`
  return json({ error: message, message, code, ...extra }, status, { 'cache-control': cc, ...headers })
}

const TOKEN_CACHE_HEADER = `public, max-age=${CACHE_SECONDS}, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=300`
const inflight = new Map() // cache key -> Promise (dedupe concurrent cold requests)

// full = /api/token report with on-chain extras; portfolio uses the lighter CoinGecko-only report.
async function cachedReport(address, key, full = false, env = {}) {
  const ck = (full ? 'full:' : 'cg:') + address
  const hit = cache.get(ck)
  if (
    hit &&
    Date.now() - hit.at <
      (partialReports.has(hit.body) || hit.body.degraded ? PARTIAL_CACHE_SECONDS : CACHE_SECONDS) * 1000
  )
    return hit.body
  if (inflight.has(ck)) return inflight.get(ck)
  const pr = (full ? buildFullReport(address, key, env) : buildReport(address, key))
    // Both CoinGecko endpoints down or rate limited: a reduced report from DexScreener (an independent provider).
    .catch(async (e) => {
      const alt = await dexReport(address).catch(() => null)
      if (alt) return alt
      throw e
    })
    .then((body) => {
      if (body) {
        cache.set(ck, { at: Date.now(), body })
        if (cache.size > 500) cache.delete(cache.keys().next().value)
      }
      return body
    })
    .finally(() => inflight.delete(ck))
  inflight.set(ck, pr)
  return pr
}

// Fiat rates for the currency switch: price of 1 USD in each currency (via CoinGecko's USDC price).
const FIATS = ['usd', 'eur', 'gbp', 'jpy', 'cny', 'inr', 'brl', 'try', 'pln', 'uah', 'ngn']
let fx = null
async function fiatRates(key) {
  if (fx && Date.now() - fx.at < 10 * 60 * 1000) return fx.body
  const base = key ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3'
  const headers = key ? { 'x-cg-pro-api-key': key } : {}
  const r = await fetch(`${base}/simple/price?ids=usd-coin&vs_currencies=${FIATS.join(',')}`, { headers })
  if (!r.ok) throw Object.assign(new Error(`coingecko ${r.status} on simple/price`), { rateLimited: r.status === 429 })
  const usdc = (await r.json())['usd-coin'] ?? {}
  const perUsd = usdc.usd ? Object.fromEntries(FIATS.filter((f) => usdc[f]).map((f) => [f, usdc[f] / usdc.usd])) : {}
  // Crypto units: how many SOL / BTC / ETH one US dollar buys.
  const cr = await fetch(`${base}/simple/price?ids=solana,bitcoin,ethereum&vs_currencies=usd`, { headers })
  if (cr.ok) {
    const p = await cr.json()
    for (const [id, sym] of [
      ['solana', 'sol'],
      ['bitcoin', 'btc'],
      ['ethereum', 'eth'],
    ]) {
      if (p[id]?.usd) perUsd[sym] = 1 / p[id].usd
    }
  }
  fx = { at: Date.now(), body: { base: 'usd', rates: perUsd, fetchedAt: new Date().toISOString() } }
  return fx.body
}

// ---------- Radar: trending / new Solana pools with a quick risk score ----------
const RADAR_SECONDS = 90
const radarCache = new Map() // kind -> { at, body }
const radarInflight = new Map() // kind -> Promise (dedupe concurrent cold requests)
// Same constants as the app's engine (src/features/scout/risk.ts): keep them in sync.
const PENALTY = { ok: 0, unknown: 5, warn: 12, danger: 30 }
const SCORE_CAP = 35 // a critical flag (active mint / freeze, honeypot) keeps the score at or below this
const THRESHOLD_OK = 75
const THRESHOLD_CAREFUL = 45
const ESTABLISHED_MIN_DAYS = 90
const ESTABLISHED_MIN_LIQUIDITY_USD = 1_000_000
const ESTABLISHED_MIN_MCAP_USD = 100_000_000
const ESTABLISHED_MCAP_MIN_LIQUIDITY_USD = 100_000
// Holders that are not a person: liquidity pools, LP, exchanges, burn/lock contracts (same regex as risk.ts).
// QA 14: without \bLP\b the radar called a Raydium LP holding 33% of PUNCH "One wallet".
const RADAR_NOT_A_WALLET = NOT_A_WALLET
// A radar holder is a person if not labelled as a pool/exchange, not a known exchange wallet and (when the address
// is known) on the ed25519 curve: PDAs are pools, bonding curves and vaults. Same as the full report.
function radarPerson(h) {
  if (h.address) return !EXCHANGE_WALLETS.has(h.address) && isPersonWallet(h)
  return !(h.label && RADAR_NOT_A_WALLET.test(h.label))
}

function yesNo(v) {
  if (v === null || v === undefined) return null
  const s = String(v).toLowerCase()
  if (s === 'yes' || s === 'true') return 'yes'
  if (s === 'no' || s === 'false') return 'no'
  return null
}

function shortUsd(n) {
  if (n === null || n === undefined) return 'n/a'
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`
  return `$${Math.round(n)}`
}

// The app's engine (src/features/scout/risk.ts) on the data the radar has: pool list + token info
// (+ top holders and Jupiter verification when available). Same thresholds, penalties, critical cap and labels.
// Not available here (the full report has them): Token-2022 extensions, mutable metadata, locked liquidity,
// recent trades; liquidity is the pools of this token seen in the list (the full report sums its top 5 pools).
// jupVerified: boolean | null, or { verified, lst } from jupStatus(). chainAuth: { mintAuthority, freezeAuthority }
// ('yes' | 'no') read from the chain; it wins over CoinGecko's info. marketCapUsd + coingeckoId: second way to be
// established (same rule as isEstablished() in risk.ts).
export function quickAssess({
  liquidityUsd,
  ageHours,
  priceChange24,
  info,
  topHolders = null,
  jupVerified = null,
  chainAuth = null,
  marketCapUsd = null,
  impostor = null,
}) {
  const flags = [] // { id, level, text, order }
  const add = (id, level, text, order) => flags.push({ id, level, text, order })
  const ia = info?.data?.attributes
  const ageDays = ageHours === null ? null : ageHours / 24
  const jup =
    jupVerified && typeof jupVerified === 'object'
      ? jupVerified
      : jupVerified === null
        ? null
        : { verified: jupVerified, lst: false }
  const old = ageDays !== null && ageDays >= ESTABLISHED_MIN_DAYS
  const liq = liquidityUsd ?? 0
  const established =
    old &&
    ((jup?.verified === true && liq >= ESTABLISHED_MIN_LIQUIDITY_USD) ||
      jup?.lst === true ||
      (!!ia?.coingecko_coin_id &&
        (marketCapUsd ?? 0) >= ESTABLISHED_MIN_MCAP_USD &&
        liq >= ESTABLISHED_MCAP_MIN_LIQUIDITY_USD))
  const softAuth = established || (old && jup === null && liq >= ESTABLISHED_MIN_LIQUIDITY_USD)
  const authLevel = (v) => (v === 'yes' ? (softAuth ? 'warn' : 'danger') : v === 'no' ? 'ok' : 'unknown')
  const mintA = chainAuth?.mintAuthority ?? (ia ? yesNo(ia.mint_authority) : null)
  const freezeA = chainAuth?.freezeAuthority ?? (ia ? yesNo(ia.freeze_authority) : null)
  if (!ia && !chainAuth) {
    for (const id of ['mint', 'freeze']) add(id, 'unknown', null, 9)
  } else {
    add('mint', authLevel(mintA), softAuth ? 'Issuer can mint' : 'Mint authority active', 1)
    add('freeze', authLevel(freezeA), softAuth ? 'Issuer can freeze' : 'Freeze authority active', 1)
  }
  if (!ia) {
    add('holders', 'unknown', null, 9)
  } else {
    const hp = yesNo(ia.is_honeypot)
    if (hp === 'yes') add('honeypot', 'danger', 'Flagged as honeypot', 0)
    else if (hp === 'no') add('honeypot', 'ok', null, 9)
    const cgTop10 = num(ia.holders?.distribution_percentage?.top_10)
    // Person wallets only when the top-10 list is known (pools, LP, programs, burn, exchanges out), like the report.
    const list = Array.isArray(topHolders) ? topHolders.filter((h) => typeof h.pct === 'number') : []
    const top10 =
      list.length && list.every((h) => h.address)
        ? Math.round(
            list
              .slice(0, 10)
              .filter(radarPerson)
              .reduce((s, h) => s + h.pct, 0) * 100,
          ) / 100
        : cgTop10
    if (cgTop10 === null || top10 === null) add('holders', 'unknown', null, 9)
    else
      add(
        'holders',
        established ? 'ok' : top10 > 70 ? 'danger' : top10 > 45 ? 'warn' : 'ok',
        `Top 10 hold ${Math.round(top10)}%`,
        3,
      )
    const dev = num(ia.developer_holding_percentage)
    if (dev !== null && dev > 0)
      add('dev', dev > 20 ? 'danger' : dev > 5 ? 'warn' : 'ok', `Dev holds ${Math.round(dev)}%`, 3)
    const gt = num(ia.gt_score)
    if (gt !== null) add('gtscore', gt < 25 ? 'warn' : 'ok', `Trust score ${Math.round(gt)}/100`, 5)
  }
  if (liquidityUsd === null) add('liquidity', 'danger', 'No liquidity data', 2)
  else
    add(
      'liquidity',
      liquidityUsd < 10_000 ? 'danger' : liquidityUsd < 100_000 ? 'warn' : 'ok',
      `Liquidity ${shortUsd(liquidityUsd)}`,
      2,
    )
  if (ageHours !== null) {
    const age =
      ageHours < 1
        ? 'Pool <1h old'
        : ageHours < 24
          ? `Pool ${Math.round(ageHours)}h old`
          : `Pool ${Math.round(ageHours / 24)}d old`
    // Age alone is a warning, not a red flag: a fair launch and a rug look the same in their first hours, so the
    // other signals (authorities, holders, linked wallets, liquidity) decide (court 13.12: every fresh pool was High risk).
    add('age', ageHours < 24 * 7 ? 'warn' : 'ok', age, 2)
  }
  // Single whale: the biggest holder that is a person (not a pool, exchange or burn address).
  const whale = (Array.isArray(topHolders) ? topHolders : [])
    .filter((h) => typeof h.pct === 'number' && radarPerson(h))
    .sort((a, b) => b.pct - a.pct)[0]
  if (whale && whale.pct > 15)
    add(
      'whale',
      established ? 'ok' : whale.pct > 30 ? 'danger' : 'warn',
      `One wallet holds ${Math.round(whale.pct)}%`,
      3,
    )
  if (priceChange24 !== null && priceChange24 < -30)
    add('dump', 'warn', `Price ${Math.round(priceChange24)}% in 24h`, 4)
  // Copy of a top coin's ticker (order 17): same rule as risk.ts (Jupiter-verified -> warn, otherwise critical).
  if (impostor?.symbol) {
    if (jup?.verified === true) add('impostor', 'warn', `Same ticker as ${impostor.name}`, 0)
    else add('impostor', 'danger', `Not the real $${impostor.symbol}`, 0)
  }

  const rawScore = Math.round(Math.max(0, Math.min(100, 100 - flags.reduce((s, f) => s + PENALTY[f.level], 0))))
  const critical = flags.some(
    (f) =>
      f.level === 'danger' &&
      ['mint', 'freeze', 'honeypot', 'impostor'].includes(f.id) &&
      !(f.id === 'impostor' && impostor?.source === 'jupiter'),
  )
  const score = critical ? Math.min(rawScore, SCORE_CAP) : rawScore
  const hasDanger = flags.some((f) => f.level === 'danger')
  const level = hasDanger || score < THRESHOLD_CAREFUL ? 'danger' : score < THRESHOLD_OK ? 'warn' : 'ok'
  const rank = { danger: 0, warn: 1 }
  const reasons = flags
    .filter((f) => (f.level === 'danger' || f.level === 'warn') && f.text)
    .sort((a, b) => rank[a.level] - rank[b.level] || a.order - b.order)
    .slice(0, 3)
    .map((f) => f.text)
  if (!ia && reasons.length < 3) reasons.push('Token checks unavailable')
  return { quickScore: score, quickLevel: level, reasons }
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let i = 0
  const worker = async () => {
    while (i < items.length) {
      const idx = i++
      out[idx] = await fn(items[idx], idx)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

// Top 10 holders barely change minute to minute: cache per mint (same 10-minute cache as the on-chain extras).
async function radarTopHolders(mint, key) {
  const res = await cachedExtra('holders:', mint, () =>
    cg(`/networks/${NET}/tokens/${mint}/top_holders`, key, OPTIONAL_TIMEOUT_MS),
  )
  return (Array.isArray(res?.data?.attributes?.holders) ? res.data.attributes.holders : [])
    .slice(0, 10)
    .map((h) => ({
      address: String(h.address ?? ''),
      label: holderLabel(String(h.address ?? ''), h.label ?? rpcHolderLabel(String(h.address ?? ''))),
      pct: num(h.percentage),
    }))
    .filter((h) => h.pct !== null)
}

// Mint / freeze authorities of up to 100 mints in one getMultipleAccounts call (cached 10 min per mint).
// QA 14: PONKE stood red in the radar on CoinGecko's "mint: yes" while its authority on chain is 1111… (revoked).
const authCache = new Map() // mint -> { at, value: { mintAuthority, freezeAuthority } }
export async function chainAuthorities(mints, env = {}) {
  const out = {}
  const need = []
  for (const m of mints) {
    const hit = authCache.get(m)
    if (hit && Date.now() - hit.at < EXTRAS_TTL_MS) out[m] = hit.value
    else need.push(m)
  }
  if (!need.length) return out
  const res = await rpcAccounts(env, need)
  ;(res?.value ?? []).forEach((acc, i) => {
    const info = acc?.data?.parsed?.info
    if (!info || (acc.owner !== TOKEN_PROGRAM && acc.owner !== TOKEN_2022_PROGRAM)) return
    const value = {
      mintAuthority: authorityState(info.mintAuthority ?? null),
      freezeAuthority: authorityState(info.freezeAuthority ?? null),
    }
    if (!value.mintAuthority || !value.freezeAuthority) return
    out[need[i]] = value
    cacheSet(authCache, need[i], { at: Date.now(), value }, 3000)
  })
  return out
}

export async function buildRadar(kind, key, env = {}) {
  const path = kind === 'new' ? 'new_pools' : 'trending_pools'
  const res = await cg(`/networks/${NET}/${path}?page=1`, key)
  const byMint = new Map() // mint -> { p: first (listed) pool, liq: sum of up to 5 non-spam pools of this mint in the list }
  for (const p of res?.data ?? []) {
    const id = p.relationships?.base_token?.data?.id ?? ''
    const mint = id.startsWith(`${NET}_`) ? id.slice(NET.length + 1) : null
    if (!mint) continue
    let e = byMint.get(mint)
    if (!e) {
      if (byMint.size >= 20) continue
      e = { p, liq: null, n: 0 }
      byMint.set(mint, e)
    }
    const liq = num(p.attributes?.reserve_in_usd)
    if (liq !== null && e.n < 5 && (e.n === 0 || !isSuspiciousPool(p, mint))) {
      e.liq = (e.liq ?? 0) + liq
      e.n++
    }
  }
  const pools = [...byMint.entries()].map(([mint, e]) => ({ mint, ...e }))
  const now = Date.now()
  topCoins(key).catch(() => {})
  const authP = chainAuthorities(
    pools.map((x) => x.mint),
    env,
  ).catch(() => ({}))
  const items = await mapLimit(pools, 5, async ({ mint, p, liq }) => {
    const a = p.attributes ?? {}
    const tx = a.transactions?.h24 ?? {}
    const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN
    const ageHours = Number.isFinite(created) ? Math.round(((now - created) / 3_600_000) * 10) / 10 : null
    // Jupiter verification only matters for an "established" token (90+ days), so skip the call for younger pools.
    const [info, jup, auth] = await Promise.all([
      cg(`/networks/${NET}/tokens/${mint}/info`, key).catch(() => null),
      ageHours !== null && ageHours >= ESTABLISHED_MIN_DAYS * 24 ? jupStatus(mint).catch(() => null) : null,
      authP,
    ])
    const ia = info?.data?.attributes ?? {}
    // No holder distribution yet (typical for brand-new tokens) = no top holders either: skip that call.
    const topHolders =
      num(ia.holders?.distribution_percentage?.top_10) !== null
        ? await radarTopHolders(mint, key).catch(() => null)
        : null
    const liquidityUsd = liq
    const priceChange24 = num(a.price_change_percentage?.h24)
    const impostor = await impostorOf(
      {
        mint,
        symbol: ia.symbol ?? (a.name ? a.name.split(' / ')[0] : null),
        coingeckoId: ia.coingecko_coin_id ?? null,
      },
      key,
      800,
      jupRefs(),
    ).catch(() => null)
    const poolName = a.name ?? null
    return {
      address: mint,
      symbol: cleanText(ia.symbol ?? (poolName ? poolName.split(' / ')[0] : null), 16),
      name: cleanText(ia.name),
      image: ia.image?.small ?? ia.image_url ?? null,
      poolAddress: a.address ?? null,
      poolName: cleanText(poolName),
      dex: p.relationships?.dex?.data?.id ?? null,
      priceUsd: num(a.base_token_price_usd),
      liquidityUsd,
      volume24: num(a.volume_usd?.h24),
      priceChange24,
      ageHours,
      buys24: num(tx.buys),
      sells24: num(tx.sells),
      ...quickAssess({
        liquidityUsd,
        ageHours,
        priceChange24,
        info,
        topHolders,
        jupVerified: jup,
        chainAuth: auth[mint] ?? null,
        marketCapUsd:
          Math.max(
            num(a.market_cap_usd) ?? 0,
            (ia.coingecko_coin_id && topCoinsNow()?.byId.get(ia.coingecko_coin_id)?.marketCap) || 0,
          ) || null,
        impostor,
      }),
      impostorOf: impostor,
    }
  })
  return { kind, fetchedAt: new Date().toISOString(), items }
}

async function cachedRadar(kind, key, env = {}) {
  const hit = radarCache.get(kind)
  if (hit && Date.now() - hit.at < RADAR_SECONDS * 1000) return hit.body
  if (radarInflight.has(kind)) return radarInflight.get(kind)
  const pr = buildRadar(kind, key, env)
    .then((body) => {
      radarCache.set(kind, { at: Date.now(), body })
      return body
    })
    .finally(() => radarInflight.delete(kind))
  radarInflight.set(kind, pr)
  return pr
}

// ---------- Abuse protection: per-IP token bucket (per function instance) ----------
// Each request costs tokens: a report 1, radar 2, a portfolio 1 per address. A burst of 30, refilled at 1 per second,
// is far above what one person tapping in the app needs and stops a script from burning the shared API quotas.
const BUCKET_SIZE = 30
const REFILL_PER_S = 1
const buckets = new Map() // ip -> { tokens, at }
export function takeTokens(ip, cost, now = Date.now()) {
  const b = buckets.get(ip) ?? { tokens: BUCKET_SIZE, at: now }
  b.tokens = Math.min(BUCKET_SIZE, b.tokens + ((now - b.at) / 1000) * REFILL_PER_S)
  b.at = now
  const ok = b.tokens >= cost
  if (ok) b.tokens -= cost
  buckets.delete(ip)
  buckets.set(ip, b)
  if (buckets.size > 10_000) buckets.delete(buckets.keys().next().value)
  return ok ? 0 : Math.ceil((cost - b.tokens) / REFILL_PER_S)
}
function clientIp(request) {
  const h = request.headers
  return (
    h.get('x-real-ip') ||
    (h.get('x-forwarded-for') || '').split(',')[0] ||
    h.get('cf-connecting-ip') ||
    'local'
  ).trim()
}

// One JSON line per request: path, status, time, source. No addresses of users, no keys.
function logLine(entry) {
  try {
    console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }))
  } catch {}
}

// Deep health: asks every provider with a short timeout, so an outage is seen before users report it.
async function probe(name, fn) {
  const t0 = Date.now()
  try {
    const ok = await fn()
    return { name, ok: !!ok, ms: Date.now() - t0 }
  } catch (e) {
    return { name, ok: false, ms: Date.now() - t0, error: e?.name === 'TimeoutError' ? 'timeout' : 'error' }
  }
}
async function deepHealth(key, env) {
  const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
  const checks = await Promise.all([
    probe(
      'coingecko',
      async () => (await cgOnce(key ? PRO : PUBLIC, `/networks/${NET}/tokens/${USDC_MINT}`, key, 3000))?.data,
    ),
    probe(
      'geckoterminal-public',
      async () => (await cgOnce(PUBLIC, `/networks/${NET}/tokens/${USDC_MINT}`, '', 3000))?.data,
    ),
    probe(
      'dexscreener',
      async () => (await fetch(`${DEX}/token-pairs/v1/solana/${USDC_MINT}`, { signal: AbortSignal.timeout(3000) })).ok,
    ),
    probe('solana-rpc', async () => (await rpc(env, 'getSlot', [], 3000)) > 0),
    probe(
      'jupiter',
      async () =>
        (
          await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${USDC_MINT}`, {
            signal: AbortSignal.timeout(3000),
          })
        ).ok,
    ),
  ])
  const core = checks.filter(
    (c) => c.name === 'coingecko' || c.name === 'geckoterminal-public' || c.name === 'dexscreener',
  )
  return { ok: core.some((c) => c.ok), degraded: checks.some((c) => !c.ok), checks, stats }
}

const COST = { radar: 2, fx: 1, token: 1 }

export async function handle(request, env = {}) {
  const t0 = Date.now()
  const url = new URL(request.url)
  const route = url.pathname.split('/').filter(Boolean).pop() || 'token'
  const key = env.COINGECKO_API_KEY || (typeof process !== 'undefined' ? process.env.COINGECKO_API_KEY : '') || ''
  const res = await route_(request, url, route, key, env)
  logLine({
    route,
    status: res.status,
    ms: Date.now() - t0,
    cgFallback: stats.cgFallback,
    dexFallback: stats.dexFallback,
  })
  return res
}

async function route_(request, url, route, key, env) {
  if (route === 'health') {
    if (url.searchParams.get('deep') !== '1') return json({ ok: true }, 200, { 'cache-control': 'no-store' })
    if (takeTokens(clientIp(request), 5))
      return fail(429, 'rate_limited', 'Too many requests right now. Please try again in a minute.')
    const h = await deepHealth(key, env)
    return json(h, h.ok ? 200 : 503, { 'cache-control': 'no-store' })
  }
  const nAddr =
    route === 'portfolio'
      ? Math.min(20, (url.searchParams.get('addresses') || '').split(',').filter(Boolean).length)
      : 0
  const wait = takeTokens(clientIp(request), route === 'portfolio' ? Math.max(1, nAddr) : (COST[route] ?? 1))
  if (wait) {
    stats.rateLimited++
    return fail(
      429,
      'rate_limited',
      'Too many requests from this device. Please wait a moment.',
      {},
      { 'retry-after': String(wait) },
    )
  }
  jupBulk().catch(() => {}) // Jupiter verified/lst lists: load once per instance (no-op when fresh)

  try {
    if (route === 'fx') return json(await fiatRates(key))

    // Radar: trending or brand-new Solana pools, each with a quick risk score.
    if (route === 'radar') {
      const kind = url.searchParams.get('kind') === 'new' ? 'new' : 'trending'
      return json(await cachedRadar(kind, key, env), 200, { 'cache-control': `public, max-age=${RADAR_SECONDS}` })
    }

    // Wallet check: many tokens at once (the app sends the mints it found in the connected wallet).
    if (route === 'portfolio') {
      const list = [...new Set((url.searchParams.get('addresses') || '').split(',').map((s) => s.trim()))]
        .filter((a) => BASE58.test(a))
        .slice(0, 20)
      if (!list.length) return fail(400, 'bad_address', 'No valid token addresses.')
      const reports = {}
      const queue = [...list]
      const worker = async () => {
        while (queue.length) {
          const a = queue.shift()
          try {
            const r = await cachedReport(a, key)
            // Fake-ticker check for every holding, so a fake $BONK next to the real one gets the FAKE tag.
            if (r?.token && r.token.impostorOf === undefined) {
              const [imp, jup] = await Promise.all([
                impostorOf(
                  { mint: r.token.address ?? a, symbol: r.token.symbol, coingeckoId: r.token.coingeckoId },
                  key,
                  800,
                  jupRefs(),
                ).catch(() => null),
                jupStatus(a, 800).catch(() => null),
              ])
              reports[a] = {
                ...r,
                token: { ...r.token, impostorOf: imp ?? null, jupVerified: jup ? jup.verified : null },
              }
            } else reports[a] = r
          } catch (e) {
            reports[a] = { error: e.rateLimited ? 'rate limited' : 'unavailable' }
          }
        }
      }
      await Promise.all([worker(), worker(), worker()])
      return json({ reports })
    }

    const address = (url.searchParams.get('address') || '').trim()
    if (!BASE58.test(address)) return fail(400, 'bad_address', 'Not a valid Solana token address.')
    const body = await cachedReport(address, key, true, env)
    if (!body)
      return fail(
        404,
        'not_found',
        'CoinGecko has no onchain data for this address on Solana (not a token or a known pool).',
      )
    // Partial linked-holders data: no CDN stale-while-revalidate, so the next request reaches us and gets it complete.
    const short = partialReports.has(body) || body.degraded
    const cc = short
      ? `public, max-age=${PARTIAL_CACHE_SECONDS}, s-maxage=${PARTIAL_CACHE_SECONDS}`
      : TOKEN_CACHE_HEADER
    return json(body, 200, { 'cache-control': cc })
  } catch (e) {
    // Internal error text stays in the log only; the client gets a stable code and a human sentence.
    logLine({ route, error: String(e?.message || e).slice(0, 200) })
    if (e.rateLimited) return fail(429, 'rate_limited', 'Too many requests right now. Please try again in a minute.')
    return fail(502, 'provider_error', 'Data provider error, try again in a moment.')
  }
}

export default { fetch: handle } // Cloudflare Workers / Deno style
