# Token Scout — know before you ape

**A native Android app for Solana Seeker that tells you, in plain words, whether a token is about to take your money — and checks every token in your wallet with one tap.**

Built for the **Long Tail hackathon** (CoinGecko API × Superteam), Seeker Mobile Apps track.

**⬇ Download the APK:** [TokenScout.apk (v1.1.0)](https://github.com/roman-yatsemirskyi/token-scout/releases/download/v1.1.0/TokenScout.apk) — Android, arm64.

---

## The problem

Most new Solana tokens are traps: supply that can be printed, tokens that can be frozen, a handful of wallets holding everything, liquidity that can vanish in a block. The data to spot this exists, but it is scattered across explorers and written for experts. On a phone, at the moment of buying, nobody checks.

## What Token Scout does

| | |
|---|---|
| **Check any token** | Paste an address or any link that contains one — or scan a QR code with the camera. In ~2 seconds you get a 0–100 safety score, a verdict (*Looks OK / Be careful / High risk*) and every red flag explained in one plain sentence. |
| **Radar** | A live feed of trending and brand-new Solana pools from CoinGecko, each already scored for rug-pull risk with its top reasons (thin liquidity, pool minutes old, mint authority active, whales). Tap any row for the full report. You no longer need to find a token first — Token Scout finds the risky ones for you. |
| **Watchlist** | Star any token (from a report or from Radar). One tap re-checks them all and shows how the score moved, e.g. *78 → 41* in red. Stored only on the device. |
| **Check before you buy** | "Buy on Jupiter" opens the swap in Jupiter only after the check. High-risk tokens get an explicit *"Are you sure?"* first. Token Scout never touches funds. |
| **Share verdict** | Send the score and the top red flags to a friend or a Telegram group in one tap. |
| **Check my whole wallet** | Connect with Mobile Wallet Adapter. Token Scout reads your token accounts (read-only, nothing is signed) and ranks every holding riskiest-first, with its value. |
| **Sell-pressure check** | Scanners admit a token can pass every static check while insiders dump. Token Scout also reads the latest trades in the deepest pool and flags when sellers dominate. |
| **Signed record** | Sign the verdict with your wallet — free message signature — or store it as a Solana memo: a tamper-proof, timestamped note of what you knew before you traded. |
| **Your currency** | Prices and values in 14 currencies: USD, EUR, GBP, JPY, CNY, INR, BRL, TRY, PLN, UAH, NGN — and SOL, BTC, ETH (rates from CoinGecko). |
| **Seeker native** | Shows your `.skr` name and Seeker Genesis Token status when you connect. |

### Red flags we check (all from CoinGecko onchain data)

- Mint authority still active → supply can be printed
- Freeze authority active → your tokens can be locked
- Honeypot flag
- Top-10 holder concentration
- **Single whale**: the biggest non-pool, non-exchange wallet (from CoinGecko top holders)
- **Locked / burned liquidity** in the deepest pools — flagged as dangerous when a pool is new, small and unlocked (the classic rug setup)
- Developer wallet share
- Total liquidity across the top pools
- Age of the oldest pool
- Sell vs buy volume in the latest trades
- 24h price crash
- CoinGecko trust score

## CoinGecko data at the core

Every screen is driven by the CoinGecko onchain API, through a small proxy so **no API key ships in the APK**:

| Endpoint | Used for |
|---|---|
| `/onchain/networks/solana/tokens/{address}/info` | mint & freeze authority, honeypot, holders distribution, developer share, trust score |
| `/onchain/networks/solana/tokens/{address}` | price, market cap / FDV |
| `/onchain/networks/solana/tokens/{address}/pools` | liquidity, pool age, 24h buys/sells, price change |
| `/onchain/networks/solana/pools/{pool}/trades` | recent buy vs sell pressure |
| `/onchain/networks/solana/pools/{pool}` | locked liquidity percentage |
| `/onchain/networks/solana/tokens/{address}/top_holders` | single-whale check, top holders list |
| `/onchain/networks/solana/trending_pools`, `/new_pools` | Radar feed (pre-scored on the proxy, cached 90 s) |
| `/simple/price` | fiat rates for the currency switch |

CoinGecko is credited on every screen that shows its data, with a link to the source.

## Solana integration

- **Mobile Wallet Adapter** (via `@wallet-ui/react-native-kit`): connect, sign and send.
- **Read-only portfolio scan**: `getTokenAccountsByOwner` on mainnet for both the Token and Token-2022 programs.
- **Memo program**: the signed verdict is written onchain.
- **Seeker**: `.skr` primary domain and Seeker Genesis Token detection.

## Security by design

- The app never holds keys or seed phrases. Signing happens only in your wallet (Seed Vault on Seeker).
- **Fingerprint / screen-lock check before every signature** (`expo-local-authentication`): someone holding your unlocked phone still cannot sign in your name. Cancel → nothing is signed.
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

```bash
# proxy (local)
COINGECKO_API_KEY=your_key node server/local.mjs      # http://localhost:8787

# app
npm install
npm run android        # uses https://token-scout-proxy.vercel.app by default
# or point it at your own proxy: EXPO_PUBLIC_SCOUT_API=https://your-proxy npm run android
```

Test the risk engine against live data: `npx tsx scripts/test-risk.mts <token address>` (needs the local proxy).

## Built during the hackathon

Scaffolded from the official Solana Mobile template (`npx solana-mobile@latest create`, template `expo-kit-wallet`) in December 2026. Everything under `src/features/scout`, `src/app/(scout)` and `server/` was written for this hackathon. The template's own README is kept as `README.template.md`.

## Roadmap

1. **Alerts** — a push notification when a token you hold develops a new red flag (dev wallet starts selling, liquidity pulled).
2. **Share-to-check** — tap *Share* on any token link in X or a wallet → instant report.
3. **Home-screen widget** with your wallet's risk score.
4. **Safe swap** — Jupiter swap that re-checks the token you are buying and blocks high-risk ones.
5. **Address check** before you send funds (fresh / flagged / look-alike addresses).
6. **Solana dApp Store** release for Seeker.
7. **Pro tier** paid in USDC via Solana Pay: deep holder analysis, insider clustering, alerts.

---

Data provided by [CoinGecko](https://www.coingecko.com/en/api).
