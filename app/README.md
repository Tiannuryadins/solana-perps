# Odds — Solana Devnet Prediction Markets (pm-AMM)

Trade YES/NO shares on crypto price questions on **Solana devnet**, powered by
PREDICT's **pm-AMM** program. Prices move along the pm-AMM curve; settlement is
on-chain (1 winning token = 1 mUSDC).

> **⚠ Devnet only — mock USDC (mUSDC), no real money.**
> Markets resolve manually by their creator (or the Odds auto-resolver agent).
> There is no oracle yet, and the pm-AMM program has no third-party audit.

Built for the Solana **“Perps & Prediction Markets” hackathon** (1–5 Dec 2026).

## How a judge tries it (60 seconds, no wallet needed)

1. Open the app (GitHub Pages: `https://tiannuryadins.github.io/solana-perps/`).
2. Click **“⚡ Start trading instantly”**.
   - A devnet-only burner wallet is created in your browser (localStorage) and
     auto-funded by the pm-AMM faucet with **1,000 mUSDC + 0.02 devnet SOL**.
   - No extension, no popup, no sign-up.
3. Pick a live market, enter an amount, click **Buy YES** or **Buy NO**.
   The quote already includes the 2% pm-AMM swap fee + 1% slippage tolerance.
4. After a market ends and its creator resolves it, winners click
   **Claim winnings** (1 mUSDC per winning token).

Have Phantom or Solflare instead? Click **Connect Phantom / Connect Solflare**
(devnet). The burner wallet and extension wallets use the same trading code.

## Run it locally

```bash
cd app
npm install
npm run dev      # http://localhost:5173/solana-perps/
npm run build    # type-check + production build into dist/
npm run preview  # serve the production build locally
```

## What it does

- **Market list** — live markets from `client.fetchAllMarkets()`, filtered to
  unexpired + unresolved, sorted by expiry; resolved markets shown separately.
  Prices are live from `priceFromReserves` (`@pm-amm/sdk/math`).
- **Market detail** — YES/NO prices, countdown, your YES/NO position and mUSDC
  balance, buy/sell with a live quote, claim winnings when resolved.
- **Create market** — question, duration (≥ 5 min), initial YES price, mUSDC
  liquidity deposit. The creator becomes the resolution authority and can
  resolve YES/NO after expiry from the detail page.
- **Burner wallet kit** — one-tap trading for visitors without a wallet
  (adapted from the official pm-AMM burner example, MIT).

## Tech

- Vite + TypeScript (vanilla, no framework) + `@pm-amm/sdk@0.2.0`
- `@solana/web3.js@1.99` (single copy), `@anchor-lang/core@1.2`,
  `@solana/spl-token`, wallet-adapter adapters (Phantom, Solflare — used
  directly, no React), `bs58`, `vite-plugin-node-polyfills` (Buffer).
- Static site, base path `/solana-perps/` (GitHub Pages).

## Devnet constants

| Item | Value |
|---|---|
| pm-AMM program | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Collateral (mUSDC, 6 dp) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| RPC | `https://api.devnet.solana.com` |
| Faucet | `POST https://pm-amm-devnet.vercel.app/api/faucet` |

Config lives in `src/config.ts`. No private key of any kind is bundled in this
app; the only keypair that ever exists is the devnet burner key the visitor's
own browser creates for itself.

## Known limits (honest)

- **Pricing correction (verified live 1 Dec 2026):** the official quickstart
  prices markets with `L_eff = lZero·√(endTs − now)`, but on-chain reserves
  only satisfy the pm-AMM invariant with `L_eff = lZero·√(endTs −
  lastAccrualTs)` — the program accrues lazily, and accrual is
  price-preserving. Using `now` overstates prices by up to ~7 points on stale
  markets (e.g. 67.27% vs the true 63.76% on one live market; invariant
  residual −10,752,095 vs −3). Odds uses the accrual-based `L_eff`, verified
  against all 112 live devnet markets (max invariant residual 45 on ~1e8
  scale, i.e. float noise). Sell quotes invert the buy curve numerically.
- **Live transactions were NOT tested from this VM**: the devnet wallets here
  hold 0 SOL (pm-AMM faucet SOL reserve empty + Solana CLI airdrop
  rate-limited), so no `send.*` call could be executed during the build.
  `npm run build` passes and the UI smoke-tests against the devnet RPC
  (market list loads live). Real buy/sell/claim/create flows need a funded
  devnet wallet (0.02+ SOL) in a browser — the burner faucet path does exactly
  that for judges.
- Resolution is centralised by design in pm-AMM (creator resolves). The Odds
  auto-resolver agent (see `../agent/`) resolves curated markets from public
  price feeds with a logged price proof.
