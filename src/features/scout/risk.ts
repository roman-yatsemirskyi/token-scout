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
  // true when a fallback provider answered (CoinGecko Pro unreachable): fewer checks, shown as a banner.
  degraded?: boolean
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
    jupVerified?: boolean | null // verified in Jupiter’s token list
    jupLst?: boolean | null // Jupiter "lst" tag: liquid staking token (mSOL, jitoSOL, bSOL)
    transferHookProgramId?: string | null // only with transferHook: null = no hook program set yet (it can be enabled)
    authoritySource?: 'chain' | 'coingecko' | null // where mintAuthority / freezeAuthority come from
    mintAuthorityAddress?: string | null
    freezeAuthorityAddress?: string | null
    mintAuthorityIsProgram?: boolean | null // the authority is a program address (PDA), not a person's key
    freezeAuthorityIsProgram?: boolean | null
    cgMarketCapUsd?: number | null // CoinGecko market cap from its top-500 list (when the coin is in it)
    sellCheck?: SellCheck | null // Jupiter quote for selling ~$100 of the token (order 17)
    impostorOf?: ImpostorOf | null // copies the ticker of a top CoinGecko coin, different address (order 17)
    oldestPoolCreatedAt?: string | null // ISO date of the token's oldest pool (may be outside the returned pools)
    totalReserveUsd?: number | null // CoinGecko total_reserve_in_usd: liquidity across ALL pools of the token
    linkedHolders?: LinkedHolders | null // top-10 wallets first funded by the same wallet (order 09)
    // Share of the top-10 holder list held by person wallets (pools, curves, program accounts, LP, burn excluded).
    // Used only when CoinGecko has no top10Pct (fresh tokens).
    top10ExPoolsPct?: number | null
    topHoldersSource?: 'coingecko' | 'rpc' | null
  }
  pools: ScoutPool[]
  trades: { pool: string; count: number; buys: number; sells: number; buyUsd: number; sellUsd: number } | null
}

export type TopHolder = { rank: number; address: string; label: string | null; pct: number }

// priceImpactPct is in percent (0.21 = 0.21%); inUsd = the value quoted (~$100), outUsd = USDC you would get back.
export type SellCheck = {
  routable: boolean
  priceImpactPct: number | null
  inUsd?: number | null
  outUsd: number | null
  checkedAt: string
}
export type ImpostorOf = {
  id: string
  name: string
  symbol: string
  realMint: string | null // the real coin's Solana address; null = the real coin has no Solana token
  marketCapRank: number | null
  // coingecko = ticker of a top-500 CoinGecko coin (critical); jupiter = ticker of a Jupiter-verified token with a
  // $1M+ cap, used when no top coin has it (red flag, not critical: the reference is weaker)
  source?: 'coingecko' | 'jupiter'
}
export const SELL_IMPACT_WARN_PCT = 15

// Groups of 2+ top-10 person wallets whose first SOL came from the same wallet (exchange funders excluded).
export type LinkedGroup = { funder: string; wallets: string[]; pct: number }
export type LinkedHolders = {
  groups: LinkedGroup[]
  checked: number // wallets whose first funder was found
  people?: number // person wallets among the top 10
  partial?: boolean // the server ran out of time: not every wallet / funder was checked yet
  excluded?: (LinkedGroup & { reason: string })[]
}

// Linked-holder rules: one funder behind >= 20% of supply or >= 3 top-10 wallets = danger; >= 8% = warn.
export const LINKED_DANGER_PCT = 20
export const LINKED_DANGER_WALLETS = 3
export const LINKED_WARN_PCT = 8

export function linkedLevel(g: LinkedGroup): 'danger' | 'warn' | 'ok' {
  if (g.pct >= LINKED_DANGER_PCT || g.wallets.length >= LINKED_DANGER_WALLETS) return 'danger'
  if (g.pct >= LINKED_WARN_PCT) return 'warn'
  return 'ok'
}

