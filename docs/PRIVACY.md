# Token Scout — Privacy Policy

_Last updated: 12 December 2026_

Token Scout is a read-only risk scanner for Solana tokens. It has no user accounts, no sign-up, no analytics, no ads and no tracking SDKs.

## What leaves your phone

| When                                                                                              | What is sent                                                                                                                                                                                                                               | Where                                    |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| You check a token (typed, pasted, scanned, shared into the app, or opened from Radar / Watchlist) | The token (or pool) address                                                                                                                                                                                                                | Our proxy `token-scout-proxy.vercel.app` |
| You open Radar                                                                                    | Only the list type (`trending` or `new`)                                                                                                                                                                                                   | Our proxy                                |
| Currency switch                                                                                   | A request for exchange rates (no personal data)                                                                                                                                                                                            | Our proxy                                |
| Watchlist alerts are on                                                                           | The addresses of your starred tokens, re-checked about every 15 minutes in the background (when Android allows)                                                                                                                            | Our proxy                                |
| "Check my wallet"                                                                                 | Your **wallet address** goes only to the public Solana RPC (`api.mainnet-beta.solana.com`) to list your token balances. The proxy then receives only the **token mint addresses** you hold (up to 20), not your wallet address or balances | Solana RPC, then our proxy               |

The proxy forwards the token address to CoinGecko / GeckoTerminal, a Solana RPC provider and Jupiter's token list to build the report. It keeps a short in-memory cache of reports (about 1–10 minutes) and stores nothing else. Like any web host, Vercel may keep standard request logs (such as IP address and requested URL); we do not use them to identify or track you.

## What stays on your phone

- Watchlist (starred tokens and their last score) and alert settings — stored locally (MMKV), never sent anywhere except the token addresses re-checked as described above.
- Network (cluster) selection — stored locally.
- Recent checks and the chosen currency — kept in memory for the current session only.

Uninstalling the app deletes all of it.

## Permissions

- **Camera** — only to scan QR codes with token addresses. Images are not saved or sent.
- **Notifications** — only for watchlist alerts (a starred token's score drops by 10+ or its rating gets worse). You can turn alerts off in Settings.
- **Fingerprint / face / screen lock** — asked before signing or recording a verdict, handled by Android; Token Scout never sees biometric data.

## Wallet

Connecting a wallet is optional and goes through Solana Mobile Wallet Adapter. Token Scout never sees your private keys or seed phrase, and every wallet request needs your confirmation in the wallet app.

On a token report the app can ask your wallet to (after your fingerprint / face / screen lock, if the phone has one):

- **Sign verdict (free)** — sign the short verdict text shown on screen (token, address, score, date). No transaction, no fee.
- **Record onchain (memo)** — only if you tap it: send a transaction with that same verdict text as a memo. This is public on the Solana blockchain and costs a small network fee.

The Wallet tab reads the connected address's balance and recent activity from the Solana RPC of the selected network (Devnet by default). The Tools tab contains example wallet requests (sign in, sign a message you type, sign / send a memo transaction) on the selected network; they run only when you tap them.

Token Scout never asks your wallet to transfer tokens or grant approvals.

## Children

Token Scout is not intended for children under 18.

## Contact

Questions: open an issue in the project repository.
