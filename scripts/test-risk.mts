// Usage: node --experimental-strip-types scripts/test-risk.mts [<mint>...]
//   No mints: runs the acceptance suite (live BONK + JUP through the proxy, then synthetic cases).
//   With mints: prints the verdict for each one.
// SCOUT_API=http://localhost:8787 to test a local proxy. LOCK=0 forces lockedLiquidityPct (stress test of the lock check).
import { assess, memoFor, shareTextFor, type ScoutReport, type Verdict } from '../src/features/scout/risk.ts'
// @ts-ignore plain JS module of the proxy (order 17): pure parts of the sell / impostor checks
import { normSymbol, impostorCandidate, jupiterImpostor, sellQuote, PINNED } from '../server/guards.mjs'
// @ts-ignore plain JS module of the proxy: pool spam rules
import { isSuspiciousPool } from '../server/handler.mjs'

const api = (process.env.SCOUT_API ?? 'https://token-scout-proxy.vercel.app').replace(/\/$/, '')
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const PYUSD = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

function print(name: string, r: ScoutReport, v: Verdict) {
  console.log(
    `\n== ${name} -> ${v.label} ${v.score}/100 (raw ${v.rawScore}${v.capped ? ', CAPPED' : ''}${v.provisional ? ', PROVISIONAL' : ''})`,
  )
  console.log(`   ${v.summary}`)
  console.log(
    `   lockedLiquidityPct=${r.token.lockedLiquidityPct} topHolders=${r.token.topHolders?.length ?? 'missing'} ` +
      `token2022Extensions=${JSON.stringify(r.token.token2022Extensions)} metadataMutable=${r.token.metadataMutable} jupVerified=${r.token.jupVerified} ` +
      `oldestPoolCreatedAt=${r.token.oldestPoolCreatedAt} totalReserveUsd=${r.token.totalReserveUsd} pools=${r.pools.length} age=${v.oldestPoolDays === null ? 'n/a' : v.oldestPoolDays.toFixed(1) + 'd'} established=${v.established}`,
  )
  for (const c of v.checks) console.log(`   [${c.level}] ${c.critical ? 'CRITICAL ' : ''}${c.title}  (−${c.penalty})`)
  console.log('   memo:', memoFor(r, v), `(${memoFor(r, v).length} chars)`)
}

async function live(a: string): Promise<{ r: ScoutReport; v: Verdict } | null> {
  const r = await (await fetch(`${api}/api/token?address=${a}`)).json()
  if (r.error) {
    console.log(a, 'ERROR', r.error)
    return null
  }
  if (process.env.LOCK !== undefined) r.token.lockedLiquidityPct = Number(process.env.LOCK)
  const v = assess(r)
  print(`${r.token.name} (${r.token.symbol})`, r, v)
  return { r, v }
}

// ---- synthetic data ----
const NOW = new Date('2026-12-12T12:00:00Z')
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString()

function perfect(over: Partial<ScoutReport['token']> = {}, poolAgeHours = 24 * 400): ScoutReport {
  return {
    source: 'synthetic',
    fetchedAt: NOW.toISOString(),
    token: {
      address: 'So11111111111111111111111111111111111111112',
      name: 'Synthetic',
      symbol: 'SYN',
      image: null,
      coingeckoId: null,
      priceUsd: 1,
      fdvUsd: 1e8,
      marketCapUsd: 1e8,
      gtScore: 90,
      gtVerified: true,
      mintAuthority: 'no',
      freezeAuthority: 'no',
      isHoneypot: 'no',
      holdersCount: 100_000,
      top10Pct: 20,
      devHoldingPct: 0,
      websites: [],
      twitter: null,
      lockedLiquidityPct: 100,
      topHolders: [],
      ...over,
    },
    pools: [
      {
        address: 'pool1',
        name: 'SYN / SOL',
        dex: 'raydium',
        liquidityUsd: 5e6,
        createdAt: hoursAgo(poolAgeHours),
        buys24: 1000,
        sells24: 900,
        volume24: 1e6,
        priceChange24: 1,
      },
    ],
    trades: null,
  }
}

const FUNDER = 'Fund3r1111111111111111111111111111111111xyz'
const W = (i: number) => `Wallet${i}111111111111111111111111111111111111`.slice(0, 44)
const tenHolders = Array.from({ length: 10 }, (_, i) => ({ rank: i + 1, address: W(i + 1), label: null, pct: 12 - i }))