// "3 of the top 10 wallets were funded by the same wallet (abc…xyz), together holding 34%"
export function linkedLine(g: LinkedGroup, topCount: number): string {
  return `${g.wallets.length} of the top ${topCount} wallets were funded by the same wallet (${shortAddress(g.funder)}), together holding ${Math.round(g.pct)}%`
}

// Valid groups, worst first (danger > warn > ok, then by share).
export function linkedGroups(lh: LinkedHolders | null | undefined): LinkedGroup[] {
  if (!lh || !Array.isArray(lh.groups)) return []
  const rank = { danger: 0, warn: 1, ok: 2 }
  return lh.groups
    .filter((g) => g && typeof g.pct === 'number' && Array.isArray(g.wallets) && g.wallets.length >= 2)
    .slice()
    .sort((a, b) => rank[linkedLevel(a)] - rank[linkedLevel(b)] || b.pct - a.pct)
}

// Holders that are not a person: liquidity pools, exchanges, burn/lock contracts.
const NOT_A_WALLET =
  /\bLP\b|pool|raydium|orca|meteora|pump|binance|exchange|burn|lock|bybit|okx|coinbase|kraken|gate\.io|kucoin|jupiter|vault/i

// Known exchange hot wallets: same list as EXCHANGE_WALLETS in server/handler.mjs (the server also labels them
// "exchange"). QA 14: Binance 9WzD…AWWM held 20% of PNUT as "Wallet 3" and showed up as a whale.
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

export function isPersonHolder(h: TopHolder): boolean {
  if (h.address && EXCHANGE_WALLETS.has(h.address)) return false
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

// penalty: optional override for a warning that weighs more than the standard 12 points (still never a red flag).
type RawCheck = Omit<Check, 'penalty' | 'critical'> & { penalty?: number }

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
  established: boolean // see isEstablished(): 90+ days of trading and Jupiter-verified $1M+ / lst / CoinGecko $100M+ cap
}

export const PENALTY: Record<Level, number> = { ok: 0, unknown: 5, warn: 12, danger: 30 }
// A critical flag (active mint, active freeze, honeypot) keeps the score at or below this.
export const SCORE_CAP = 35
// impostor: a copy of a top coin's ticker (order 17) is as bad as a honeypot for the buyer.
export const CRITICAL_IDS = ['mint', 'freeze', 'honeypot', 'impostor']
// Label thresholds: Looks OK >= 75; Be careful 45..74; High risk < 45 or any red flag. Younger than 3 days: at most Be careful.
export const THRESHOLD_OK = 75
export const THRESHOLD_CAREFUL = 45
export const TOO_NEW_DAYS = 3
// "Established token": holder concentration, sell pressure and issuer authorities are informational for it.
export const ESTABLISHED_MIN_DAYS = 90
export const ESTABLISHED_MIN_LIQUIDITY_USD = 1_000_000
// Second way to be established: a CoinGecko-listed coin with a $100M+ market cap and $100K+ on-chain liquidity
// (QA 14: HNT, RENDER are top-100 coins whose DEX liquidity is below $1M). LIBRA-like crashed coins fall below it.
export const ESTABLISHED_MIN_MCAP_USD = 100_000_000
export const ESTABLISHED_MCAP_MIN_LIQUIDITY_USD = 100_000

// Established = 90+ days of trading AND one of: verified on Jupiter with $1M+ liquidity; Jupiter "lst" tag
// (liquid staking token); CoinGecko-listed with a $100M+ market cap and $100K+ liquidity.
// Same rule as quickAssess() in server/handler.mjs.
export function isEstablished(t: ScoutReport['token'], oldestPoolDays: number | null, liquidityUsd: number): boolean {
  if (oldestPoolDays === null || oldestPoolDays < ESTABLISHED_MIN_DAYS) return false
  if (t.jupVerified === true && liquidityUsd >= ESTABLISHED_MIN_LIQUIDITY_USD) return true
  if (t.jupLst === true) return true
  const fin = (x: number | null | undefined) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
  const mcap = Math.max(fin(t.marketCapUsd), fin(t.cgMarketCapUsd))
  return !!t.coingeckoId && mcap >= ESTABLISHED_MIN_MCAP_USD && liquidityUsd >= ESTABLISHED_MCAP_MIN_LIQUIDITY_USD
}
const ISSUER_NOTE =
  'Issuer can mint/freeze — normal for regulated stablecoins like USDC and PYUSD; the risk is the issuer, not a rug pull.'
