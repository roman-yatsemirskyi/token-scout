// Turns raw CoinGecko onchain data into a plain-language risk report.
// Pure functions, no React: easy to test (see scripts/test-risk.mjs).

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

export type Check = { id: string; level: Level; title: string; detail: string }

export type Verdict = {
  score: number // 0..100, higher = safer
  label: 'Looks OK' | 'Be careful' | 'High risk'
  level: Level
  summary: string
  checks: Check[]
  liquidityUsd: number | null
  oldestPoolDays: number | null
}

const PENALTY: Record<Level, number> = { ok: 0, unknown: 5, warn: 12, danger: 30 }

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
  const checks: Check[] = []

  const mint = yesNo(t.mintAuthority)
  checks.push(
    mint === 'yes'
      ? {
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
      ? {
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

  if (t.top10Pct !== null) {
    const p = t.top10Pct
    checks.push({
      id: 'holders',
      level: p > 70 ? 'danger' : p > 45 ? 'warn' : 'ok',
      title: `Top 10 wallets hold ${p.toFixed(1)}%`,
      detail:
        p > 70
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

  const liquidityUsd = r.pools.length ? r.pools.reduce((s, p) => s + (p.liquidityUsd ?? 0), 0) : null
  if (liquidityUsd === null) {
    checks.push({
      id: 'liquidity',
      level: 'danger',
      title: 'No trading pools found',
      detail: 'CoinGecko sees no liquidity pools, so you may not be able to sell at all.',
    })
  } else {
    checks.push({
      id: 'liquidity',
      level: liquidityUsd < 10_000 ? 'danger' : liquidityUsd < 100_000 ? 'warn' : 'ok',
      title: `Liquidity ${money(liquidityUsd)} in top pools`,
      detail:
        liquidityUsd < 10_000
          ? 'Very thin liquidity: even a small sale moves the price a lot, and the pool can be drained.'
          : liquidityUsd < 100_000
            ? 'Moderate liquidity: larger trades will have noticeable price impact.'
            : 'Deep enough liquidity for normal-size trades.',
    })
  }

  const created = r.pools.map((p) => (p.createdAt ? Date.parse(p.createdAt) : NaN)).filter((x) => Number.isFinite(x))
  const oldestPoolDays = created.length ? (now.getTime() - Math.min(...created)) / 86_400_000 : null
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

  // Locked liquidity (deepest pool). Unlocked liquidity can be pulled by whoever added it.
  const locked =
    typeof t.lockedLiquidityPct === 'number' && Number.isFinite(t.lockedLiquidityPct) ? t.lockedLiquidityPct : null
  if (locked !== null) {
    const pct = lockPct(locked)
    const isNew = oldestPoolDays === null || oldestPoolDays < 7
    const isSmall = liquidityUsd === null || liquidityUsd < 100_000
    // Long-trading tokens with deep liquidity usually sit in many market-maker pools that are never "locked".
    const established =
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
    } else if (established) {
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
      level: whale.pct > 30 ? 'danger' : 'warn',
      title: `One wallet holds ${Math.round(whale.pct)}%`,
      detail:
        whale.pct > 30
          ? 'A single wallet controls a third of the supply or more. If it sells, the price can collapse.'
          : 'A single wallet holds a large share of the supply and can move the price by selling.',
    })
  }

  if (r.trades && r.trades.count >= 20) {
    const total = r.trades.buyUsd + r.trades.sellUsd
    const sellShare = total > 0 ? r.trades.sellUsd / total : 0
    checks.push({
      id: 'pressure',
      level: sellShare > 0.7 ? 'warn' : 'ok',
      title: `Recent trades: ${Math.round(sellShare * 100)}% of volume is selling`,
      detail:
        sellShare > 0.7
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

  const score = Math.max(0, Math.min(100, 100 - checks.reduce((s, c) => s + PENALTY[c.level], 0)))
  const dangers = checks.filter((c) => c.level === 'danger')
  const label: Verdict['label'] =
    dangers.length > 0 || score < 45 ? 'High risk' : score < 75 ? 'Be careful' : 'Looks OK'
  const level: Level = label === 'High risk' ? 'danger' : label === 'Be careful' ? 'warn' : 'ok'
  const summary =
    dangers.length > 0
      ? `${dangers.length} serious red flag${dangers.length > 1 ? 's' : ''}: ${dangers.map((d) => d.title.toLowerCase()).join('; ')}.`
      : label === 'Be careful'
        ? 'No critical red flags, but some warning signs. Size your position carefully.'
        : 'No red flags found in CoinGecko onchain data. Always do your own research.'

  // Most serious first.
  const order: Record<Level, number> = { danger: 0, warn: 1, unknown: 2, ok: 3 }
  checks.sort((a, b) => order[a.level] - order[b.level])

  return { score, label, level, summary, checks, liquidityUsd, oldestPoolDays }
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
    for (const f of flags) lines.push(`• ${f.title}${f.level === 'danger' ? ' (serious)' : ''}`)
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
