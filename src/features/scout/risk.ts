// Turns raw CoinGecko onchain data into a plain-language risk report.
// Pure functions, no React: easy to test (see scripts/test-risk.mts).

export type Level = 'ok' | 'warn' | 'danger' | 'unknown'

export type ScoutPool = {
  address: string
  name: string
  dex: string | null
  liquidityUsd: number | null
  createdAt: string | null
  buys24: number | null
  sells24: number | null
  volume24: number | null
  priceChange24: number | null
}

export type ScoutReport = {
  source: string
  fetchedAt: string
  token: {
    address: string
    name: string | null
    symbol: string | null
    image: string | null
    coingeckoId: string | null
    priceUsd: number | null
    fdvUsd: number | null
    marketCapUsd: number | null
    gtScore: number | null
    gtVerified: boolean | null
    mintAuthority: string | null
    freezeAuthority: string | null
    isHoneypot: string | null
    holdersCount: number | null
    top10Pct: number | null
    devHoldingPct: number | null
    websites: string[]
    twitter: string | null
    // Added later on the server: may be missing on older responses.
    lockedLiquidityPct?: number | null // % of liquidity locked/burned in the deepest pool
    topHolders?: TopHolder[] | null // top 10 holders
    // Optional fields from the proxy (order 07). Missing or null = the check is not shown.
    token2022Extensions?: string[] | null // [] = classic SPL token; names of Token-2022 mint extensions otherwise
    transferFeeBps?: number | null // current transfer fee, basis points (only with transferFeeConfig)
    defaultAccountState?: string | null // 'frozen' | 'initialized' (only with defaultAccountState)
    metadataMutable?: boolean | null // Metaplex isMutable / Token-2022 metadata update authority set
    jupVerified?: boolean | null // verified in Jupiter's token list
    oldestPoolCreatedAt?: string | null // ISO date of the token's oldest pool (may be outside the returned pools)
    totalReserveUsd?: number | null // CoinGecko total_reserve_in_usd: liquidity across ALL pools of the token
  }
  pools: ScoutPool[]
  trades: { pool: string; count: number; buys: number; sells: number; buyUsd: number; sellUsd: number } | null
}

export type TopHolder = { rank: number; address: string; label: string | null; pct: number }

// Holders that are not a person: liquidity pools, exchanges, burn/lock contracts.
const NOT_A_WALLET =
  /pool|raydium|orca|meteora|pump|binance|exchange|burn|lock|bybit|okx|coinbase|kraken|gate\.io|kucoin|jupiter|vault/i

export function isPersonHolder(h: TopHolder): boolean {
  return !(h.label && NOT_A_WALLET.test(h.label))
}

export type Check = {
  id: string
  level: Level
  title: string
  detail: string
  penalty: number // points this check takes off the score (0 / 5 / 12 / 30)
  critical?: boolean // active mint / freeze / honeypot: caps the score
}

type RawCheck = Omit<Check, 'penalty' | 'critical'>

export type Verdict = {
  score: number // 0..100, higher = safer
  label: 'Looks OK' | 'Be careful' | 'High risk'
  level: Level
  summary: string
  checks: Check[]
  liquidityUsd: number | null
  oldestPoolDays: number | null
  rawScore: number // 100 - sum of penalties (before the cap), clamped to 0..100
  capped: boolean // true if a critical flag pulled the score down to SCORE_CAP
  provisional: boolean // very new token with little data: the score is provisional
  unknownCount: number
  established: boolean // verified on Jupiter + 90+ days of trading + $1M+ liquidity
}

export const PENALTY: Record<Level, number> = { ok: 0, unknown: 5, warn: 12, danger: 30 }
// A critical flag (active mint, active freeze, honeypot) keeps the score at or below this.
export const SCORE_CAP = 35
export const CRITICAL_IDS = ['mint', 'freeze', 'honeypot']
// Label thresholds: Looks OK >= 75; Be careful 45..74; High risk < 45 or any red flag.
export const THRESHOLD_OK = 75
export const THRESHOLD_CAREFUL = 45
// "Established token": holder concentration, sell pressure and issuer authorities are informational for it.
export const ESTABLISHED_MIN_DAYS = 90
export const ESTABLISHED_MIN_LIQUIDITY_USD = 1_000_000
const ISSUER_NOTE =
  'Issuer can mint / freeze — normal for regulated stablecoins like USDC/PYUSD; risk is the issuer, not a rug.'