let failed = 0
function expect(name: string, ok: boolean, info = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `  — ${info}` : ''}`)
  if (!ok) failed++
}

const args = process.argv.slice(2)
if (args.length) {
  for (const a of args) await live(a)
} else {
  console.log(`proxy: ${api}`)
  const bonk = await live(BONK)
  const jup = await live(JUP)
  const pyusd = await live(PYUSD)
  const usdc = await live(USDC)

  const syn: Record<string, ScoutReport> = {
    perfect: perfect(),
    mintActive: perfect({ mintAuthority: 'yes' }),
    fresh3h: perfect(
      {
        mintAuthority: null,
        freezeAuthority: null,
        isHoneypot: null,
        top10Pct: null,
        gtScore: null,
        lockedLiquidityPct: null,
      },
      3,
    ),
    transferHook: perfect({ token2022Extensions: ['transferHook', 'metadataPointer', 'tokenMetadata'] }),
    pyusdLike: perfect({
      token2022Extensions: ['permanentDelegate', 'pausableConfig', 'transferFeeConfig', 'mintCloseAuthority'],
      transferFeeBps: 0,
    }),
    transferHookVerified: perfect({ token2022Extensions: ['transferHook'], jupVerified: true }),
    frozenDefaultVerified: perfect({
      token2022Extensions: ['defaultAccountState'],
      defaultAccountState: 'frozen',
      jupVerified: true,
    }),
    fee250: perfect({ token2022Extensions: ['transferFeeConfig'], transferFeeBps: 250 }),
    frozenDefault: perfect({ token2022Extensions: ['defaultAccountState'], defaultAccountState: 'frozen' }),
    splClassic: perfect({ token2022Extensions: [], metadataMutable: true, jupVerified: true }),
    mutableYoung: perfect({ metadataMutable: true, jupVerified: false }, 24 * 5),
    mutableYoungVerified: perfect({ metadataMutable: true, jupVerified: true }, 24 * 5),
    nullFields: perfect({ token2022Extensions: null, metadataMutable: null, jupVerified: null }),
    // Established = Jupiter verified + 90+ days + $1M+ liquidity (perfect() has 400 days and $5M).
    estAuthorities: perfect({
      jupVerified: true,
      mintAuthority: 'yes',
      freezeAuthority: 'yes',
      top10Pct: 85,
      topHolders: [{ rank: 1, address: 'Treasury1111111111111111111111111111111111', label: null, pct: 56 }],
    }),
    estPressure: {
      ...perfect({ jupVerified: true }),
      trades: { pool: 'pool1', count: 100, buys: 20, sells: 80, buyUsd: 20_000, sellUsd: 80_000 },
    },
    estHoneypot: perfect({ jupVerified: true, isHoneypot: 'yes' }),
    verifiedYoungMint: perfect({ jupVerified: true, mintAuthority: 'yes', top10Pct: 85 }, 24 * 5),
    verifiedSmallMint: {
      ...perfect({ jupVerified: true, mintAuthority: 'yes' }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 500_000 }],
    },
    unverifiedConcentrated: perfect({ top10Pct: 85 }),
    // Returned pools are 5 days old, but the server says the oldest pool is 400 days old.
    oldestFromServer: perfect(
      { jupVerified: true, mintAuthority: 'yes', freezeAuthority: 'yes', oldestPoolCreatedAt: hoursAgo(24 * 400) },
      24 * 5,
    ),
    // Server date is newer than a returned pool: the older pool wins.
    oldestFromPools: perfect({ oldestPoolCreatedAt: hoursAgo(24 * 2) }, 24 * 400),
    oldestNull: perfect({ oldestPoolCreatedAt: null }, 24 * 5),
    // Top pools $455K, all pools $1.27M (BONK-like): established through totalReserveUsd.
    totalReserveVerified: {
      ...perfect({ jupVerified: true, totalReserveUsd: 1_270_000 }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 455_000 }],
      trades: { pool: 'pool1', count: 100, buys: 27, sells: 73, buyUsd: 27_000, sellUsd: 73_000 },
    },
    // Linked holders (order 09): top-10 wallets first funded by the same wallet.
    linkedDangerPct: perfect({
      topHolders: tenHolders,
      linkedHolders: { groups: [{ funder: FUNDER, wallets: [W(1), W(2)], pct: 24 }], checked: 8 },
    }),
    linkedDangerCount: perfect({
      topHolders: tenHolders,
      linkedHolders: { groups: [{ funder: FUNDER, wallets: [W(5), W(6), W(7)], pct: 6 }], checked: 9 },
    }),
    linkedWarn: perfect({
      topHolders: tenHolders,
      linkedHolders: { groups: [{ funder: FUNDER, wallets: [W(3), W(4)], pct: 9.5 }], checked: 7 },
    }),
    linkedSmall: perfect({
      topHolders: tenHolders,
      linkedHolders: { groups: [{ funder: FUNDER, wallets: [W(8), W(9)], pct: 3 }], checked: 7 },
    }),
    linkedOk: perfect({ topHolders: tenHolders, linkedHolders: { groups: [], checked: 6 } }),
    linkedNull: perfect({ topHolders: tenHolders, linkedHolders: null }),
    linkedPartial: perfect({
      topHolders: tenHolders,
      linkedHolders: { groups: [], checked: 4, people: 9, partial: true },
    }),
    // Fresh token: no CoinGecko top10Pct, server share of person wallets (pools excluded).
    exPoolsHigh: perfect({ top10Pct: null, top10ExPoolsPct: 80 }),
    exPoolsLow: perfect({ top10Pct: null, top10ExPoolsPct: 12.5 }),
    exPoolsIgnoredWithCg: perfect({ top10Pct: 20, top10ExPoolsPct: 90 }),
    // Pool labelled "LP" by CoinGecko (Punch): not a person, so no whale flag.
    lpLabel: perfect({ topHolders: [{ rank: 1, address: W(1), label: 'LP', pct: 69 }, ...tenHolders.slice(1)] }),
    linkedNoneChecked: perfect({ topHolders: tenHolders, linkedHolders: { groups: [], checked: 0 } }),
    linkedEstablished: perfect({
      jupVerified: true,
      topHolders: tenHolders,
      linkedHolders: { groups: [{ funder: FUNDER, wallets: [W(1), W(2), W(3)], pct: 34 }], checked: 8 },
    }),
    // ---- QA 14 fixes ----
    // Jupiter could not be asked (null): old token, $5M liquidity, mint active -> warn, not critical.
    jupNullOldBig: perfect({ jupVerified: null, mintAuthority: 'yes', freezeAuthority: 'yes' }),
    // Same, but young: stays critical.
    jupNullYoung: perfect({ jupVerified: null, mintAuthority: 'yes' }, 24 * 20),
    // Same, old but small liquidity: stays critical.
    jupNullOldSmall: {
      ...perfect({ jupVerified: null, mintAuthority: 'yes' }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 300_000 }],
    },
    // HNT / RENDER-like: CoinGecko-listed, $500M market cap, $300K DEX liquidity, 400 days, not Jupiter-verified.
    mcapEstablished: {
      ...perfect({
        coingeckoId: 'helium',
        marketCapUsd: 5e8,
        jupVerified: false,
        mintAuthority: 'yes',
        freezeAuthority: 'yes',
        top10Pct: 85,
      }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 300_000 }],
    },
    // Market cap without a CoinGecko id (FDV-like number) -> not established.
    mcapNoId: {
      ...perfect({ coingeckoId: null, marketCapUsd: 5e8, mintAuthority: 'yes' }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 300_000 }],
    },
    // LIBRA-like: CoinGecko-listed, $150M cap, but only $3K liquidity -> not established.
    mcapThinLiq: {
      ...perfect({ coingeckoId: 'libra-x', marketCapUsd: 1.5e8, top10Pct: 98 }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 3_000 }],
    },
    // mcap path needs 90 days too.
    mcapYoung: perfect({ coingeckoId: 'newcoin', marketCapUsd: 5e8, mintAuthority: 'yes' }, 24 * 30),
    // bSOL-like: Jupiter lst tag, $600K liquidity, mint authority (stake pool PDA), top10 93%.
    lstEstablished: {
      ...perfect({ jupVerified: true, jupLst: true, mintAuthority: 'yes', top10Pct: 93.5 }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 600_000 }],
    },
    // MICHI-like: CoinGecko top10 72.8%, but 55.6% of it is the LP; server person share 17.2%.
    michiLike: perfect({
      top10Pct: 72.8,
      top10ExPoolsPct: 17.2,
      topHolders: [
        { rank: 1, address: W(1), label: 'LP', pct: 55.6 },
        ...tenHolders.slice(1, 4).map((h) => ({ ...h, pct: 5.7 })),
      ],
    }),
    // PNUT-like: Binance hot wallet with 20% under a neutral label -> not a whale.
    exchangeWhale: perfect({
      topHolders: [
        { rank: 1, address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', label: 'Wallet 3', pct: 20 },
        ...tenHolders.slice(1),
      ],
    }),
    // A real person wallet with 20% still is a whale (warn).
    personWhale: perfect({
      topHolders: [{ rank: 1, address: W(1), label: 'Wallet 3', pct: 20 }, ...tenHolders.slice(1)],
    }),
    // PYUSD-like: transferHook extension with no program set -> warn "can add", not "runs the creator's program".
    hookNoProgram: perfect({ token2022Extensions: ['transferHook'], transferHookProgramId: null }),
    hookWithProgram: perfect({
      token2022Extensions: ['transferHook'],
      transferHookProgramId: 'Hook111111111111111111111111111111111111111',
    }),
    // Chain says revoked (server already turned 1111… into "no"): no critical.
    chainRevoked: perfect({ mintAuthority: 'no', authoritySource: 'chain' }),
    // HNT-like: Jupiter verified, 400 days, $300K liquidity, mint authority held by a program (PDA).
    pdaMint: {
      ...perfect({ jupVerified: true, mintAuthority: 'yes', mintAuthorityIsProgram: true }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 300_000 }],
    },
    // Same but the authority is a person's key: stays critical.
    keyMint: {
      ...perfect({ jupVerified: true, mintAuthority: 'yes', mintAuthorityIsProgram: false }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 300_000 }],
    },
    // HNT-like linked group: 6 wallets, 19% on an old Jupiter-verified token -> warn; 24% stays danger.
    linkedVerifiedOld: {
      ...perfect({
        jupVerified: true,
        topHolders: tenHolders,
        linkedHolders: {
          groups: [{ funder: FUNDER, wallets: [W(1), W(2), W(3), W(4), W(5), W(6)], pct: 19 }],
          checked: 8,
        },
      }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 300_000 }],
    },
    linkedVerifiedOldBig: {
      ...perfect({
        jupVerified: true,
        topHolders: tenHolders,
        linkedHolders: { groups: [{ funder: FUNDER, wallets: [W(1), W(2)], pct: 24 }], checked: 8 },
      }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 300_000 }],
    },
    // ---- order 17: sell check ----
    sellNone: perfect({
      sellCheck: { routable: false, priceImpactPct: null, inUsd: 100, outUsd: null, checkedAt: NOW.toISOString() },
    }),
    sellNoneNoPools: {
      ...perfect({
        sellCheck: { routable: false, priceImpactPct: null, inUsd: 100, outUsd: null, checkedAt: NOW.toISOString() },
      }),
      pools: [],
    },
    sellHigh: perfect({
      sellCheck: { routable: true, priceImpactPct: 23.4, inUsd: 100, outUsd: 75.1, checkedAt: NOW.toISOString() },
    }),
    sellOk: perfect({
      sellCheck: { routable: true, priceImpactPct: 0.21, inUsd: 100, outUsd: 99.65, checkedAt: NOW.toISOString() },
    }),
    // Impact estimate 0 but the sale returns $30 of $100: tax-like loss counts (>50%).
    sellTax: perfect({
      sellCheck: { routable: true, priceImpactPct: 0, inUsd: 100, outUsd: 30, checkedAt: NOW.toISOString() },
    }),
    // Loss 20% with impact 1%: market price may lag, not counted.
    sellLag: perfect({
      sellCheck: { routable: true, priceImpactPct: 1, inUsd: 100, outUsd: 80, checkedAt: NOW.toISOString() },
    }),
    sellNull: perfect({ sellCheck: null }),
    // pump.fun curve: Jupiter says 100% impact, the quote returns $93.24 of $100 -> ok (7% real loss).
    sellBogusImpact: perfect({
      sellCheck: { routable: true, priceImpactPct: 100, inUsd: 100, outUsd: 93.24, checkedAt: NOW.toISOString() },
    }),
    // No route on a 1-hour-old pool: Jupiter may not have indexed it yet -> warn.
    sellNoneFresh: perfect(
      { sellCheck: { routable: false, priceImpactPct: null, inUsd: 100, outUsd: null, checkedAt: NOW.toISOString() } },
      1,
    ),
    sellNoneEstablished: perfect({
      jupVerified: true,
      sellCheck: { routable: false, priceImpactPct: null, inUsd: 100, outUsd: null, checkedAt: NOW.toISOString() },
    }),
    sellHighEstablished: perfect({
      jupVerified: true,
      sellCheck: { routable: true, priceImpactPct: 40, inUsd: 100, outUsd: 60, checkedAt: NOW.toISOString() },
    }),
    // ---- order 17: impostor ----
    impostorUsdc: perfect({
      symbol: 'USDC',
      impostorOf: {
        id: 'usd-coin',
        name: 'USDC',
        symbol: 'USDC',
        realMint: USDC,
        marketCapRank: 4,
        source: 'coingecko',
      },
    }),
    impostorNoSolana: perfect({
      symbol: 'PREDICT',
      impostorOf: {
        id: 'predict-fun',
        name: 'Predict.fun',
        symbol: 'PREDICT',
        realMint: null,
        marketCapRank: 187,
        source: 'coingecko',
      },
    }),
    impostorJupiter: perfect({
      symbol: 'PUNCH',
      impostorOf: {
        id: 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump',
        name: 'Punch',
        symbol: 'PUNCH',
        realMint: 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump',
        marketCapRank: null,
        source: 'jupiter',
      },
    }),
    impostorVerified: perfect({
      jupVerified: true,
      impostorOf: { id: 'goat', name: 'Goat', symbol: 'GOAT', realMint: null, marketCapRank: 300, source: 'coingecko' },
    }),
    impostorNo: perfect({ impostorOf: null }),
    // Court 14.12, judge 5: a clean token trading for 12h (or 2.5 days) is "too new to call safe", never Looks OK.
    young12h: perfect({}, 12),
    young60h: perfect({}, 60),
    old4d: perfect({}, 96),
    // Unverified spam: tiny top pool, inflated total reserve -> still judged by the top pool.
    totalReserveSpam: {
      ...perfect({ totalReserveUsd: 50_000_000 }),
      pools: [{ ...perfect().pools[0], liquidityUsd: 5_000 }],
    },
  }
  const v: Record<string, Verdict> = {}
  for (const [k, r] of Object.entries(syn)) {
    v[k] = assess(r, NOW)
    print(`synthetic ${k}`, r, v[k])
  }
  const ids = (x: Verdict) => x.checks.map((c) => c.id)
  const has = (x: Verdict, id: string, level: string) => x.checks.some((c) => c.id === id && c.level === level)

  console.log('\n==== acceptance ====')
  expect(
    'BONK >= 90 Looks OK',
    !!bonk && bonk.v.score >= 90 && bonk.v.label === 'Looks OK',
    bonk ? `${bonk.v.label} ${bonk.v.score}` : 'no data',
  )
  expect(
    'JUP Looks OK (established)',
    !!jup && jup.v.label === 'Looks OK' && jup.v.established,
    jup ? `${jup.v.label} ${jup.v.score}, established=${jup.v.established}` : 'no data',
  )
  expect(
    'USDC Looks OK (established, mint/freeze warn)',
    !!usdc && usdc.v.label === 'Looks OK' && usdc.v.established,
    usdc ? `${usdc.v.label} ${usdc.v.score}, established=${usdc.v.established}` : 'no data',
  )
  expect(
    'perfect = 100 Looks OK',
    v.perfect.score === 100 && v.perfect.label === 'Looks OK',
    `${v.perfect.label} ${v.perfect.score}`,
  )
  expect(
    'perfect but mint active -> <= 35 High risk, capped, CRITICAL first',
    v.mintActive.score <= 35 &&
      v.mintActive.label === 'High risk' &&
      v.mintActive.capped &&
      v.mintActive.checks[0].id === 'mint' &&
      v.mintActive.checks[0].critical === true,
    `${v.mintActive.label} ${v.mintActive.score} (raw ${v.mintActive.rawScore})`,
  )
  expect(
    'share text marks CRITICAL',
    shareTextFor(syn.mintActive, v.mintActive).includes('CRITICAL: Creator can print more tokens'),
  )
  expect(
    'age 3h + little data -> provisional',
    v.fresh3h.provisional,
    `unknown=${v.fresh3h.unknownCount}, ${v.fresh3h.label} ${v.fresh3h.score}`,
  )
  // Judges' remark 13.12: age alone must not make every fresh pool High risk. It is a warning; red flags decide.
  expect('age < 24h is a warning, not a red flag', has(v.fresh3h, 'age', 'warn') && v.fresh3h.label !== 'High risk')
  expect('perfect old token is not provisional', !v.perfect.provisional)
  expect(
    'transferHook -> danger, High risk',
    has(v.transferHook, 't22-transferHook', 'danger') && v.transferHook.label === 'High risk',
    `${v.transferHook.label} ${v.transferHook.score}`,
  )
  expect(
    'transferHook + Jupiter verified -> warn, not High risk',
    has(v.transferHookVerified, 't22-transferHook', 'warn') && v.transferHookVerified.label !== 'High risk',
    `${v.transferHookVerified.label} ${v.transferHookVerified.score}`,
  )
  expect(
    'defaultAccountState frozen + Jupiter verified -> warn',
    has(v.frozenDefaultVerified, 't22-defaultAccountState', 'warn'),
  )
  expect(
    'PYUSD (live): permanentDelegate + transferHook shown as warn, fee 0% ok, no Token-2022 red flag',
    !!pyusd &&
      has(pyusd.v, 't22-permanentDelegate', 'warn') &&
      has(pyusd.v, 't22-transferHook', 'warn') &&
      !pyusd.v.checks.some((c) => c.id.startsWith('t22') && c.level === 'danger') &&
      !pyusd.v.checks.some((c) => c.id === 't22-transferFee' && c.level !== 'ok'),
    pyusd ? `${pyusd.v.label} ${pyusd.v.score}` : 'no data',
  )
  expect(
    'PYUSD (live): not High risk',
    !!pyusd && pyusd.v.label !== 'High risk',
    pyusd
      ? `${pyusd.v.label} ${pyusd.v.score}; red flags: ${pyusd.v.checks
          .filter((c) => c.level === 'danger')
          .map((c) => c.title)
          .join('; ')}`
      : 'no data',
  )
  expect(
    'BONK (live): mutable metadata, verified, old -> ok (or field absent)',
    !!bonk && (bonk.r.token.metadataMutable !== true || has(bonk.v, 'metadata', 'ok')),
  )
  expect(
    'transferHook is not critical (no cap)',
    !v.transferHook.capped && !v.transferHook.checks.some((c) => c.critical),
  )
  expect(
    'pausableConfig + permanentDelegate -> danger',
    has(v.pyusdLike, 't22-pausable', 'danger') && has(v.pyusdLike, 't22-permanentDelegate', 'danger'),
  )
  expect('transfer fee 0% -> ok', has(v.pyusdLike, 't22-transferFee', 'ok'))
  expect(
    'transfer fee 2.5% -> warn with %',
    v.fee250.checks.some((c) => c.id === 't22-transferFee' && c.level === 'warn' && c.title.includes('2.5%')),
  )
  expect('defaultAccountState frozen -> danger', has(v.frozenDefault, 't22-defaultAccountState', 'danger'))
  expect(
    'classic SPL + Jupiter verified -> ok rows, score 100',
    v.splClassic.score === 100 && ids(v.splClassic).includes('t22') && ids(v.splClassic).includes('jupiter'),
  )
  expect('mutable metadata on old token -> ok', has(v.splClassic, 'metadata', 'ok'))
  expect('mutable metadata, young, unverified -> warn', has(v.mutableYoung, 'metadata', 'warn'))
  expect('mutable metadata, young, Jupiter verified -> ok', has(v.mutableYoungVerified, 'metadata', 'ok'))
  expect(
    'null new fields -> only "Token program check unavailable" (unknown, -5), no metadata/jupiter rows',
    v.nullFields.score === 95 &&
      has(v.nullFields, 't22', 'unknown') &&
      !ids(v.nullFields).some((id) => /^t22-|metadata|jupiter/.test(id)),
    `${v.nullFields.label} ${v.nullFields.score}`,
  )
  expect('missing new fields -> no new checks', !ids(v.perfect).some((id) => /^t22|metadata|jupiter/.test(id)))
  expect(
    'established: mint/freeze active -> warn, no cap; holders/whale ok with numbers',
    v.estAuthorities.established &&
      has(v.estAuthorities, 'mint', 'warn') &&
      has(v.estAuthorities, 'freeze', 'warn') &&
      !v.estAuthorities.capped &&
      !v.estAuthorities.checks.some((c) => c.critical) &&
      has(v.estAuthorities, 'holders', 'ok') &&
      has(v.estAuthorities, 'whale', 'ok') &&
      v.estAuthorities.checks.some((c) => c.id === 'holders' && c.title.includes('85.0%')),
    `${v.estAuthorities.label} ${v.estAuthorities.score}`,
  )
  expect(
    'established: sellers dominate -> ok, no penalty',
    v.estPressure.established && has(v.estPressure, 'pressure', 'ok') && v.estPressure.score === 100,
  )
  expect(
    'established: honeypot stays danger, CRITICAL, <= 35',
    has(v.estHoneypot, 'honeypot', 'danger') && v.estHoneypot.score <= 35 && v.estHoneypot.label === 'High risk',
    `${v.estHoneypot.label} ${v.estHoneypot.score}`,
  )
  expect(
    'verified but 5 days: rules NOT softened (mint CRITICAL, <= 35, holders danger)',
    !v.verifiedYoungMint.established &&
      v.verifiedYoungMint.checks.some((c) => c.id === 'mint' && c.critical) &&
      v.verifiedYoungMint.score <= 35 &&
      v.verifiedYoungMint.label === 'High risk' &&
      has(v.verifiedYoungMint, 'holders', 'danger'),
    `${v.verifiedYoungMint.label} ${v.verifiedYoungMint.score}`,
  )
  expect(
    'verified, old, but $500K liquidity: rules NOT softened',
    !v.verifiedSmallMint.established && v.verifiedSmallMint.score <= 35,
    `${v.verifiedSmallMint.label} ${v.verifiedSmallMint.score}`,
  )
  expect(
    'not verified, old, concentrated: holders danger as before',
    !v.unverifiedConcentrated.established && has(v.unverifiedConcentrated, 'holders', 'danger'),
  )
  expect(
    'age = min(oldestPoolCreatedAt, pools): server date used, established',
    Math.round(v.oldestFromServer.oldestPoolDays ?? 0) === 400 &&
      v.oldestFromServer.established &&
      has(v.oldestFromServer, 'mint', 'warn') &&
      has(v.oldestFromServer, 'age', 'ok'),
    `age ${v.oldestFromServer.oldestPoolDays?.toFixed(1)}d, ${v.oldestFromServer.label} ${v.oldestFromServer.score}`,
  )
  expect(
    'age = min(...): older returned pool wins over newer server date',
    Math.round(v.oldestFromPools.oldestPoolDays ?? 0) === 400,
  )
  expect(
    'oldestPoolCreatedAt null -> age from pools',
    Math.round(v.oldestNull.oldestPoolDays ?? 0) === 5 && has(v.oldestNull, 'age', 'warn'),
  )
  expect(
    'totalReserveUsd counts for established (verified): pressure ok, both figures shown',
    v.totalReserveVerified.established &&
      has(v.totalReserveVerified, 'pressure', 'ok') &&
      v.totalReserveVerified.checks.some(
        (c) => c.id === 'liquidity' && c.title.includes('$455.0K across 1 pool · $1.27M in all pools'),
      ),
    `${v.totalReserveVerified.label} ${v.totalReserveVerified.score}`,
  )
  expect(
    'unverified spam with inflated totalReserveUsd: liquidity danger by top pools, not established',
    !v.totalReserveSpam.established && has(v.totalReserveSpam, 'liquidity', 'danger'),
    `${v.totalReserveSpam.label} ${v.totalReserveSpam.score}`,
  )
  const linkedTitle = (x: Verdict) => x.checks.find((c) => c.id === 'linked')?.title ?? '(none)'
  expect(
    'linked: group >= 20% -> danger, High risk',
    has(v.linkedDangerPct, 'linked', 'danger') && v.linkedDangerPct.label === 'High risk',
    linkedTitle(v.linkedDangerPct),
  )
  expect(
    'linked: summary keeps the funder address case',
    v.linkedDangerPct.summary.includes('(Fund…1xyz)'),
    v.linkedDangerPct.summary,
  )
  expect(
    'linked: 3 wallets, 6% -> danger',
    has(v.linkedDangerCount, 'linked', 'danger'),
    linkedTitle(v.linkedDangerCount),
  )
  expect(
    'linked: line text "3 of the top 10 wallets were funded by the same wallet (Fund…1xyz), together holding 6%"',
    linkedTitle(v.linkedDangerCount) ===
      '3 of the top 10 wallets were funded by the same wallet (Fund…1xyz), together holding 6%',
  )
  expect(
    'linked: group 9.5% -> warn',
    has(v.linkedWarn, 'linked', 'warn') && v.linkedWarn.score === 88,
    `${linkedTitle(v.linkedWarn)}, score ${v.linkedWarn.score}`,
  )
  expect(
    'linked: 2 wallets, 3% -> ok, no penalty',
    has(v.linkedSmall, 'linked', 'ok') && v.linkedSmall.score === 100,
    linkedTitle(v.linkedSmall),
  )
  expect(
    'linked: no groups -> ok "funded independently (6 checked)"',
    has(v.linkedOk, 'linked', 'ok') && linkedTitle(v.linkedOk) === 'Top holders are funded independently (6 checked)',
  )
  expect(
    'linked: null / missing / 0 checked -> not shown',
    !ids(v.linkedNull).includes('linked') &&
      !ids(v.perfect).includes('linked') &&
      !ids(v.linkedNoneChecked).includes('linked'),
  )
  expect(
    'linked: partial -> "funded independently (4 of 9 checked)"',
    linkedTitle(v.linkedPartial) === 'Top holders are funded independently (4 of 9 checked)',
    linkedTitle(v.linkedPartial),
  )
  const holdersTitle = (x: Verdict) => x.checks.find((c) => c.id === 'holders')?.title ?? '(none)'
  expect(
    'top10ExPoolsPct 80 without CoinGecko top10 -> holders danger "(pools excluded)"',
    has(v.exPoolsHigh, 'holders', 'danger') &&
      holdersTitle(v.exPoolsHigh) === 'Top 10 wallets hold 80.0% (pools excluded)',
    holdersTitle(v.exPoolsHigh),
  )
  expect('top10ExPoolsPct 12.5 -> holders ok', has(v.exPoolsLow, 'holders', 'ok'), holdersTitle(v.exPoolsLow))
  expect(
    'CoinGecko top10Pct wins over top10ExPoolsPct',
    has(v.exPoolsIgnoredWithCg, 'holders', 'ok') &&
      holdersTitle(v.exPoolsIgnoredWithCg) === 'Top 10 wallets hold 20.0%',
  )
  expect('label "LP" is not a person: no whale flag for a 69% pool', !ids(v.lpLabel).includes('whale'))
  expect(
    'linked: established -> info (ok), no penalty, numbers kept',
    v.linkedEstablished.established &&
      has(v.linkedEstablished, 'linked', 'ok') &&
      v.linkedEstablished.score === 100 &&
      linkedTitle(v.linkedEstablished).includes('together holding 34%'),
    `${linkedTitle(v.linkedEstablished)}, score ${v.linkedEstablished.score}`,
  )
  for (const [name, x] of [
    ['BONK', bonk],
    ['JUP', jup],
    ['USDC', usdc],
  ] as const) {
    const lh = x?.r.token.linkedHolders
    const c = x?.v.checks.find((k) => k.id === 'linked')
    console.log(
      `   ${name} linkedHolders: ${lh === undefined ? 'missing' : JSON.stringify(lh && { checked: lh.checked, groups: lh.groups.length })} -> ${c ? `[${c.level}] ${c.title} (−${c.penalty})` : 'no check'}`,
    )
    expect(`${name} (live): linked check has no penalty`, !c || c.penalty === 0)
  }
  expect(
    'BONK (live) established',
    !!bonk && bonk.v.established,
    bonk ? `totalReserveUsd=${bonk.r.token.totalReserveUsd}` : 'no data',
  )
  console.log('\n==== QA 14 fixes ====')
  const title = (x: Verdict, id: string) => x.checks.find((c) => c.id === id)?.title ?? '(none)'
  expect(
    'jupVerified null + 90d + $1M+: mint/freeze warn, not critical, not High risk',
    has(v.jupNullOldBig, 'mint', 'warn') &&
      has(v.jupNullOldBig, 'freeze', 'warn') &&
      !v.jupNullOldBig.capped &&
      v.jupNullOldBig.label !== 'High risk',
    `${v.jupNullOldBig.label} ${v.jupNullOldBig.score}`,
  )
  expect(
    'jupVerified null + young: mint stays critical',
    v.jupNullYoung.checks.some((c) => c.id === 'mint' && c.critical),
  )
  expect(
    'jupVerified null + old + $300K: mint stays critical',
    v.jupNullOldSmall.checks.some((c) => c.id === 'mint' && c.critical),
  )
  expect(
    'CoinGecko $500M cap + $300K liquidity + 400d (HNT/RENDER) -> established, not High risk',
    v.mcapEstablished.established && v.mcapEstablished.label !== 'High risk' && !v.mcapEstablished.capped,
    `${v.mcapEstablished.label} ${v.mcapEstablished.score}`,
  )
  expect('market cap without CoinGecko id -> not established', !v.mcapNoId.established && v.mcapNoId.capped)
  expect(
    'CoinGecko cap but $3K liquidity (LIBRA-like) -> not established, High risk',
    !v.mcapThinLiq.established && v.mcapThinLiq.label === 'High risk',
  )
  expect('CoinGecko cap but 30 days old -> not established', !v.mcapYoung.established)
  expect(
    'Jupiter lst tag (bSOL) -> established, not High risk',
    v.lstEstablished.established && v.lstEstablished.label !== 'High risk',
    `${v.lstEstablished.label} ${v.lstEstablished.score}`,
  )
  expect(
    'MICHI-like: LP excluded -> holders ok "17.2% (pools excluded)", not High risk',
    has(v.michiLike, 'holders', 'ok') &&
      title(v.michiLike, 'holders') === 'Top 10 wallets hold 17.2% (pools excluded)' &&
      v.michiLike.label !== 'High risk',
    title(v.michiLike, 'holders'),
  )
  expect('Binance wallet with 20% -> no whale flag', !ids(v.exchangeWhale).includes('whale'))
  expect('person wallet with 20% -> whale warn', has(v.personWhale, 'whale', 'warn'))
  expect(
    'transferHook without program -> warn "Issuer can add a transfer hook"',
    has(v.hookNoProgram, 't22-transferHook', 'warn') &&
      title(v.hookNoProgram, 't22-transferHook') === 'Issuer can add a transfer hook',
  )
  expect('transferHook with program -> danger', has(v.hookWithProgram, 't22-transferHook', 'danger'))
  expect('chain revoked mint -> ok, no cap', has(v.chainRevoked, 'mint', 'ok') && !v.chainRevoked.capped)
  expect(
    'PDA mint authority on old verified token (HNT) -> warn, no cap',
    has(v.pdaMint, 'mint', 'warn') && !v.pdaMint.capped,
    `${v.pdaMint.label} ${v.pdaMint.score}`,
  )
  expect(
    'key mint authority on old verified $300K token -> critical',
    v.keyMint.capped && has(v.keyMint, 'mint', 'danger'),
  )
  expect(
    'linked 6 wallets 19% on old verified (HNT) -> warn',
    has(v.linkedVerifiedOld, 'linked', 'warn'),
    title(v.linkedVerifiedOld, 'linked'),
  )
  expect('linked 24% on old verified -> danger', has(v.linkedVerifiedOldBig, 'linked', 'danger'))

  console.log('\n==== order 17: sell / impostor ====')
  expect(
    'sell: no route + pools -> danger "No sell route found — you may not be able to sell", High risk',
    has(v.sellNone, 'sell', 'danger') &&
      title(v.sellNone, 'sell') === 'No sell route found — you may not be able to sell' &&
      v.sellNone.label === 'High risk',
    `${v.sellNone.label} ${v.sellNone.score}`,
  )
  expect('sell: no route without pools -> not shown', !ids(v.sellNoneNoPools).includes('sell'))
  expect(
    'sell: impact 23.4% -> warn "Selling $100 moves the price 23%"',
    has(v.sellHigh, 'sell', 'warn') && title(v.sellHigh, 'sell') === 'Selling $100 moves the price 23%',
    title(v.sellHigh, 'sell'),
  )
  expect(
    'sell: impact 0.21% -> ok "Sellable: $100.00 → $99.65 via Jupiter"',
    has(v.sellOk, 'sell', 'ok') && title(v.sellOk, 'sell') === 'Sellable: $100.00 → $99.65 via Jupiter',
    title(v.sellOk, 'sell'),
  )
  expect(
    'sell: impact 0 but $30 back of $100 -> warn 70%',
    has(v.sellTax, 'sell', 'warn') && title(v.sellTax, 'sell') === 'Selling $100 moves the price 70%',
    title(v.sellTax, 'sell'),
  )
  expect('sell: 20% loss with 1% impact (price lag) -> ok', has(v.sellLag, 'sell', 'ok'))
  expect(
    'sell: Jupiter 100% impact but $93.24 back -> ok (smaller estimate)',
    has(v.sellBogusImpact, 'sell', 'ok'),
    title(v.sellBogusImpact, 'sell'),
  )
  expect(
    'sell: no route on a 1h-old pool -> warn "No sell route yet — Jupiter may not have indexed this new token"',
    has(v.sellNoneFresh, 'sell', 'warn') &&
      title(v.sellNoneFresh, 'sell') === 'No sell route yet — Jupiter may not have indexed this new token',
  )
  expect('sell: null -> not shown, score 100', !ids(v.sellNull).includes('sell') && v.sellNull.score === 100)
  expect(
    'sell: no route on established token -> warn, not High risk',
    has(v.sellNoneEstablished, 'sell', 'warn') && v.sellNoneEstablished.label !== 'High risk',
  )
  expect('sell: 40% impact on established token -> ok', has(v.sellHighEstablished, 'sell', 'ok'))
  expect('sell is never critical', !v.sellNone.checks.some((c) => c.id === 'sell' && c.critical))
  expect(
    'impostor (CoinGecko top coin): danger "Not the real $USDC — the real one has a different address", CRITICAL, <= 35',
    has(v.impostorUsdc, 'impostor', 'danger') &&
      title(v.impostorUsdc, 'impostor') === 'Not the real $USDC — the real one has a different address' &&
      v.impostorUsdc.checks[0].id === 'impostor' &&
      v.impostorUsdc.checks[0].critical === true &&
      v.impostorUsdc.score <= 35,
    `${v.impostorUsdc.label} ${v.impostorUsdc.score}`,
  )
  expect(
    'impostor detail names the real address',
    (v.impostorUsdc.checks.find((c) => c.id === 'impostor')?.detail ?? '').includes('EPjF…Dt1v'),
  )
  expect(
    'impostor of a coin with no Solana token -> danger, detail says so',
    has(v.impostorNoSolana, 'impostor', 'danger') &&
      (v.impostorNoSolana.checks.find((c) => c.id === 'impostor')?.detail ?? '').includes(
        'no official token on Solana',
      ),
  )
  expect(
    'impostor (Jupiter reference): danger, not critical, High risk',
    has(v.impostorJupiter, 'impostor', 'danger') &&
      !v.impostorJupiter.capped &&
      v.impostorJupiter.label === 'High risk',
    `${v.impostorJupiter.label} ${v.impostorJupiter.score}`,
  )
  expect(
    'impostor but Jupiter-verified itself -> warn "Same ticker as …"',
    has(v.impostorVerified, 'impostor', 'warn') && v.impostorVerified.label !== 'High risk',
  )
  expect(
    'impostorOf null -> no impostor row, score 100',
    !ids(v.impostorNo).includes('impostor') && v.impostorNo.score === 100,
  )
  expect(
    'share text puts the impostor first as CRITICAL',
    shareTextFor(syn.impostorUsdc, v.impostorUsdc).includes('CRITICAL: Not the real $USDC'),
  )
  for (const [name, x] of [
    ['BONK', bonk],
    ['JUP', jup],
    ['USDC', usdc],
    ['PYUSD', pyusd],
  ] as const) {
    const sc = x?.r.token.sellCheck
    console.log(`   ${name} sellCheck: ${JSON.stringify(sc)} impostorOf: ${JSON.stringify(x?.r.token.impostorOf)}`)
    expect(
      `${name} (live): no impostor, sell route found`,
      !!x && !x.r.token.impostorOf && (sc === undefined || sc === null || sc.routable === true),
    )
  }
  console.log('\n==== pool rules (MYRO fix) ====')
  const MYRO = 'HhJpBhRRn4g56VsyLuT8DL5Bv31HkXqsrahTTUCZeZg4'
  const pool = (partner: string, liq: number, vol: number, daysOld: number) => ({
    attributes: {
      reserve_in_usd: String(liq),
      volume_usd: { h24: String(vol) },
      pool_created_at: new Date(Date.now() - daysOld * 86_400_000).toISOString(),
    },
    relationships: {
      base_token: { data: { id: `solana_${MYRO}` } },
      quote_token: { data: { id: `solana_${partner}` } },
    },
  })
  expect(
    'MYRO/USDC $126K, $262 volume, 2 years -> kept (quiet real pool)',
    isSuspiciousPool(pool(USDC, 126_000, 262, 700), MYRO) === null,
  )
  expect('same pool 10 days old -> rule A', isSuspiciousPool(pool(USDC, 126_000, 262, 10), MYRO) === 'A')
  expect(
    'same pool against a spam token -> rule A',
    isSuspiciousPool(pool('Spam111111111111111111111111111111111111111', 126_000, 262, 700), MYRO) === 'A',
  )
  expect(
    'fake "$200M" USDC pool, old, unlisted token -> dropped (A/B)',
    isSuspiciousPool(pool(USDC, 2e8, 50, 700), MYRO) !== null,
  )
  expect(
    'fake "$200M" pool, listed token -> kept (deep old main pool)',
    isSuspiciousPool(pool(USDC, 2e8, 50, 700), MYRO, {}, Date.now(), true) === null,
  )

  console.log('\n==== order 17: server guards (pure) ====')
  expect('normSymbol: "$bonk" -> BONK', normSymbol('$bonk') === 'BONK')
  expect('normSymbol: Cyrillic "ВОNК" -> BONK', normSymbol('\u0412\u041ENK') === 'BONK')
  expect('normSymbol: fullwidth "ＵＳＤＣ" -> USDC', normSymbol('\uFF35\uFF33\uFF24\uFF23') === 'USDC')
  expect('normSymbol: zero-width "US\u200BDC" -> USDC', normSymbol('US\u200BDC') === 'USDC')
  const usdcC = PINNED.filter((p: any) => p.symbol === 'USDC')
  expect('impostorCandidate: real USDC mint -> real', impostorCandidate(USDC, null, usdcC) === 'real')
  expect(
    'impostorCandidate: other mint, CoinGecko id usd-coin -> real',
    impostorCandidate('Fake1111111111111111111111111111111111111111', 'usd-coin', usdcC) === 'real',
  )
  expect(
    'impostorCandidate: other mint, listed as another coin -> listed (no alarm)',
    impostorCandidate('Fake1111111111111111111111111111111111111111', 'some-coin', usdcC) === 'listed',
  )
  const d = impostorCandidate('Fake1111111111111111111111111111111111111111', null, usdcC)
  expect(
    'impostorCandidate: other mint, not listed -> impostor of USDC',
    typeof d === 'object' && d?.coin?.id === 'usd-coin',
  )
  expect('impostorCandidate: no top coin with this ticker -> null', impostorCandidate('X', null, []) === null)
  const skr = PINNED.find((p: any) => p.symbol === 'SKR')
  expect('PINNED has the real SKR (Seeker) mint', skr?.realMint === 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3')
  const jupRef = {
    bySymbol: (sym: string) =>
      sym === 'PUNCH'
        ? [{ id: 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump', name: 'Punch', symbol: 'PUNCH', mcap: 3e6 }]
        : [],
    verified: (m: string) => m === 'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump',
  }
  expect(
    'jupiterImpostor: fake PUNCH -> source jupiter, real mint = verified Punch',
    jupiterImpostor('9PjVeywZNMR8prDYZy29eDxeQdEcsP52dwXyKi6LEZMc', 'PUNCH', null, jupRef)?.realMint ===
      'NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump',
  )
  expect(
    'jupiterImpostor: the verified Punch itself -> null',
    jupiterImpostor('NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump', 'PUNCH', null, jupRef) === null,
  )
  expect(
    'jupiterImpostor: CoinGecko-listed token -> null',
    jupiterImpostor('Other111', 'PUNCH', 'punch-x', jupRef) === null,
  )
  expect('jupiterImpostor: lists not loaded -> null', jupiterImpostor('Other111', 'PUNCH', null, null) === null)
  const fake = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status })
  const q1 = await sellQuote('Mint1', 0.5, 6, fake(400, { error: 'x', errorCode: 'COULD_NOT_FIND_ANY_ROUTE' }))
  expect('sellQuote: Jupiter 400 COULD_NOT_FIND_ANY_ROUTE -> routable false', q1.routable === false && q1.inUsd === 100)
  const q2 = await sellQuote('Mint1', 0.5, 6, fake(200, { outAmount: '99650000', priceImpactPct: '0.0021' }))
  expect(
    'sellQuote: ok -> impact 0.21%, outUsd 99.65',
    q2.routable === true && q2.priceImpactPct === 0.21 && q2.outUsd === 99.65,
    JSON.stringify(q2),
  )
  let threw = false
  try {
    await sellQuote('Mint1', 0.5, 6, fake(429, {}))
  } catch {
    threw = true
  }
  expect('sellQuote: 429 -> throws (sellCheck null, not "no route")', threw)
  threw = false
  try {
    await sellQuote('Mint1', null as any, 6, fake(200, {}))
  } catch {
    threw = true
  }
  expect('sellQuote: no price -> throws', threw)
  expect(
    'clean token 12h old: Be careful (not Looks OK), "Too new to call safe"',
    v.young12h.label === 'Be careful' &&
      v.young12h.summary.startsWith('Too new to call safe') &&
      v.young12h.score >= 75,
    `${v.young12h.label} ${v.young12h.score}: ${v.young12h.summary}`,
  )
  expect(
    'clean token 2.5 days old: Be careful, "Too new to call safe"',
    v.young60h.label === 'Be careful' && v.young60h.summary.startsWith('Too new to call safe'),
    `${v.young60h.label} ${v.young60h.score}`,
  )
  expect('clean token 4 days old: Looks OK again', v.old4d.label === 'Looks OK', `${v.old4d.label} ${v.old4d.score}`)
  expect(
    'penalties add up',
    Object.values(v).every((x) => x.rawScore === Math.max(0, 100 - x.checks.reduce((s, c) => s + c.penalty, 0))),
  )
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED')
  if (failed) process.exitCode = 1
}
