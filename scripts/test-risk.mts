// Usage: node --experimental-strip-types scripts/test-risk.mts [<mint>...]
//   No mints: runs the acceptance suite (live BONK + JUP through the proxy, then synthetic cases).
//   With mints: prints the verdict for each one.
// SCOUT_API=http://localhost:8787 to test a local proxy. LOCK=0 forces lockedLiquidityPct (stress test of the lock check).
import { assess, memoFor, shareTextFor, type ScoutReport, type Verdict } from '../src/features/scout/risk.ts'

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
  expect('provisional does not hide the danger flag (age < 24h)', has(v.fresh3h, 'age', 'danger'))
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
    'null new fields -> no new checks, score 100',
    v.nullFields.score === 100 && !ids(v.nullFields).some((id) => /^t22|metadata|jupiter/.test(id)),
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
        (c) => c.id === 'liquidity' && c.title.includes('$455.0K in top pools · $1.27M total'),
      ),
    `${v.totalReserveVerified.label} ${v.totalReserveVerified.score}`,
  )
  expect(
    'unverified spam with inflated totalReserveUsd: liquidity danger by top pools, not established',
    !v.totalReserveSpam.established && has(v.totalReserveSpam, 'liquidity', 'danger'),
    `${v.totalReserveSpam.label} ${v.totalReserveSpam.score}`,
  )
  expect(
    'BONK (live) established',
    !!bonk && bonk.v.established,
    bonk ? `totalReserveUsd=${bonk.r.token.totalReserveUsd}` : 'no data',
  )
  expect(
    'penalties add up',
    Object.values(v).every((x) => x.rawScore === Math.max(0, 100 - x.checks.reduce((s, c) => s + c.penalty, 0))),
  )
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED')
  if (failed) process.exitCode = 1
}