const HOLDERS_NOTE = 'Large holders exist (treasury, exchange, and vesting wallets are common for established tokens).'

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
  if (n === null || n === undefined) return 'no price'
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

// "Not the real $BONK — …" -> "not the real $BONK — …": lower-case only the first word (unless it is an acronym
// like "CoinGecko"/"SOL"), so tickers, names and addresses keep their case in the one-line summary.
function lowerFirstWord(title: string) {
  const m = /^(\S+)(.*)$/s.exec(title)
  if (!m) return title
  const [, first, rest] = m
  if (first.length > 1 && first.slice(1) !== first.slice(1).toLowerCase()) return title
  return first.charAt(0).toLowerCase() + first.slice(1) + rest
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
  const established = isEstablished(t, oldestPoolDays, liquidityForEstablished)
  // Jupiter could not be asked right now (null) for an old token with $1M+ in its top pools: do not make its issuer
  // controls critical on a provider hiccup (QA 14: RAY / mSOL flipped to "High risk" on a Jupiter 429).
  const jupUnknownBig =
    !established &&
    t.jupVerified === null &&
    oldestPoolDays !== null &&
    oldestPoolDays >= ESTABLISHED_MIN_DAYS &&
    (liquidityUsd ?? 0) >= ESTABLISHED_MIN_LIQUIDITY_USD
  const softAuthority = established || jupUnknownBig
  // Authority held by a program (PDA) on an old Jupiter-verified token: an emission / staking program, not a person
  // who can print at will (QA 14: HNT — Helium's emission program; $38M cap, $285K DEX liquidity).
  const verifiedOld = t.jupVerified === true && oldestPoolDays !== null && oldestPoolDays >= ESTABLISHED_MIN_DAYS
  const softMint = softAuthority || (verifiedOld && t.mintAuthorityIsProgram === true)
  const softFreeze = softAuthority || (verifiedOld && t.freezeAuthorityIsProgram === true)
  const noteFor = (program: boolean) =>
    established
      ? ISSUER_NOTE
      : program && !jupUnknownBig
        ? 'The authority belongs to a program, not a person’s key, on an old Jupiter-verified token (typical for emission or staking programs). The risk is whoever controls that program.'
        : 'Old token with deep liquidity, but its Jupiter verification could not be checked right now: re-check before a large buy.'

  const mint = yesNo(t.mintAuthority)
  checks.push(
    mint === 'yes'
      ? softMint
        ? {
            id: 'mint',
            level: 'warn',
            title: 'Issuer can mint more tokens',
            detail: noteFor(t.mintAuthorityIsProgram === true),
          }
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
            detail: 'Neither the chain nor CoinGecko returned the mint authority right now.',
          },
  )

  const freeze = yesNo(t.freezeAuthority)
  checks.push(
    freeze === 'yes'
      ? softFreeze
        ? {
            id: 'freeze',
            level: 'warn',
            title: 'Issuer can freeze tokens',
            detail: noteFor(t.freezeAuthorityIsProgram === true),
          }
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
            detail: 'Neither the chain nor CoinGecko returned the freeze authority right now.',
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

  // Impostor: the ticker of a top CoinGecko coin on a different address (order 17). Fake $USDC / $JUP / $SKR tokens
  // are the main trap for new users. A Jupiter-verified token with a shared ticker is a warning, not a red flag.
  const imp = t.impostorOf
  if (imp && typeof imp.symbol === 'string' && imp.symbol) {
    const rank =
      typeof imp.marketCapRank === 'number'
        ? ` (#${imp.marketCapRank} by market cap)`
        : imp.source === 'jupiter'
          ? ', a token verified on Jupiter'
          : ''
    const real = imp.realMint
      ? `The real ${imp.name} on Solana is ${shortAddress(imp.realMint)}.`
      : `${imp.name} has no official token on Solana, so any $${imp.symbol} here is someone else’s token.`
    checks.push(
      t.jupVerified === true
        ? {
            id: 'impostor',
            level: 'warn',
            title: `Same ticker as ${imp.name} ($${imp.symbol}), different token`,
            detail: `This token uses the ticker of ${imp.name}${rank} but has a different address. It is verified on Jupiter, so it is probably a separate project — make sure it is the one you want. ${real}`,
          }
        : {
            id: 'impostor',
            level: 'danger',
            title: `Not the real $${imp.symbol} — the real one has a different address`,
            detail: `This token copies the ticker of ${imp.name}${rank}, but its address is different. ${real} Check the address before you buy.`,
          },
    )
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
        // PYUSD: the hook extension is there but no program is set — nothing runs today, the issuer can enable one.
        if (n === 'transferHook' && t.transferHookProgramId === null) {
          checks.push({
            id: 't22-transferHook',
            level: 'warn',
            title: 'Issuer can add a transfer hook',
            detail:
              'Token-2022 transfer hook is configured but no program is set, so transfers run no custom code today. The issuer can enable one later and use it to block transfers.',
          })
          continue
        }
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
  } else if (t.token2022Extensions === null) {
    // The server could not read the mint from the chain (RPC timeout): say so instead of silently dropping the check
    // that catches permanent delegate / transfer hook / pausable traps (QA 14).
    checks.push({
      id: 't22',
      level: 'unknown',
      title: 'Token program check unavailable',
      detail:
        'The token’s onchain settings (Token-2022 extensions that can block or take tokens) could not be read right now. Re-check in a minute.',
    })
  }

  // CoinGecko's top-10 share counts pools too. Fresh tokens have no CoinGecko figure at all, so for them we use the
  // share of person wallets only (top10ExPoolsPct): the pool or bonding curve holding 50-99% of a pump token cannot
  // dump on you, the wallets can. Same thresholds.
  // When the server has the top-10 list it also gives the person-wallet share for CoinGecko-listed holders: pools, LP,
  // program accounts, burn and exchange wallets are taken out (QA 14: MICHI "72.8%" of which 55.6% was the LP).
  const exPoolsNum =
    typeof t.top10ExPoolsPct === 'number' && Number.isFinite(t.top10ExPoolsPct) ? t.top10ExPoolsPct : null
  const exPools = exPoolsNum !== null && (t.top10Pct === null || (t.topHolders?.length ?? 0) > 0) ? exPoolsNum : null
  const exShown = exPools !== null && (t.top10Pct === null || Math.abs(t.top10Pct - exPools) >= 0.5)
  if (t.top10Pct !== null || exPools !== null) {
    const p = exPools ?? t.top10Pct ?? 0
    checks.push({
      id: 'holders',
      level: established ? 'ok' : p > 70 ? 'danger' : p > 45 ? 'warn' : 'ok',
      title: `Top 10 wallets hold ${p.toFixed(1)}%${exShown ? ' (pools excluded)' : ''}`,
      detail:
        (established && p > 45
          ? HOLDERS_NOTE
          : p > 70
            ? 'A few wallets control most of the supply and can crash the price by selling.'
            : p > 45
              ? 'Supply is fairly concentrated; large holders can move the price.'
              : 'Supply is spread across many holders.') +
        (exShown ? ' Liquidity pools, program accounts, burn, and exchange wallets are not counted.' : ''),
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
      // "across N pools": the number matches the pool list the report shows (QA 12 B6: "$431.7K in top pools" next to
      // a list of 3 pools read as a mismatch).
      title: `Liquidity ${money(liquidityUsd)} across ${r.pools.length} pool${r.pools.length === 1 ? '' : 's'}${showTotal ? ` · ${money(totalReserveUsd)} in all pools` : ''}`,
      detail:
        liq < 10_000
          ? 'Very thin liquidity: even a small sale moves the price a lot, and the pool can be drained.'
          : liq < 100_000
            ? 'Moderate liquidity: larger trades will have noticeable price impact.'
            : 'Deep enough liquidity for normal-size trades.',
    })
  }

  // Sell check (order 17): a Jupiter quote for selling ~$100 of the token. Static flags miss honeypots whose pools
  // simply will not buy the token back. No data -> not shown. Without pools the market price behind the $100 is not
  // reliable and "No trading pools found" already says it all, so the check is shown only for tokens with pools.
  const sc = t.sellCheck
  if (sc && typeof sc.routable === 'boolean' && r.pools.length) {
    const impact =
      typeof sc.priceImpactPct === 'number' && Number.isFinite(sc.priceImpactPct) ? sc.priceImpactPct : null
    // What you lose on $100 including fees: catches pools that eat the sale even when the impact estimate says 0.
    const inUsd = typeof sc.inUsd === 'number' && sc.inUsd > 0 ? sc.inUsd : null
    const outUsd = typeof sc.outUsd === 'number' && Number.isFinite(sc.outUsd) ? sc.outUsd : null
    const lossPct = inUsd !== null && outUsd !== null ? Math.max(0, (1 - outUsd / inUsd) * 100) : null
    // Two estimates: Jupiter's price impact and the actual loss (USDC back vs the market value sent). Jupiter reports
    // 100% impact on fresh pump.fun curves while the quote returns $93 of $100, and the market price lags on fast
    // tokens, so the smaller one is used — unless the loss is extreme (>50%, tax-like), then the loss counts.
    const worst =
      lossPct !== null && lossPct > 50
        ? Math.max(impact ?? 0, lossPct)
        : impact !== null && lossPct !== null
          ? Math.min(impact, lossPct)
          : (impact ?? lossPct ?? 0)
    const pctText = (p: number) => (p >= 10 ? `${Math.round(p)}%` : `${Number(p.toFixed(1))}%`)
    if (!sc.routable) {
      // Jupiter indexes brand-new pump.fun tokens with a delay (seen live: no route at minute 5, a route at minute 15),
      // so for a pool under 2 hours old "no route" is a warning, not proof of a honeypot.
      const fresh = oldestPoolDays === null || oldestPoolDays < 2 / 24
      checks.push(
        fresh && !established
          ? {
              id: 'sell',
              level: 'warn',
              title: 'No sell route yet — Jupiter may not have indexed this new token',
              detail:
                'Jupiter found no way to sell this token for USDC. The pool is under 2 hours old and new tokens often appear in Jupiter a few minutes later, but it can also mean the token cannot be sold. Check again before buying.',
            }
          : {
              id: 'sell',
              level: established ? 'warn' : 'danger',
              title: 'No sell route found — you may not be able to sell',
              detail:
                'Jupiter, which routes across all major Solana DEXes, found no way to sell this token for USDC right now. Buying may work while selling does not — the classic honeypot.',
            },
      )
    } else if (worst > SELL_IMPACT_WARN_PCT) {
      checks.push({
        id: 'sell',
        level: established ? 'ok' : 'warn',
        title: `Selling $100 moves the price ${pctText(worst)}`,
        detail: `A $100 sale through Jupiter${outUsd !== null ? ` would return about ${money(outUsd)}` : ''}. Thin pools make it costly to get out, and larger sales lose even more.`,
      })
    } else {
      checks.push({
        id: 'sell',
        level: 'ok',
        title: `Sellable: ${money(inUsd ?? 100)} → ${outUsd !== null ? money(outUsd) : 'quote found'} via Jupiter`,
        detail: `Jupiter found a route to sell $100 of this token for USDC, losing about ${pctText(worst)} to price impact and fees. Checked at the time of this report.`,
      })
    }
  }

  if (oldestPoolDays !== null) {
    checks.push({
      id: 'age',
      // A warning, not a red flag: in the first hours a fair launch and a rug look the same by age, so the other
      // checks decide the label (court 13.12: BEAT scored 58 but showed High risk only because it was 5h old).
      level: oldestPoolDays < 7 ? 'warn' : 'ok',
      title:
        oldestPoolDays < 1
          ? `Trading started ${Math.max(1, Math.round(oldestPoolDays * 24))}h ago`
          : `Trading for ${Math.round(oldestPoolDays)} ${Math.round(oldestPoolDays) === 1 ? 'day' : 'days'}`,
      detail:
        oldestPoolDays < 1
          ? 'Brand-new token: most rug pulls happen in the first hours. Watch the holder, linked-wallet, and liquidity checks below.'
          : oldestPoolDays < 7
            ? 'Very new tokens are where most rug pulls happen.'
            : 'The token has a trading history.',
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
            detail: 'Name, symbol, and logo cannot be changed.',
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
        title: `${pct} of liquidity locked/burned`,
        detail: 'The pool creator cannot pull this liquidity out.',
      })
    } else if (locked < 10 && isNew && isSmall) {
      checks.push({
        id: 'lock',
        level: 'danger',
        title: `Only ${pct} of liquidity is locked`,
        detail:
          'New token, small pool, and the liquidity is not locked: the pool creator can withdraw it at any moment and leave holders unable to sell. This is the classic rug-pull setup.',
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
        title: `${pct} of liquidity locked`,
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

  // Supply parked in a contract that is not a trading pool (vesting, lock, treasury program). It is excluded from the
  // holder concentration above, but it is not gone: when it unlocks it can be sold (court 13.12: TRUMP showed 100/100
  // while one program account held 67.6% and only about a third of the supply was circulating).
  {
    const contractHeld = (t.topHolders ?? [])
      .filter((h) => h && typeof h.pct === 'number' && !EXCHANGE_WALLETS.has(h.address))
      .filter(
        (h) =>
          h.label === 'pool / program account' || /\block|vest|vault|streamflow|escrow|treasury/i.test(h.label ?? ''),
      )
      .reduce((s, h) => s + h.pct, 0)
    const fdv = typeof t.fdvUsd === 'number' && t.fdvUsd > 0 ? t.fdvUsd : null
    // What the trading pools can hold at most: about half of their liquidity is this token.
    const poolImpliedPct =
      fdv && liquidityUsd ? Math.min(100, (Math.max(liquidityUsd, totalReserveUsd ?? 0) / 2 / fdv) * 100) : null
    const circulatingPct =
      fdv && typeof t.marketCapUsd === 'number' && t.marketCapUsd > 0
        ? Math.min(100, (t.marketCapUsd / fdv) * 100)
        : null
    if (contractHeld >= 20 && poolImpliedPct !== null && contractHeld > poolImpliedPct * 3 + 5) {
      // Most of the supply still to come: future selling pressure, worth a "Be careful" on its own.
      const heavy = contractHeld >= 50 && circulatingPct !== null && circulatingPct < 40
      checks.push({
        id: 'unlock',
        level: 'warn',
        penalty: heavy ? PENALTY.warn + 18 : PENALTY.warn,
        title: `${Math.round(contractHeld)}% of supply sits in a contract, not a pool`,
        detail:
          'Most likely locked, vesting, or treasury tokens. They are not counted as holders above, but when they unlock they can be sold into the market.' +
          (circulatingPct !== null && circulatingPct < 60
            ? ` Only about ${Math.round(circulatingPct)}% of the supply is circulating now.`
            : ''),
      })
    }
  }

  // Linked holders: several top wallets funded by one wallet are likely one person (shown only with data).
  const lh = t.linkedHolders
  if (lh && Array.isArray(lh.groups) && typeof lh.checked === 'number' && lh.checked > 0) {
    const topCount = t.topHolders?.length || 10
    const worst = linkedGroups(lh)[0]
    if (!worst) {
      checks.push({
        id: 'linked',
        level: 'ok',
        title: `Top holders are funded independently (${lh.partial && lh.people ? `${lh.checked} of ${lh.people}` : lh.checked} checked)`,
        detail:
          'No two of the checked top-10 wallets got their first SOL from the same wallet (exchanges are ignored).',
      })
    } else {
      // Old Jupiter-verified project: a group that is "danger" only by its wallet count (under 20% together) is
      // usually team / treasury wallets (QA 14: HNT, 6 Helium wallets with 19%) -> warning, not a red flag.
      const lvl0 = linkedLevel(worst)
      const lvl = verifiedOld && lvl0 === 'danger' && worst.pct < LINKED_DANGER_PCT ? 'warn' : lvl0
      checks.push({
        id: 'linked',
        level: established ? 'ok' : lvl,
        title: linkedLine(worst, topCount),
        detail: established
          ? `Information only for an established token: shared funding is common for team, treasury, and market-maker wallets.`
          : lvl === 'ok'
            ? 'A small group of top wallets got their first SOL from one wallet. Probably one owner, but their share is small.'
            : 'These wallets got their first SOL from one wallet, so they are probably one person. Their combined share can be dumped at once, even if each wallet looks small.',
      })
    }
  }

  if (r.trades && r.trades.count >= 20) {
    const total = r.trades.buyUsd + r.trades.sellUsd
    const sellShare = total > 0 ? r.trades.sellUsd / total : 0
    checks.push({
      id: 'pressure',
      level: sellShare > 0.7 && !established ? 'warn' : 'ok',
      title: `Recent trades: ${Math.round(sellShare * 100)}% of volume is sells`,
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
      detail: 'CoinGecko’s own score based on pool data, transactions, token age, token info, and holders.',
    })
  }

  const scored: Check[] = checks.map((c) => ({
    ...c,
    penalty: c.penalty ?? PENALTY[c.level],
    ...(c.level === 'danger' &&
    CRITICAL_IDS.includes(c.id) &&
    !(c.id === 'impostor' && t.impostorOf?.source === 'jupiter')
      ? { critical: true }
      : {}),
  }))
  const rawScore = Math.max(0, Math.min(100, 100 - scored.reduce((s, c) => s + c.penalty, 0)))
  const criticals = scored.filter((c) => c.critical)
  const capped = criticals.length > 0 && rawScore > SCORE_CAP
  const score = criticals.length > 0 ? Math.min(rawScore, SCORE_CAP) : rawScore
  const dangers = scored.filter((c) => c.level === 'danger')
  // A token trading for less than TOO_NEW_DAYS is never "Looks OK", even without red flags (court 14.12, judge 5:
  // BRUME, 12h old, got a green 76). Most rug pulls happen in the first days; the score itself is not changed.
  const tooNew = oldestPoolDays !== null && oldestPoolDays < TOO_NEW_DAYS
  const label: Verdict['label'] =
    criticals.length > 0 || dangers.length > 0 || score < THRESHOLD_CAREFUL
      ? 'High risk'
      : score < THRESHOLD_OK || tooNew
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
          .map((d) => (d.id === 'linked' ? d.title : lowerFirstWord(d.title))) // keep tickers, addresses and names as written
          .join('; ')}.`
      : label === 'Be careful' && tooNew && score >= THRESHOLD_OK
        ? `Too new to call safe: trading started ${oldestPoolDays! < 1 ? `${Math.max(1, Math.round(oldestPoolDays! * 24))}h` : `${Math.round(oldestPoolDays! * 10) / 10} days`} ago. No red flags yet, but most rug pulls happen in the first days.`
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
