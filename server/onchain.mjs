// On-chain extras: Token-2022 extensions, mutable metadata, Jupiter verified lists. Split out of handler.mjs; behavior unchanged.
import { normSymbol } from './guards.mjs'
import { num } from './core.mjs'
import { SYSTEM_PROGRAM, isWalletAddress, sleep } from './linked.mjs'

// ---------- On-chain extras: Token-2022 extensions, mutable metadata, Jupiter verified ----------
// Every extra is optional: any error or a 2.5 s timeout gives null and never breaks the report.
export const EXTRA_TIMEOUT_MS = 2500
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
export const METADATA_PROGRAM = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'
export const QUOTE_MINTS = new Set([
  'So11111111111111111111111111111111111111112', // SOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
])

export const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function b58decode(s) {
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
export function b58encode(bytes) {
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
export const P = 2n ** 255n - 19n
export const modp = (a) => ((a % P) + P) % P
export function powp(b, e) {
  let r = 1n
  b = modp(b)
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P
    b = (b * b) % P
    e >>= 1n
  }
  return r
}
export const ED_D = modp(-121665n * powp(121666n, P - 2n))
export const SQRT_M1 = powp(2n, (P - 1n) / 4n)
export function isOnCurve(bytes) {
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

export async function findPda(seeds, programId) {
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

export function rpcUrl(env) {
  return (
    env.SOLANA_RPC ||
    (typeof process !== 'undefined' ? process.env.SOLANA_RPC : '') ||
    'https://api.mainnet-beta.solana.com'
  )
}

export async function rpc(env, method, params, timeoutMs = EXTRA_TIMEOUT_MS, url = rpcUrl(env)) {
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
export function parseMetaplexMutable(b64) {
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
export const PUBLIC_RPC = 'https://api.mainnet-beta.solana.com'
export function authorityState(a) {
  if (a === null || a === SYSTEM_PROGRAM) return 'no'
  return typeof a === 'string' && a ? 'yes' : null
}

// getMultipleAccounts with one retry: Helius sometimes answers 429 or stalls when several reports run at once,
// and then every on-chain check silently vanished (QA 14: 10 of 68 tokens). The retry goes to the public RPC.
export async function rpcAccounts(env, keys) {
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
export const JUP_LIST_TTL_MS = 12 * 3600 * 1000
export let jupLists = null // { at, verified: Set, lst: Set }
export let jupListsInflight = null
export async function fetchJupTag(tag) {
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
export const JUP_REF_MIN_MCAP = 1_000_000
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
export function jupRefs() {
  if (!jupLists) return null
  const l = jupLists
  return { bySymbol: (sym) => l.bySymbol.get(sym) ?? [], verified: (mint) => l.verified.has(mint) || l.lst.has(mint) }
}
export function fromLists(l, mint) {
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
export const EXTRAS_TTL_MS = 10 * 60 * 1000
export const JUP_TTL_MS = 24 * 60 * 60 * 1000
export const extrasCache = new Map() // 'oc:'|'jup:' + mint -> { at, value }
export async function cachedExtra(kind, mint, fn, ttlMs = EXTRAS_TTL_MS, staleOnError = false) {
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
export function extrasFor(mint, env) {
  return Promise.all([
    cachedExtra('oc:', mint, () => onchainExtras(mint, env), EXTRAS_TTL_MS, true).catch(() => null),
    jupStatus(mint).catch(() => null),
  ])
}