const HOLDERS_NOTE = 'Large holders exist (treasury, exchanges, vesting are common for established tokens).'

// Token-2022 mint extensions that let the issuer take, block or trap your tokens.
const T22_DANGER: Record<string, { title: string; detail: string }> = {
  permanentDelegate: {
    title: 'Issuer can move or burn your tokens',
    detail:
      'Token-2022 permanent delegate: one address can transfer or burn tokens from any wallet, including yours, without asking.',
  },
  transferHook: {
    title: 'Every transfer runs the creator’s program',
    detail:
      'Token-2022 transfer hook: a custom program approves each transfer. It can be changed to block selling at any time.',
  },
  nonTransferable: {
    title: 'Token cannot be transferred',
    detail: 'Token-2022 non-transferable: the token cannot be moved or sold once you hold it.',
  },
  pausable: {
    title: 'Transfers can be paused',
    detail: 'Token-2022 pausable: the issuer can stop all transfers, so you could not sell.',
  },
}

function t22Name(e: string): string {
  // jsonParsed names: 'pausableConfig' -> 'pausable'
  return e === 'pausableConfig' ? 'pausable' : e
}

export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined) return 'n/a'
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`
  if (n >= 1) return `$${n.toFixed(2)}`
  if (n === 0) return '$0'
  return `$${n.toPrecision(3)}`
}

function yesNo(v: string | null | undefined): 'yes' | 'no' | null {
  if (v === null || v === undefined) return null
  const s = String(v).toLowerCase()
  if (s === 'yes' || s === 'true') return 'yes'
  if (s === 'no' || s === 'false') return 'no'
  return null
}

export function assess(
  r: ScoutReport,
  now: Date = new Date(),
  money: (n: number | null | undefined) => string = usd,
): Verdict {
  const t = r.token
  const checks: RawCheck[] = []

  const liquidityUsd = r.pools.length ? r.pools.reduce((s, p) => s + (p.liquidityUsd ?? 0), 0) : null
  // Token age = oldest of: the server's oldestPoolCreatedAt and every returned pool's createdAt.
  const created = [...r.pools.map((p) => p.createdAt), t.oldestPoolCreatedAt]
    .map((d) => (typeof d === 'string' && d ? Date.parse(d) : NaN))
    .filter((x) => Number.isFinite(x))
  const oldestPoolDays = created.length ? (now.getTime() - Math.min(...created)) / 86_400_000 : null
  const totalReserveUsd =
    typeof t.totalReserveUsd === 'number' && Number.isFinite(t.totalReserveUsd) ? t.totalReserveUsd : null
  // Total reserve can be inflated on spam tokens, so it only counts together with Jupiter verification.
  const liquidityForEstablished = Math.max(totalReserveUsd ?? 0, liquidityUsd ?? 0)
  const established =
    t.jupVerified === true &&
    oldestPoolDays !== null &&
    oldestPoolDays >= ESTABLISHED_MIN_DAYS &&
    liquidityForEstablished >= ESTABLISHED_MIN_LIQUIDITY_USD

  const mint = yesNo(t.mintAuthority)
  checks.push(
    mint === 'yes'
      ? established
        ? { id: 'mint', level: 'warn', title: 'Issuer can mint more tokens', detail: ISSUER_NOTE }
        : {
            id: 'mint',
            level: 'danger',
            title: 'Creator can print more tokens',
            detail:
              'The mint authority is still active, so new supply can be created at any time and dilute your holding.',
          }
      : mint === 'no'
        ? {
            id: 'mint',
            level: 'ok',
            title: 'Supply is fixed',
            detail: 'Mint authority is revoked: nobody can create new tokens.',
          }
        : {
            id: 'mint',
            level: 'unknown',
            title: 'Mint authority unknown',
            detail: 'CoinGecko has no mint authority data for this token yet.',
          },
  )

  const freeze = yesNo(t.freezeAuthority)
  checks.push(
    freeze === 'yes'
      ? established
        ? { id: 'freeze', level: 'warn', title: 'Issuer can freeze tokens', detail: ISSUER_NOTE }
        : {
            id: 'freeze',
            level: 'danger',
            title: 'Your tokens can be frozen',
            detail: 'Freeze authority is active: the creator can lock your tokens so you cannot sell or move them.',
          }
      : freeze === 'no'
        ? { id: 'freeze', level: 'ok', title: 'Tokens cannot be frozen', detail: 'Freeze authority is revoked.' }
        : {
            id: 'freeze',
            level: 'unknown',
            title: 'Freeze authority unknown',
            detail: 'CoinGecko has no freeze authority data for this token yet.',
          },
  )

  const honeypot = yesNo(t.isHoneypot)
  if (honeypot === 'yes') {
    checks.push({
      id: 'honeypot',
      level: 'danger',
      title: 'Flagged as a honeypot',
      detail: 'CoinGecko flags this token as a honeypot: buying may be possible, selling may not.',
    })
  } else if (honeypot === 'no') {
    checks.push({
      id: 'honeypot',
      level: 'ok',
      title: 'Not flagged as a honeypot',
      detail: 'CoinGecko does not flag this token as a honeypot.',
    })
  }

  // Token-2022 extensions (optional field from the proxy).
  const exts = Array.isArray(t.token2022Extensions) ? t.token2022Extensions.filter((e) => typeof e === 'string') : null
  if (exts) {
    const names = exts.map(t22Name)
    const shown = new Set<string>()
    // A Jupiter-verified issuer (e.g. a regulated stablecoin like PYUSD) uses these controls by design:
    // still shown, but as a warning instead of a red flag. Never part of the critical cap.
    const verifiedIssuer = t.jupVerified === true
    const issuerNote =
      ' The issuer is verified on Jupiter (e.g. a regulated stablecoin), so this is a known issuer control.'
    for (const n of names) {
      const d = T22_DANGER[n]
      if (d && !shown.has(n)) {
        shown.add(n)
        checks.push(
          verifiedIssuer
            ? { id: `t22-${n}`, level: 'warn', title: `${d.title} (verified issuer)`, detail: d.detail + issuerNote }
            : { id: `t22-${n}`, level: 'danger', ...d },
        )
      }
    }
    if (names.includes('defaultAccountState')) {
      const st = typeof t.defaultAccountState === 'string' ? t.defaultAccountState.toLowerCase() : null
      shown.add('defaultAccountState')
      checks.push(
        st === 'frozen'
          ? {
              id: 't22-defaultAccountState',
              level: verifiedIssuer ? 'warn' : 'danger',
              title: verifiedIssuer ? 'New holders start frozen (verified issuer)' : 'New holders start frozen',
              detail:
                'Token-2022 default account state is "frozen": a new token account cannot move tokens until the issuer unfreezes it.' +
                (verifiedIssuer ? issuerNote : ''),
            }
          : st
            ? {
                id: 't22-defaultAccountState',
                level: 'ok',
                title: 'New token accounts start unfrozen',
                detail: `Token-2022 default account state is "${st}".`,
              }
            : {
                id: 't22-defaultAccountState',
                level: 'warn',
                title: 'New accounts may start frozen',
                detail:
                  'Token-2022 default account state is set, but its value could not be read. If it is "frozen", new holders cannot move tokens.',
              },
      )
    }
    if (names.includes('transferFeeConfig')) {
      shown.add('transferFeeConfig')
      const bps = typeof t.transferFeeBps === 'number' && Number.isFinite(t.transferFeeBps) ? t.transferFeeBps : null
      const pct = bps === null ? null : `${Number((bps / 100).toFixed(2))}%`
      checks.push(
        bps !== null && bps > 0
          ? {
              id: 't22-transferFee',
              level: 'warn',
              title: `Transfer fee ${pct} on every transfer`,
              detail:
                'Token-2022 transfer fee: part of every transfer, including your sale, goes to the fee collector.',
            }
          : bps === 0
            ? {
                id: 't22-transferFee',
                level: 'ok',
                title: 'Transfer fee 0% now',
                detail: 'Token-2022 transfer fee is configured but set to 0%. The fee authority can raise it later.',
              }
            : {
                id: 't22-transferFee',
                level: 'warn',
                title: 'Transfer fee configured',
                detail: 'Token-2022 transfer fee is configured, but the current rate could not be read.',
              },
      )
    }
    const rest = names.filter((n) => !shown.has(n))
    if (!names.length) {
      checks.push({
        id: 't22',
        level: 'ok',
        title: 'Standard token program',
        detail: 'Classic SPL token: no Token-2022 extensions that could block or take your tokens.',
      })
    } else if (rest.length) {
      checks.push({
        id: 't22',
        level: 'ok',
        title: `Token-2022 extensions: ${rest.join(', ')}`,
        detail: 'These Token-2022 extensions are informational and do not let the issuer take or block your tokens.',
      })
    }
  }

  if (t.top10Pct !== null) {
    const p = t.top10Pct
    checks.push({
      id: 'holders',
      level: established ? 'ok' : p > 70 ? 'danger' : p > 45 ? 'warn' : 'ok',
      title: `Top 10 wallets hold ${p.toFixed(1)}%`,
      detail:
        established && p > 45
          ? HOLDERS_NOTE
          : p > 70
            ? 'A few wallets control most of the supply and can crash the price by selling.'
            : p > 45
              ? 'Supply is fairly concentrated; large holders can move the price.'
              : 'Supply is spread across many holders.',
    })
  } else {
    checks.push({
      id: 'holders',
      level: 'unknown',
      title: 'Holder distribution unknown',
      detail: 'No holder data from CoinGecko yet.',
    })
  }

  if (t.devHoldingPct !== null && t.devHoldingPct > 0) {
    const d = t.devHoldingPct
    checks.push({
      id: 'dev',
      level: d > 20 ? 'danger' : d > 5 ? 'warn' : 'ok',
      title: `Developer wallet holds ${d.toFixed(1)}%`,
      detail:
        d > 5
          ? 'The creator still holds a large share and could sell it into the market.'
          : 'The creator holds only a small share.',
    })
  }

  if (liquidityUsd === null) {
    checks.push({
      id: 'liquidity',
      level: 'danger',
      title: 'No trading pools found',
      detail: 'CoinGecko sees no liquidity pools, so you may not be able to sell at all.',
    })
  } else {
    // Unverified tokens are judged by the top pools only (a total reserve can be faked by spam pools).
    const liq = t.jupVerified === true ? Math.max(liquidityUsd, totalReserveUsd ?? 0) : liquidityUsd
    const showTotal = totalReserveUsd !== null && totalReserveUsd > liquidityUsd * 1.05
    checks.push({
      id: 'liquidity',
      level: liq < 10_000 ? 'danger' : liq < 100_000 ? 'warn' : 'ok',
      title: `Liquidity ${money(liquidityUsd)} in top pools${showTotal ? ` · ${money(totalReserveUsd)} total` : ''}`,
      detail:
        liq < 10_000
          ? 'Very thin liquidity: even a small sale moves the price a lot, and the pool can be drained.'
          : liq < 100_000
            ? 'Moderate liquidity: larger trades will have noticeable price impact.'
            : 'Deep enough liquidity for normal-size trades.',
    })
  }

  if (oldestPoolDays !== null) {
    checks.push({
      id: 'age',
      level: oldestPoolDays < 1 ? 'danger' : oldestPoolDays < 7 ? 'warn' : 'ok',
      title:
        oldestPoolDays < 1
          ? `Trading started ${Math.max(1, Math.round(oldestPoolDays * 24))}h ago`
          : `Trading for ${Math.round(oldestPoolDays)} days`,
      detail:
        oldestPoolDays < 7 ? 'Very new tokens are where most rug pulls happen.' : 'The token has a trading history.',
    })
  }

  // Mutable metadata: name/logo can be swapped (impersonation) — a concern for young, unverified tokens.
  if (typeof t.metadataMutable === 'boolean') {
    const young = oldestPoolDays === null || oldestPoolDays < 30
    checks.push(
      !t.metadataMutable
        ? {
            id: 'metadata',
            level: 'ok',
            title: 'Metadata is locked',
            detail: 'Name, symbol and logo cannot be changed.',
          }
        : young && t.jupVerified !== true
          ? {
              id: 'metadata',
              level: 'warn',
              title: 'Creator can change name and logo',
              detail:
                'The metadata is mutable on a young, unverified token: it can be renamed later, for example to copy a well-known coin.',
            }
          : {
              id: 'metadata',
              level: 'ok',
              title: 'Metadata can change (common for established tokens)',
              detail: 'The update authority is still set, which is normal for established or verified tokens.',
            },
    )
  }

  if (t.jupVerified === true) {
    checks.push({
      id: 'jupiter',
      level: 'ok',
      title: 'Verified on Jupiter',
      detail: 'Listed as verified in Jupiter’s token list. Information only: it does not change the score.',
    })
  }

  // Locked liquidity (deepest pool). Unlocked liquidity can be pulled by whoever added it.
  const locked =
    typeof t.lockedLiquidityPct === 'number' && Number.isFinite(t.lockedLiquidityPct) ? t.lockedLiquidityPct : null
  if (locked !== null) {
    const pct = lockPct(locked)
    const isNew = oldestPoolDays === null || oldestPoolDays < 7
    const isSmall = liquidityUsd === null || liquidityUsd < 100_000
    // Long-trading tokens with deep liquidity usually sit in many market-maker pools that are never "locked".
    const deepAndOld =
      oldestPoolDays !== null && oldestPoolDays >= 30 && liquidityUsd !== null && liquidityUsd >= 100_000
    if (locked >= 90) {
      checks.push({
        id: 'lock',
        level: 'ok',
        title: `Liquidity locked/burned ${pct}`,
        detail: 'The pool creator cannot pull this liquidity out.',
      })
    } else if (locked < 10 && isNew && isSmall) {
      checks.push({
        id: 'lock',
        level: 'danger',
        title: `Only ${pct} of liquidity is locked`,
        detail:
          'New token, small pool and the liquidity is not locked: the pool creator can withdraw it at any moment and leave holders unable to sell. This is the classic rug-pull setup.',
      })
    } else if (deepAndOld) {
      checks.push({
        id: 'lock',
        level: 'ok',
        title: `Liquidity ${pct} locked (normal for an established token)`,
        detail:
          'Not all liquidity is locked, but the token has traded for a long time across deep pools run by many market makers, so one person pulling it is unlikely.',
      })
    } else if (locked < 50) {
      checks.push({
        id: 'lock',
        level: 'warn',
        title: `Only ${pct} of liquidity is locked`,
        detail:
          'Unlocked liquidity can be pulled out of the pool by its creator (a rug pull), after which the token cannot be sold.',
      })
    } else {
      checks.push({
        id: 'lock',
        level: 'warn',
        title: `Liquidity ${pct} locked`,
        detail: 'Most of the liquidity is locked, but the rest can still be withdrawn by the pool creator.',
      })
    }
  }

  // Single whale: the biggest holder that is a person (not a pool, exchange or burn address).
  const whale = (t.topHolders ?? [])
    .filter((h) => h && typeof h.pct === 'number' && isPersonHolder(h))
    .sort((a, b) => b.pct - a.pct)[0]
  if (whale && whale.pct > 15) {
    checks.push({
      id: 'whale',
      level: established ? 'ok' : whale.pct > 30 ? 'danger' : 'warn',
      title: `One wallet holds ${Math.round(whale.pct)}%`,
      detail: established
        ? HOLDERS_NOTE
        : whale.pct > 30
          ? 'A single wallet controls a third of the supply or more. If it sells, the price can collapse.'
          : 'A single wallet holds a large share of the supply and can move the price by selling.',
    })
  }

  if (r.trades && r.trades.count >= 20) {
    const total = r.trades.buyUsd + r.trades.sellUsd
    const sellShare = total > 0 ? r.trades.sellUsd / total : 0
    checks.push({
      id: 'pressure',
      level: sellShare > 0.7 && !established ? 'warn' : 'ok',
      title: `Recent trades: ${Math.round(sellShare * 100)}% of volume is selling`,
      detail:
        sellShare > 0.7 && established
          ? `Sellers dominate recent trades — normal noise for a deep, established market (${money(r.trades.sellUsd)} sold vs ${money(r.trades.buyUsd)} bought in the last ${r.trades.count} trades).`
          : sellShare > 0.7
            ? `In the last ${r.trades.count} trades sellers dominate (${money(r.trades.sellUsd)} sold vs ${money(r.trades.buyUsd)} bought).`
            : `In the last ${r.trades.count} trades: ${money(r.trades.buyUsd)} bought, ${money(r.trades.sellUsd)} sold.`,
    })
  }

  const change = r.pools[0]?.priceChange24 ?? null
  if (change !== null && change < -30) {
    checks.push({
      id: 'dump',
      level: 'warn',
      title: `Price ${change.toFixed(0)}% in 24h`,
      detail: 'A sharp drop in the last day.',
    })
  }

  if (t.gtScore !== null) {
    checks.push({
      id: 'gtscore',
      level: t.gtScore < 25 ? 'warn' : 'ok',
      title: `CoinGecko trust score ${Math.round(t.gtScore)}/100`,
      detail: 'CoinGecko’s own score from pool, transactions, token age, info and holders.',
    })
  }

  const scored: Check[] = checks.map((c) => ({
    ...c,
    penalty: PENALTY[c.level],
    ...(c.level === 'danger' && CRITICAL_IDS.includes(c.id) ? { critical: true } : {}),
  }))
  const rawScore = Math.max(0, Math.min(100, 100 - scored.reduce((s, c) => s + c.penalty, 0)))
  const criticals = scored.filter((c) => c.critical)
  const capped = criticals.length > 0 && rawScore > SCORE_CAP
  const score = criticals.length > 0 ? Math.min(rawScore, SCORE_CAP) : rawScore
  const dangers = scored.filter((c) => c.level === 'danger')
  const label: Verdict['label'] =
    criticals.length > 0 || dangers.length > 0 || score < THRESHOLD_CAREFUL
      ? 'High risk'
      : score < THRESHOLD_OK
        ? 'Be careful'
        : 'Looks OK'
  const level: Level = label === 'High risk' ? 'danger' : label === 'Be careful' ? 'warn' : 'ok'
  const unknownCount = scored.filter((c) => c.level === 'unknown').length
  const provisional = oldestPoolDays !== null && oldestPoolDays < 1 && unknownCount >= 3
  const summary =
    dangers.length > 0
      ? `${criticals.length ? 'Critical: ' : ''}${dangers.length} serious red flag${dangers.length > 1 ? 's' : ''}: ${dangers
          .slice()
          .sort((a, b) => Number(!!b.critical) - Number(!!a.critical))
          .map((d) => d.title.toLowerCase())
          .join('; ')}.`
      : label === 'Be careful'
        ? 'No critical red flags, but some warning signs. Size your position carefully.'
        : 'No red flags found in CoinGecko onchain data. Always do your own research.'

  // Critical flags first, then the most serious.
  const order: Record<Level, number> = { danger: 0, warn: 1, unknown: 2, ok: 3 }
  scored.sort((a, b) => Number(!!b.critical) - Number(!!a.critical) || order[a.level] - order[b.level])

  return {
    score,
    label,
    level,
    summary,
    checks: scored,
    liquidityUsd,
    oldestPoolDays,
    rawScore,
    capped,
    provisional,
    unknownCount,
    established,
  }
}

// Short line that fits a Solana memo; recorded onchain when the user signs.
export function memoFor(r: ScoutReport, v: Verdict): string {
  const sym = (r.token.symbol ?? '?').slice(0, 12)
  return `TokenScout | ${sym} ${r.token.address} | ${v.label} ${v.score}/100 | data: CoinGecko | ${r.fetchedAt.slice(0, 10)}`
}

// Plain-text verdict for the system share sheet.
export function shareTextFor(r: ScoutReport, v: Verdict): string {
  const t = r.token
  const name =
    t.symbol && t.name && t.symbol !== t.name ? `${t.symbol} (${t.name})` : (t.symbol ?? t.name ?? 'Unknown token')
  const flags = v.checks.filter((c) => c.level === 'danger' || c.level === 'warn').slice(0, 3)
  const lines = [`Token Scout verdict: ${name}`, `${v.label} — ${v.score}/100`, '']
  if (flags.length) {
    lines.push('Red flags:')
    for (const f of flags)
      lines.push(
        `• ${f.critical ? 'CRITICAL: ' : ''}${f.title}${f.level === 'danger' && !f.critical ? ' (serious)' : ''}`,
      )
  } else {
    lines.push('No red flags found in onchain data.')
  }
  lines.push('', `Address: ${t.address}`, '', 'Checked with Token Scout — data: CoinGecko')
  return lines.join('\n')
}

export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a
}

// "0%", "<0.1%", "4.2%", "73%"
export function lockPct(p: number): string {
  if (p <= 0) return '0%'
  if (p < 0.1) return '<0.1%'
  return `${p.toFixed(p < 10 ? 1 : 0)}%`
}
