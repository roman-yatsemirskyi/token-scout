# Token Scout — know before you ape

<p align="center"><img src="docs/dapp-store/banner-1200x600.png" alt="Token Scout — Solana token risk on your phone" width="100%"></p>

<p align="center">
  <a href="https://github.com/roman-yatsemirskyi/token-scout/releases/download/v1.4.5/TokenScout.apk"><img src="https://img.shields.io/badge/APK-v1.4.5_·_96_MB-181717?logo=android&logoColor=white&style=for-the-badge" alt="Download the APK"></a>
  <a href="https://youtu.be/N54_0dlmEJc"><img src="https://img.shields.io/badge/Demo-video-FF0000?logo=youtube&logoColor=white&style=for-the-badge" alt="Watch the demo video"></a>
</p>
<p align="center">
  <a href="https://github.com/roman-yatsemirskyi/token-scout/actions/workflows/ci.yml"><img src="https://github.com/roman-yatsemirskyi/token-scout/actions/workflows/ci.yml/badge.svg" alt="CI: types, lint, format, tests, Android build"></a>
  <img src="https://img.shields.io/badge/Android-10+-3DDC84?logo=android&logoColor=white" alt="Android 10+">
  <img src="https://img.shields.io/badge/Expo-React_Native-000020?logo=expo&logoColor=white" alt="Expo / React Native">
  <img src="https://img.shields.io/badge/Solana-Mobile_Wallet_Adapter-9945FF?logo=solana&logoColor=white" alt="Solana Mobile Wallet Adapter">
  <img src="https://img.shields.io/badge/Data-CoinGecko_API-8DC63F" alt="CoinGecko API">
  <img src="https://img.shields.io/badge/License-Apache--2.0-blue" alt="Apache-2.0">
</p>

**Scanners check a token once. Token Scout keeps watching after you buy — and pings your phone the moment the insiders exit.**

A native Android app for Solana traders: in ~2 s it catches linked-wallet bundles, fake tickers, and honeypots; it shows the dollar value at risk across your whole wallet; and its **Insider Exit Alarm** fires a push when a linked cluster, a top wallet, or the developer sells, or liquidity is pulled. Built for the **Long Tail hackathon** (CoinGecko API × Superteam), Seeker Mobile Apps track. Any Android 10+ phone; best on Solana Seeker.

