// Radar: trending / new Solana pools with a quick risk score. Split out of handler.mjs; behavior unchanged.
import { impostorOf, topCoins, topCoinsNow } from './guards.mjs'
import { NET, cg, cleanText, safeImage, num } from './core.mjs'
import {
  EXTRAS_TTL_MS,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
  authorityState,
  cachedExtra,
  jupRefs,
  jupStatus,
  rpcAccounts,
} from './onchain.mjs'
import { EXCHANGE_WALLETS, NOT_A_WALLET, cacheSet, holderLabel, isPersonWallet, rpcHolderLabel } from './linked.mjs'
import { OPTIONAL_TIMEOUT_MS, isSuspiciousPool } from './report.mjs'

// ---------- Radar: trending / new Solana pools with a quick risk score ----------
export const RADAR_SECONDS = 90
export const radarCache = new Map() // kind -> { at, body }
export const radarInflight = new Map() // kind -> Promise (dedupe concurrent cold requests)
// Same constants as the app's engine (src/features/scout/risk.ts): keep them in sync.
export const PENALTY = { ok: 0, unknown: 5, warn: 12, danger: 30 }
export const SCORE_CAP = 35 // a critical flag (active mint / freeze, honeypot) keeps the score at or below this
export const THRESHOLD_OK = 75
export const THRESHOLD_CAREFUL = 45
export const ESTABLISHED_MIN_DAYS = 90
export const ESTABLISHED_MIN_LIQUIDITY_USD = 1_000_000
export const ESTABLISHED_MIN_MCAP_USD = 100_000_000
export const ESTABLISHED_MCAP_MIN_LIQUIDITY_USD = 100_000
// Holders that are not a person: liquidity pools, LP, exchanges, burn/lock contracts (same regex as risk.ts).
// QA 14: without \bLP\b the radar called a Raydium LP holding 33% of PUNCH "One wallet".
export const RADAR_NOT_A_WALLET = NOT_A_WALLET
// A radar holder is a person if not labelled as a pool/exchange, not a known exchange wallet and (when the address
// is known) on the ed25519 curve: PDAs are pools, bonding curves and vaults. Same as the full report.
export function radarPerson(h) {
  if (h.address) return !EXCHANGE_WALLETS.has(h.address) && isPersonWallet(h)
  return !(h.label && RADAR_NOT_A_WALLET.test(h.label))
}

export function yesNo(v) {
  if (v === null || v === undefined) return null
  const s = String(v).toLowerCase()
  if (s === 'yes' || s === 'true') return 'yes'
  if (s === 'no' || s === 'false') return 'no'
  return null
}

export function shortUsd(n) {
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
  // Same rule as the app (risk.ts TOO_NEW_DAYS): a pool younger than 3 days is never "Looks OK".
  const tooNew = ageHours !== null && ageHours < 72
  const level = hasDanger || score < THRESHOLD_CAREFUL ? 'danger' : score < THRESHOLD_OK || tooNew ? 'warn' : 'ok'
  const rank = { danger: 0, warn: 1 }
  const reasons = flags
    .filter((f) => (f.level === 'danger' || f.level === 'warn') && f.text)
    .sort((a, b) => rank[a.level] - rank[b.level] || a.order - b.order)
    .slice(0, 3)
    .map((f) => f.text)
  if (!ia && reasons.length < 3) reasons.push('Token checks unavailable')
  return { quickScore: score, quickLevel: level, reasons }
}

export async function mapLimit(items, limit, fn) {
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
export async function radarTopHolders(mint, key) {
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
export const authCache = new Map() // mint -> { at, value: { mintAuthority, freezeAuthority } }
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
      image: safeImage(ia.image?.small ?? ia.image_url),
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

export async function cachedRadar(kind, key, env = {}) {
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
