# Token Scout — know before you ape

**A native Android app for Solana Seeker that tells you, in plain English, whether a token is about to take your money — and checks every token in your wallet with one tap.**

Built for the **Long Tail hackathon** (CoinGecko API × Superteam), Seeker Mobile Apps track.

**⬇ Download the APK:** [TokenScout.apk (v1.3.0)](https://github.com/roman-yatsemirskyi/token-scout/releases/download/v1.3.0/TokenScout.apk) — Android (arm64 phones, x86_64 emulators).

**▶ Watch the 1-minute demo:** [youtu.be/N54_0dlmEJc](https://youtu.be/N54_0dlmEJc)

### For judges — test it in 60 seconds

1. Install the APK on an Android phone (Seeker or any Android 10+). No account, no API key.
2. **Scout** tab → tap the **BONK** chip (or paste any address) → a full risk report in ~2 s. Tap **Try a risky one** to see a real scam token get *High risk* with its red flags, or pick any fresh token from the **Radar** tab.
3. **Connect & sign in:** **Wallet** tab → **Connect & sign in** — one wallet prompt connects and signs a free *Sign In With Solana* message, verified on the device (and by the proxy); with a Seeker it also shows your Seeker Genesis Token, `.skr` name and SKR balance. Approve in your wallet (Seed Vault on Seeker; on other phones any Mobile Wallet Adapter wallet, e.g., Phantom, Solflare, or the Solana Mobile *fakewallet* sample). Then on any report tap **Sign verdict (free)** — fingerprint / screen-lock check → wallet signs the text. Nothing is ever transferred.
4. **Scout** tab → **Check my whole wallet** → **Scan my tokens** ranks every holding of the connected wallet riskiest-first (read-only, nothing is signed).

| Fake $BONK caught | Money at risk | Radar | Seeker sign-in |
|---|---|---|---|
| ![A token that copies the BONK ticker scores 0/100 with four critical red flags](docs/screenshots/1-fake-bonk.png) | ![Wallet check: $16.81 at risk in 6 high-risk tokens out of 8](docs/screenshots/2-money-at-risk.png) | ![Radar: new Solana pools, each already scored for risk](docs/screenshots/3-radar.png) | ![Sign In With Solana verified on the device and by the server, plus the Seeker card](docs/screenshots/4-seeker-sign-in.png) |

---

## The problem

Most new Solana tokens are traps: supply that can be printed, tokens that can be frozen, a handful of wallets holding everything, liquidity that can vanish in a block. The data to spot this exists, but it is scattered across explorers and written for experts. On a phone, at the moment of buying, nobody checks.

## What Token Scout does

| | |
|---|---|
| **Check any token** | Paste an address or any link that contains one — or scan a QR code with the camera. In ~2 seconds you get a 0–100 safety score, a verdict (*Looks OK / Be careful / High risk*), and every red flag explained in one plain sentence. |
| **Radar** | A live feed of trending and brand-new Solana pools from CoinGecko, each already scored for rug-pull risk with its top reasons (thin liquidity, pool minutes old, mint authority active, whales). Tap any row for the full report. You no longer need to find a token first — Token Scout finds the risky ones for you. |
| **Watchlist** | Star any token (from a report or from Radar). One tap re-checks them all and shows how the score moved, e.g., *78 → 41* in red. Stored only on the device. |
| **Watchlist alerts** | Token Scout re-checks your starred tokens in the background (Android WorkManager, every ~15 min) and sends a notification when a score drops by 10+ points or the verdict gets worse — e.g., *BEAT: 99 → 70 · High risk*. Tap it → the full report. One alert per change, no spam; turn it off in Settings. |
| **Share to Token Scout** | In X, Telegram, a browser, or a wallet, tap *Share* on any DEX Screener, pump.fun, Jupiter, Solscan, Birdeye, or GeckoTerminal link → Token Scout opens the report. Pool links are resolved to the token automatically. |
| **Check before you buy** | "Buy on Jupiter" opens the swap in Jupiter only after the check. High-risk tokens get an explicit *"Are you sure?"* first. Token Scout never touches funds. |
| **Share verdict** | A ready-made image card (score, verdict, top red flags) or plain text for a friend or a Telegram group, in one tap. |
| **Check my whole wallet** | Connect with Mobile Wallet Adapter. Token Scout reads your token accounts (read-only, nothing is signed) and ranks every holding riskiest-first, with its value. A red card sums up the **money at risk** — the dollar value sitting in high-risk tokens — and you can share it. |
| **Check any wallet** | Paste any wallet address — a trader you copy, a "tip" from a group chat — and see its holdings scored the same way, read-only. |
| **Copied an address?** | Copy a token address anywhere (X, Telegram, a browser) and open Token Scout: it offers to check that exact address in one tap. |
| **Can you sell it?** | Token Scout asks Jupiter for a real $100 sell quote. No route = red flag (the classic honeypot); a big price impact = warning. It also reads the latest trades in the deepest pool and flags when sellers dominate. |
| **Fake-ticker check** | A token that copies the ticker of a top-500 CoinGecko coin (or SOL, USDC, USDT, JUP, BONK, SKR) but has a different address is flagged *Not the real $TICKER* and shows the real address. |
| **Linked wallets** | For the top 10 holders, Token Scout looks up who sent each wallet its first SOL. Several big holders funded by one wallet are probably controlled by one person. |
| **Signed record** | Sign the verdict with your wallet — free message signature — or store it as a Solana memo: a tamper-proof, timestamped note of what you knew before you traded. |
| **Your currency** | Prices and values in 14 currencies: USD, EUR, GBP, JPY, CNY, INR, BRL, TRY, PLN, UAH, NGN — and SOL, BTC, ETH (rates from CoinGecko). |
| **Seeker-native** | Sign In With Solana in the same prompt as Connect, then your Seeker Genesis Token, `.skr` name and SKR balance. |

### How it compares

Web scanners such as RugCheck and Solsniffer are excellent references, and Token Scout uses the same kind of onchain signals. The difference is *where* and *when* the check happens: on the phone, at the moment you are about to buy, and again after you bought.

| | Typical web scanner | Token Scout |
|---|---|---|
| Where you use it | Copy the address, open a website | Share any link from X / Telegram / a wallet straight into the app, or scan a QR code |
| After you buy | Shows the state at the moment you look | Watchlist re-checks in the background and notifies you when the score drops |
| How the score is made | Often a single number with opaque weights | Open methodology: every penalty (−30 / −12 / −5), the cap and the "established token" rule are in this README and in the app ("Why this score") |
| Linked wallets | Top-holder percentages; funding links usually need a separate tool (e.g., Bubblemaps) | Checks who funded each top holder: wallets funded by the same source are grouped and flagged (classic bundle / sniper setup) |
| Token-2022 traps | Partial on some scanners | Permanent delegate, transfer hook, pausable, non-transferable, default-frozen, transfer fee — read from the chain |
| Proof of what you knew | — | Sign the verdict with your wallet (Seed Vault on Seeker) or store it as a Solana memo |
| Your whole wallet | One token at a time | One tap ranks every holding riskiest-first |

### Red flags we check (CoinGecko onchain data + Solana RPC + Jupiter verification)

- Mint authority still active → supply can be printed
- Freeze authority active → your tokens can be locked
- Honeypot flag
- **No sell route on Jupiter** / high price impact on a $100 sale
- **Fake ticker**: copies a top coin's ticker with a different address
- **Linked holders**: top-10 wallets funded by the same wallet
- Top-10 holder concentration
- **Single whale**: the biggest non-pool, non-exchange wallet (from CoinGecko top holders)
- **Locked / burned liquidity** in the deepest pools — flagged as dangerous when a pool is new, small, and unlocked (the classic rug setup)
- Developer wallet share
- Total liquidity across the top pools
- Age of the oldest pool
- Sell vs buy volume in the latest trades
- 24h price crash
- **Token-2022 extensions**: permanent delegate, transfer hook, pausable, non-transferable, frozen-by-default, transfer fee (via Solana RPC)
- **Mutable metadata** on young, unverified tokens
- **Verified on Jupiter** (information only)
- CoinGecko trust score

### How the score works (open methodology)

Every check is shown in the app with the points it took off — no hidden weights.

- Start at **100**. Each **red flag −30**, **warning −12**, **no data −5**, passed 0.
- **Looks OK**: 75+ and no red flags · **Be careful**: 45–74 · **High risk**: below 45 or any red flag.
- **Critical cap**: an active mint authority, an active freeze authority, a honeypot flag, or a fake ticker keeps the score at **35 or lower**, whatever else looks good.
- **Established tokens** (trading 90+ days **and** one of: verified on Jupiter with $1M+ liquidity · a Jupiter liquid-staking token · a CoinGecko market cap of $100M+ with $100K+ onchain liquidity): holder concentration, sell pressure, and issuer mint/freeze become informational (e.g., USDC, PYUSD — the risk there is the issuer, not a rug pull). Honeypot is never softened.
- **New tokens with little data** (under 24h, 3+ checks without data) get a *provisional* banner instead of a false "safe".
- A good score is not a guarantee: linked wallets are checked only among the top 10 holders.

## How the CoinGecko API is used

Every screen is driven by the CoinGecko onchain API, through a small proxy so **no API key ships in the APK**:

| Endpoint | Used for |
|---|---|
| `/onchain/networks/solana/tokens/{address}/info` | mint & freeze authority, honeypot, holder distribution, developer share, trust score |
| `/onchain/networks/solana/tokens/{address}` | price, market cap / FDV, total liquidity across all pools (for the "established token" rule) |
| `/onchain/networks/solana/tokens/{address}/pools` | liquidity, pool age, 24h buys/sells, price change |
| `/onchain/networks/solana/pools/{pool}/trades` | recent buy vs sell pressure |
| `/onchain/networks/solana/pools/{pool}` | locked liquidity percentage |
| `/onchain/networks/solana/tokens/{address}/top_holders` | single-whale check, top holders list |
| `/onchain/networks/solana/trending_pools`, `/new_pools` | Radar feed (pre-scored on the proxy, cached 90 s) |
| `/simple/price` | fiat rates for the currency switch |

CoinGecko is credited on every screen that shows its data, with a link to the source.

## How Solana Mobile is used

- **Mobile Wallet Adapter** (via `@wallet-ui/react-native-kit`): connect, sign, and send.
- **Read-only portfolio scan**: `getTokenAccountsByOwner` on mainnet for both the Token and Token-2022 programs.
- **Memo program**: the signed verdict is written onchain.
- **Token-2022 & Metaplex metadata** (proxy, Solana RPC `getAccountInfo`): extensions like permanent delegate / transfer hook / transfer fee and whether metadata can still change.
- **Android-native**: system *Share* target, background re-checks with WorkManager, local notifications, fingerprint / screen-lock before signing.
- **Seeker**: `.skr` primary domain and Seeker Genesis Token detection.

## Security by design

- The app never holds keys or seed phrases. Signing happens only in your wallet (Seed Vault on Seeker).
- **Fingerprint / screen-lock check before you sign a verdict or record a memo** (`expo-local-authentication`): someone holding your unlocked phone still cannot sign in your name. Cancel → nothing is signed. (On Seeker, Seed Vault also asks for its own confirmation on every signature.)
- The wallet scan is read-only.
- What gets signed is only the verdict text (or a memo transaction) — the app cannot move your funds.
- The CoinGecko API key lives only on the proxy (a Vercel environment secret), never in the APK or in this repo.
- The camera is used only to read QR codes; no images are stored or sent.

## Architecture

```
Android app (Expo / React Native, official Solana Mobile template expo-kit-wallet)
   │  HTTPS, no secrets
   ▼
Token Scout proxy (server/handler.mjs — a standard fetch handler; live at https://token-scout-proxy.vercel.app)
   │  x-cg-pro-api-key
   ▼
CoinGecko API (onchain + simple price)
```

## Run it

Environment templates: [`server/.env.example`](server/.env.example) (proxy: `COINGECKO_API_KEY`, optional `SOLANA_RPC`) and [`.env.example`](.env.example) (app: optional `EXPO_PUBLIC_SCOUT_API`). Copy each to `.env` and fill in your values.

```bash
# proxy (local)
cp server/.env.example server/.env    # then put your CoinGecko API key in it
node server/local.mjs                 # http://localhost:8787

# app
npm install
npm run android        # uses https://token-scout-proxy.vercel.app by default
# or point it at your own proxy: EXPO_PUBLIC_SCOUT_API=https://your-proxy npm run android
```

Test the risk engine against live data: `npx tsx scripts/test-risk.mts <token address>` (needs the local proxy).

## Built during the hackathon

Scaffolded from the official Solana Mobile template (`npx solana-mobile@latest create`, template `expo-kit-wallet`) in December 2026. Everything under `src/features/scout`, `src/app/(scout)` and `server/` was written for this hackathon. The template's own README is kept as `README.template.md`.

## Roadmap

1. **Bundle & sniper detection** for pools under 24h, and linked-wallet checks beyond the top 10 holders — the #1 gap users report in every scanner.
2. **Home-screen widget** with your wallet's risk score.
3. **Safe swap** — Jupiter swap that re-checks the token you are buying and blocks high-risk ones.
4. **Address check** before you send funds (fresh / flagged / look-alike addresses).
5. **Solana dApp Store** release for Seeker.
6. **Pro tier** paid in USDC via Solana Pay: deep holder analysis, insider clustering.

---

Data provided by [CoinGecko](https://www.coingecko.com/en/api).