**⬇ APK:** [TokenScout.apk (v1.4.5)](https://github.com/roman-yatsemirskyi/token-scout/releases/download/v1.4.5/TokenScout.apk) · **▶ Demo video:** [youtu.be/N54_0dlmEJc](https://youtu.be/N54_0dlmEJc) · **Release:** [v1.4.5](https://github.com/roman-yatsemirskyi/token-scout/releases/tag/v1.4.5) · **License:** Apache-2.0 · **dApp Store–ready:** listing kit in [`docs/dapp-store`](docs/dapp-store)

> **Not financial advice.** Token Scout is an automated heuristic check of public onchain and market data. A good score is not a guarantee — a token can still rug later — and a bad score is not an accusation.

## For judges — test it in 60 seconds

1. **Install** the APK. No account, no API key.
2. **Scout** → tap **BONK** → full report in ~2 s. Tap **Try a risky one** → a real scam flagged _High risk_.
3. **Wallet** → **Connect & sign in** → approve once in your wallet (Seed Vault on Seeker; any Mobile Wallet Adapter wallet elsewhere). One prompt = connect + a free _Sign In With Solana_ message. No wallet app on the emulator? Install **Fake Wallet** from the [Mobile Wallet Adapter releases](https://github.com/solana-mobile/mobile-wallet-adapter/releases). Fake Wallet may show _Status: Verification failed_ for the app identity; that is the test wallet's own check, and sign-in still completes and is verified by the server.
4. **Scout** → **Check my whole wallet** → holdings ranked riskiest-first, plus the **money at risk**. Read-only.
5. **Guard these tokens** → every row shows _🛡 Insider Exit Alarm on_; **Re-check all** runs it now.

| Fake $BONK caught                                                                                                  | Money at risk                                                                                                                              | Insider Exit Alarm — caught live                                                                                                                 | Seeker sign-in                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| ![A token that copies the BONK ticker scores 0/100 with four critical red flags](docs/screenshots/1-fake-bonk.png) | ![Wallet check: $16.78 at risk in 6 high-risk tokens out of 8, a fake Bonk tagged FAKE, all guarded](docs/screenshots/2-money-at-risk.png) | ![Watchlist: VirusBall "Liquidity pulled −100%", pump "The developer is selling", fake tokens tagged](docs/screenshots/5-insider-exit-alarm.png) | ![Sign In With Solana verified on the device and by the server, plus the Seeker card](docs/screenshots/4-seeker-sign-in.png) |

More screens in [`docs/screenshots`](docs/screenshots): [Radar](docs/screenshots/3-radar.png), [real push notifications](docs/screenshots/6-real-alarm-push.png), [signed verdict](docs/screenshots/7-signed-verdict.png), [linked wallets on a real token (BRUME)](docs/screenshots/8-linked-wallets-brume.png).

**Caught live on 13 Dec 2026, not simulated.** We starred fresh pools from Radar → New pools. VirusBall ([pool](https://www.geckoterminal.com/solana/pools/BdE8Do7z8ZVgj8juew3Xmg5ezsixq5XnCHZvc6mEtCh9), created 20:13 UTC) was already _High risk_ in Radar when we starred it at 20:14 UTC; the first full check recorded $10,182 of liquidity. At 20:44 UTC the phone got _"🚨 VirusBall: Liquidity pulled: −100% — Pool liquidity fell from $10,182 to $0"_; GeckoTerminal shows the pool at $0.0058. Another starred token got _"🚨 pump: The developer is selling"_.

---

## Why not just RugCheck, Birdeye, or Phantom's warnings?

They are good tools, and Token Scout reads the same kind of onchain signals. The difference is **where** and **when** the check happens, and **what happens after you buy**.

|                                        | Web scanners (e.g., RugCheck, Solsniffer)                                             | Token Scout                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Check a token you saw on X or Telegram | Copy the address, open a website                                                      | Android _Share_ target, QR scan, and a "check the address you just copied?" prompt                                                   |
| After you buy                          | Shows the state at the moment you look                                                | **Insider Exit Alarm**: a push when top holders, linked clusters, or the dev sell, or liquidity is pulled; also when the score drops |
| Your whole wallet                      | One token at a time                                                                   | One tap ranks every holding and sums the **dollar value at risk**                                                                    |
| Linked wallets (bundles)               | Top-holder percentages; funding links usually need a separate tool (e.g., Bubblemaps) | Finds top holders funded by the same wallet — the classic bundle / sniper setup                                                      |
| How the score is made                  | Often a single number with opaque weights                                             | Open methodology: every point taken off is shown, in the app and below                                                               |
| Fake-ticker impostors                  | Varies by tool                                                                        | "Not the real $BONK" — compared with the top-500 CoinGecko coins, with the real address                                              |
| Proof of what you knew                 | —                                                                                     | Sign the verdict with your wallet, or store it as a Solana memo                                                                      |

Wallet-level warnings (such as Phantom's) protect you from known malicious tokens once they reach your wallet. Token Scout explains _why_ an unknown token is risky _before_ you buy it, and keeps watching it after.

## The problem

Most new Solana tokens are traps: supply that can be printed, tokens that can be frozen, a handful of linked wallets holding everything, liquidity that can vanish in a block. The data to spot this exists, but it is scattered across explorers and written for experts. On a phone, at the moment of buying, nobody checks — and nobody re-checks after buying.

## What Token Scout does

|                           |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Check any token**       | Paste an address or any link that contains one, or scan a QR code. In ~2 s: a 0–100 score, a verdict (_Looks OK / Be careful / High risk_), and every red flag explained in one plain sentence.                                                                                                                                                                                                                                                                                   |
| **Check my whole wallet** | Connect with Mobile Wallet Adapter. Token Scout reads your token accounts (read-only) and ranks every holding riskiest-first. A red card sums up the **money at risk**: the dollar value sitting in high-risk tokens.                                                                                                                                                                                                                                                             |
| **Insider Exit Alarm**    | When you star a token, Token Scout stores a snapshot of its insiders: top person wallets (pools, exchanges and burn accounts excluded), linked clusters, the dev share, and liquidity. Every re-check compares against it and sends a push if a top wallet sold half its bag, a linked cluster sold half together (selling spread over many wallets is summed as one person), the dev sold, or liquidity fell 30%+. One tap guards a whole wallet. Everything stays on the phone. |
| **Watchlist alerts**      | Star a token. Token Scout re-checks it in the background (Android WorkManager, ~15 min) and notifies you when the score drops 10+ points or the verdict gets worse.                                                                                                                                                                                                                                                                                                               |
| **Linked wallets**        | For the top 10 holders, Token Scout looks up who sent each wallet its first SOL. Several big holders funded by one wallet are probably one person. Real example, 14 Dec 2026: [BRUME — 2 of the top 10 wallets funded by the same wallet (Adnf…PebS), together 5%](docs/screenshots/8-linked-wallets-brume.png) (a report screenshot; no cluster alarm has fired live yet).                                                                                                       |
| **Fake-ticker check**     | A token that copies the ticker of a top-500 CoinGecko coin (or SOL, USDC, USDT, JUP, BONK, SKR) with a different address is flagged _Not the real $TICKER_ and shows the real address.                                                                                                                                                                                                                                                                                            |
| **Can you sell it?**      | A real $100 sell quote from Jupiter. No route = red flag (the classic honeypot); a big price impact = warning.                                                                                                                                                                                                                                                                                                                                                                    |
| **Radar**                 | Trending and brand-new Solana pools from CoinGecko, each pre-scored for rug-pull risk. Tap any row for the full report.                                                                                                                                                                                                                                                                                                                                                           |
| **Share to Token Scout**  | Tap _Share_ on any DEX Screener, pump.fun, Jupiter, Solscan, Birdeye, or GeckoTerminal link in X, Telegram, or a browser → the report opens.                                                                                                                                                                                                                                                                                                                                      |
| **Copied an address?**    | Copy a token address anywhere and open Token Scout: it offers to check that exact address.                                                                                                                                                                                                                                                                                                                                                                                        |
| **Check before you buy**  | "Buy on Jupiter" opens the swap only after the check; high-risk tokens first get a confirmation sheet where _Keep me safe_ is the main button and _Open anyway_ is red text. Token Scout never touches funds.                                                                                                                                                                                                                                                                     |
| **Signed record**         | Sign the verdict (a free message signature, behind a fingerprint or screen-lock check) or store it as a Solana memo.                                                                                                                                                                                                                                                                                                                                                              |
| **Seeker-native**         | Sign In With Solana in the same prompt as Connect, then your Seeker Genesis Token, `.skr` name, and SKR balance.                                                                                                                                                                                                                                                                                                                                                                  |
| **Your currency**         | Prices in 14 currencies, including USD, EUR, UAH, and SOL (rates from CoinGecko).                                                                                                                                                                                                                                                                                                                                                                                                 |

### How the score works (open methodology)

- Start at **100**. Each **red flag −30**, **warning −12**, **no data −5**, passed 0.
- **Looks OK**: 75+ and no red flags · **Be careful**: 45–74 · **High risk**: below 45 or any red flag.
- **Critical cap**: an active mint authority, an active freeze authority, a honeypot flag, or a fake ticker keeps the score at **35 or lower**.
- **Established tokens** (90+ days of trading plus real liquidity or market cap): holder concentration, sell pressure, and issuer mint/freeze become informational (e.g., USDC — the risk there is the issuer, not a rug pull). Honeypot is never softened.
- **Tokens under 3 days old are capped at "Be careful"**, even with no red flags ("Too new to call safe"): most rug pulls happen in the first days.
- **New tokens with little data** get a _provisional_ banner instead of a false "safe".
- Every check is shown in the app with the points it took off (**Why this score**).

### Red flags we check

Mint / freeze authority · honeypot flag · no Jupiter sell route or high price impact · fake ticker · linked top holders · top-10 concentration · single whale (pools and exchanges excluded) · locked or burned liquidity · developer share · total liquidity · pool age · recent sell vs buy pressure · 24h crash · Token-2022 traps (permanent delegate, transfer hook, pausable, non-transferable, frozen by default, transfer fee) · mutable metadata on young tokens · Jupiter verification (info) · CoinGecko trust score.

## How the CoinGecko API is used

Every screen is driven by the CoinGecko onchain API, through a small proxy, so **no API key ships in the APK**.

| Endpoint                                                | Used for                                                                             |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `/onchain/networks/solana/tokens/{address}/info`        | mint & freeze authority, honeypot, holder distribution, developer share, trust score |
| `/onchain/networks/solana/tokens/{address}`             | price, market cap / FDV, total liquidity                                             |
| `/onchain/networks/solana/tokens/{address}/pools`       | liquidity, pool age, 24h buys/sells, price change                                    |
| `/onchain/networks/solana/pools/{pool}/trades`          | recent buy vs sell pressure                                                          |
| `/onchain/networks/solana/pools/{pool}`                 | locked liquidity                                                                     |
| `/onchain/networks/solana/tokens/{address}/top_holders` | single whale, top holders, linked-wallet check                                       |
| `/onchain/networks/solana/trending_pools`, `/new_pools` | Radar (pre-scored on the proxy, cached 90 s)                                         |
| `/simple/price`                                         | fiat rates for the currency switch                                                   |

[![Powered by CoinGecko API](assets/images/coingecko-logo-light.png)](https://www.coingecko.com/en/api)

CoinGecko is credited, with its logo and a link, on every screen that shows its data.

## How Solana Mobile is used

- **Mobile Wallet Adapter** (`@wallet-ui/react-native-kit`): connect + Sign In With Solana in one prompt; the signature is verified on the device and by the proxy.
- **Read-only wallet scan**: `getTokenAccountsByOwner` for both the Token and Token-2022 programs.
- **Memo program**: the signed verdict can be written onchain.
- **Token-2022 & Metaplex metadata** via Solana RPC: permanent delegate, transfer hook, transfer fee, mutable metadata.
- **Android-native**: system _Share_ target, WorkManager background re-checks, local notifications, fingerprint / screen-lock before signing.
- **Seeker**: `.skr` primary domain, Seeker Genesis Token, SKR balance.

## Business model

Single checks stay free. Revenue comes from people who trade every day and from other apps:

1. **Swap referral fee.** "Buy on Jupiter" after a check can carry a small platform fee through Jupiter's referral program. Illustrative math: 1,000 swaps a day × $150 average × 0.25% ≈ **$375 a day**.
2. **Pro, paid in USDC via Solana Pay** (around $4.99 a month): unlimited watchlist and faster alerts, several wallets, deep holder and bundle analysis beyond the top 10.
3. **Risk API** for wallets, Telegram bots, and trading bots: the same open score as a paid endpoint, priced per 1,000 checks.

**Why it gets harder to copy over time (planned, not running yet):** every signed verdict and every score change is a timestamped record. A history like "High risk at 14:02, rugged at 18:30" cannot be recreated after the fact; stored over time it becomes a reputation dataset for Solana tokens. Today verdicts are signed in the user's wallet but not stored on our side, so the dataset has 0 records — it is the next step, not a claim.

**Usage so far, honestly (14 Dec 2026):** a hackathon build. The APK has been downloaded 31 times across all GitHub releases (GitHub API, 14 Dec 2026), mostly by us (our own test devices and reviewers). The proxy's request log (Vercel Hobby keeps only the last 12 hours) shows 613 requests in 11 hours, 144 of them from the Android app (120 of those are risk checks) — almost all from our own test devices. One real alarm so far: the VirusBall liquidity pull on 13 Dec, on our own phone. We publish no bigger numbers because we do not have them.

**First users:** (1) Seeker owners through the Solana dApp Store — the listing kit is ready in `docs/dapp-store`; (2) every shared verdict card in X and Telegram carries the APK link, so a warning in a group chat brings the next user; (3) answers in "is this a rug?" threads on fresh pump.fun tokens with a Token Scout card. **We protect after the buy, we don't push to buy:** the swap opens only after a check, high-risk tokens get _Keep me safe_ first, and the Insider Exit Alarm keeps watching what you already hold.

## Security by design

- The app never holds keys or seed phrases. Signing happens only in your wallet (Seed Vault on Seeker), after a fingerprint or screen-lock check.
- The wallet scan is read-only. What gets signed is only the verdict text or a memo — the app cannot move funds.
- The CoinGecko API key lives only on the proxy (a Vercel environment secret), never in the APK or this repo.
- **Rate limiting** on the proxy: a per-IP bucket per serverless instance, a budget of 60 cold reports per minute per instance (then 503 with `Retry-After`), and a 10-minute cache for "not found". Together they cap how fast random-address probing can spend the shared data quota (at most 60 cold reports per minute per instance); past the quota the proxy falls back to the public GeckoTerminal API.
- **Untrusted token metadata is sanitized**: control and bidirectional characters (which can reverse or hide part of a name) and the memo field separator are stripped from names and symbols.
- **Fallback data**: if the CoinGecko Pro API fails, the proxy asks the public GeckoTerminal API for the same onchain data; if both fail, it returns a reduced report from DexScreener, clearly marked as degraded. Unknown checks are shown as unknown, never as "safe".
- **Health and logs**: `/api/health?deep=1` checks the upstream providers (5 requests, result kept for 45 s); every request writes one structured log line.
- The camera is used only to read QR codes; no images are stored or sent.

## Reliability

| If this fails…           | …the user sees                                                                                                                                                                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CoinGecko Pro API        | The same report from the public GeckoTerminal API (slower, same data).                                                                                                                                                                                                                       |
| Both CoinGecko endpoints | A reduced report from DexScreener with a _limited data_ banner; unknown checks stay unknown, never "safe".                                                                                                                                                                                   |
| Solana RPC (Helius)      | Optional checks (mint/freeze, top holders, linked wallets) return _not checked_ after a 2.5 s timeout; the report still loads.                                                                                                                                                               |
| Jupiter                  | The sell-route and verified-list checks are skipped and marked as such.                                                                                                                                                                                                                      |
| Too many requests        | HTTP 429 with `Retry-After`; the app shows "please wait a moment". Per-IP bucket **per serverless instance**: 30 requests burst, 1/s refill. A burst spread across instances can exceed it; the CDN cache absorbs repeats of popular tokens, and the cold-report budget below caps the rest. |
| Too many new reports     | HTTP 503 `busy` with `Retry-After`: at most 60 reports built from the providers per minute per instance; cached answers are never limited.                                                                                                                                                   |
| No internet on the phone | A clear offline message; the watchlist and its last results stay on the device.                                                                                                                                                                                                              |

Caches on the proxy (in memory, per serverless instance): reports 60 s (10 s when linked-wallet data is still partial), "not found" 10 min, deep health 45 s, on-chain extras 10 min, linked wallets 30 min, a wallet's first funder 7 days (it never changes), Jupiter lists 12 h. `/api/health?deep=1` probes every provider (once per 45 s per instance); every request writes one structured log line (route, status, ms, provider fallbacks).

**Quota math (measured 13 Dec 2026 on BONK, JUP and a fresh pump.fun token):** a cold report makes 3–9 Solana RPC requests and 7–12 CoinGecko requests; a cached one makes none. Worst case for 1,000 users × 5 checks a day with no cache hits: ~45,000 RPC and ~60,000 CoinGecko requests a day. Popular tokens are shared across users through the caches, so real numbers are lower; past the free tiers, the paid tier or a second RPC is a config change (`SOLANA_RPC`).

## Architecture

```
Android app (Expo / React Native, official Solana Mobile template expo-kit-wallet)
   │  HTTPS, no secrets
   ▼
Token Scout proxy (server/: handler routes · report · radar · linked · onchain · dex fallback · guards · seeker — live at https://token-scout-proxy.vercel.app)
   │  rate limit · sanitize · cache · fallback
   ▼
CoinGecko API (onchain + simple price) → fallback: GeckoTerminal public API → DexScreener
Solana RPC (Helius) · Jupiter (sell quote, verified list)
```

## Run it

Environment templates: [`server/.env.example`](server/.env.example) (proxy: `COINGECKO_API_KEY`, optional `SOLANA_RPC`) and [`.env.example`](.env.example) (app: optional `EXPO_PUBLIC_SCOUT_API`).

```bash
# proxy (local)
cp server/.env.example server/.env    # then put your CoinGecko API key in it
node server/local.mjs                 # http://localhost:8787

# app
npm install
npm run android        # uses https://token-scout-proxy.vercel.app by default
```

Tests:

```bash
npm test                                   # offline: Insider Exit Alarm rules + SIWS signature checks
npx jiti scripts/test-risk.mts             # 123 checks: live cases against the public proxy + synthetic ones (no key needed)
SCOUT_API=http://localhost:8787/api npx jiti scripts/test-risk.mts   # same, against your local proxy
npm run ci                                 # types, lint, format, tests, Android prebuild
```

[CI](https://github.com/roman-yatsemirskyi/token-scout/actions/workflows/ci.yml) runs `npm run ci` and a clean Android build (`assembleDebug`) on every push. The release signing key never leaves the developer's machine.

`npm audit`: 0 high or critical. The 8 moderate findings sit in two chains: `css-what` (via `react-native-svg`, reached only when parsing CSS inside SVG strings; the app renders bundled icons only, never remote or user SVG) and `minimatch` (via `@expo/fingerprint`, a build-time tool). Neither is reachable from user input.

## Built during the hackathon

Scaffolded from the official Solana Mobile template (`npx solana-mobile@latest create`, template `expo-kit-wallet`) in December 2026. Everything under `src/features/scout`, `src/app/(scout)`, and `server/` was written for this hackathon. The template's own README is kept as `README.template.md`.

## Roadmap

1. **Sniper detection** for pools under 24 h (first-block buyers), and linked-wallet checks beyond the top 10.
2. **Home-screen widget** with your wallet's risk score.
3. **Safe swap**: a Jupiter swap that re-checks the token and blocks high-risk ones.
4. **Solana dApp Store publication.** The listing kit (512 px icon, 1200×600 banner, listing text) and the release-signed APK are ready; publishing is the next step.
5. **Pro tier** in USDC via Solana Pay.

## License

Apache-2.0 — see [LICENSE](LICENSE).

---

Data provided by [CoinGecko](https://www.coingecko.com/en/api). Not financial advice.
