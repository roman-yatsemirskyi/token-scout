// Linked holders: top wallets whose first SOL came from the same wallet. Split out of handler.mjs; behavior unchanged.
import { impostorOf, sellHook, topCoins, topCoinsNow } from './guards.mjs'
import { NET, cg } from './core.mjs'
import { QUOTE_MINTS, b58decode, extrasFor, isOnCurve, jupRefs, rpc } from './onchain.mjs'
import { buildReport } from './report.mjs'

// ---------- Linked holders: top wallets whose first SOL came from the same wallet ----------
// Helius Wallet API "funded-by" is paid-only (403 on the free plan), so we use Helius RPC getTransactionsForAddress
// (oldest first, 10 full transactions = 10 credits) and take the first SOL transfer into the wallet.
export const LINKED_TTL_MS = 30 * 60 * 1000 // complete results per mint
// Everything optional must be done this long after the request started, so /api/token answers in <= 3 s.
// What is not done by then goes out as a partial result (checked N of M) and is finished by the next request
// thanks to the per-wallet caches below.
export const REPORT_DEADLINE_MS = 2400 // 2700 gave 3.0 s at the client (network on top)
export const FUNDER_TTL_MS = 7 * 24 * 3600 * 1000 // a wallet's first funder never changes
export const EXCHANGE_TTL_MS = 6 * 3600 * 1000
export const PARTIAL_CACHE_SECONDS = 10 // a report with partial linked data is cached briefly so the next request completes it
export const LINKED_PARALLEL = 5
export const RPC_GAP_MS = 150 // Helius free: 10 requests/s; getTransactionsForAddress held 5/s for 100 calls in a row
export const LINKED_FIRST_TXS = 10
export const SYSTEM_PROGRAM = '11111111111111111111111111111111'
// Same as isPersonHolder() in src/features/scout/risk.ts: labels of pools, exchanges, burn/lock contracts.
export const NOT_A_WALLET =
  /\bLP\b|pool|raydium|orca|meteora|pump|binance|exchange|burn|lock|bybit|okx|coinbase|kraken|gate\.io|kucoin|jupiter|vault/i
// Known exchange hot wallets: being funded by one is not a link between holders.
export const EXCHANGE_WALLETS = new Set([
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
export const linkedCache = new Map() // mint -> { at, value } (complete results only)
export const funderCache = new Map() // wallet -> { at, funder: string | null }
export const exchangeCache = new Map() // funder -> { at, value: boolean }
export let rpcNextAt = 0

export function cacheSet(map, k, v, max = 5000) {
  map.delete(k)
  map.set(k, v)
  if (map.size > max) map.delete(map.keys().next().value)
}
export const sleep = (ms) => new Promise((res) => setTimeout(res, ms))
// Resolves to fallback at the deadline; the promise itself keeps running (and fills its cache).
export function byDeadline(promise, deadline, fallback) {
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
export async function rpcPaced(env, method, params, deadline = Infinity) {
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
export async function firstFunder(wallet, env, deadline = Infinity) {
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

export function isWalletAddress(addr) {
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
export const BUSY_WINDOW_S = 6 * 3600
export const EXCHANGE_MIN_SOL = 50_000 // 5,000 also caught PONKE treasury-like wallets (12K and 17K SOL) that fund top holders
export async function isExchangeLike(addr, env, deadline = Infinity) {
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

export function isPersonWallet(h) {
  if (h.label && NOT_A_WALLET.test(h.label)) return false
  try {
    const b = b58decode(h.address)
    return b.length === 32 && isOnCurve(b) // a PDA (pool, vault, bonding curve) is off the curve
  } catch {
    return false
  }
}

export const funderInflight = new Map() // wallet -> Promise (a lookup still running from an earlier, timed-out report)
export function cachedFunder(wallet, env, deadline) {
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

export async function cachedExchange(addr, env, deadline) {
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
export async function linkedFor(mint, topHolders, env, deadline) {
  const hit = linkedCache.get(mint)
  if (hit && Date.now() - hit.at < LINKED_TTL_MS) return hit.value
  const value = await linkedHolders(topHolders, env, deadline).catch(() => null)
  if (value && !value.partial) cacheSet(linkedCache, mint, { at: Date.now(), value }, 500)
  return value
}

// A pool address pasted from DEX Screener / GeckoTerminal: take its base token (or quote if base is SOL/USDC/USDT).
export async function mintFromPool(address, key) {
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
export const BURN_WALLETS = new Set(['1nc1nerator11111111111111111111111111111111'])
export function rpcHolderLabel(addr) {
  if (BURN_WALLETS.has(addr)) return 'burn address'
  try {
    const b = b58decode(addr)
    if (b.length === 32 && !isOnCurve(b)) return 'pool / program account'
  } catch {}
  return null
}
// These 3 calls skip the pacing queue: they must not wait behind funder lookups of other reports.
export async function rpcTopHoldersRaw(mint, env) {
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
export function rpcTopHolders(mint, env, deadline) {
  // One retry: right after launch the first RPC answer for a new mint sometimes fails (seen live: 0 holders, then 3).
  const work = rpcTopHoldersRaw(mint, env)
    .catch(() => sleep(300).then(() => rpcTopHoldersRaw(mint, env)))
    .catch(() => [])
  return byDeadline(work, deadline, [])
}

// Full /api/token report: CoinGecko report + on-chain extras (run in parallel); falls back to "this is a pool address".
// Linked holders start as soon as CoinGecko returns the top holders (or, if it has none, the RPC fallback list),
// in parallel with the rest of the report. The whole block (RPC holders + funders) shares one budget.
export function linkedHook(mint, env, deadline) {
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
export function top10ExPools(list) {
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

export const partialReports = new WeakSet() // bodies whose linked-holders data is partial: cached briefly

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
