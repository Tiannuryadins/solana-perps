# Odds — Prediction Markets on Solana + AI Market-Maker

Built for the **Solana "Perps and Prediction Markets" Hackathon** (1–5 Dec 2026, devnet only).
Trade YES/NO shares on crypto-price outcomes, priced by the **pm-AMM** (PREDICT), with an
AI agent that seeds markets, provides liquidity, and resolves them automatically from
public price feeds.

- **Live demo (devnet):** https://tiannuryadins.github.io/solana-perps/ (after Pages publish)
- **Program used:** pm-AMM `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (already live on devnet — no custom program deployed)
- **Collateral:** mock USDC (mUSDC) `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` — devnet only, no real money.

## What it is

**Web app (`app/`)** — Vite + TypeScript. Browse live devnet markets, see YES/NO prices,
buy/sell shares, claim winnings. No wallet? Click **"Start trading instantly"** — a burner
wallet is created in your browser and funded automatically (1,000 mUSDC + 0.02 SOL from the
pm-AMM faucet), so judges trade in one tap. Phantom/Solflare via wallet-adapter also supported.

**AI agent (`agent/`)** — Node (CommonJS). Seeds curated crypto-price markets (e.g.
"SOL closes above $75 on Dec 5?"), provides liquidity, market-makes against a public price
feed (CoinGecko → Coinbase → Kraken fallback), and **auto-resolves** markets after expiry
from the closing price — with the source, price, and timestamp logged as evidence
(`agent/resolutions.jsonl`). This fixes pm-AMM's known weakness: centralized manual resolution.

## Why pm-AMM (for the PREDICT bounty)

pm-AMM is the core of the product, not a side feature: every price, swap, LP deposit, and
settlement goes through it. It is the technically right AMM for outcome tokens (uniform LVR;
a generic constant-product/LMSR AMM is worse for YES/NO shares — see the Paradigm paper).
Bonus: while building we found and fixed a real pricing bug in the official docs — see below.

## Genuine finding: the official price formula is wrong for stale markets

The docs say `L_eff = lZero * sqrt(endTs - now)`. That is only true for a market accrued
seconds ago. The program accrues lazily (permissionless `accrue`); stored reserves are
consistent with the L of the **last accrual**, not of `now`. The correct formula is
`L_eff = lZero * sqrt(endTs - lastAccrualTs)`, and the executable price is
`Phi((y-x)/L_accrual)`.

Verified live against devnet on 1 Dec 2026 (script: `verify-pricing.cjs`, 1,975 markets,
113 live): mean invariant residual **45,536,845.7** (now-based) vs **2.6** (accrual-based);
market #211420126205125 shows 67.27% (wrong) vs 63.76% (right), residual 10,761,275.9 vs 3.1.
The app uses the corrected formula everywhere. Freshly-created markets agree under both.

## Repo layout

```
app/            web app (Vite + TS) — see app/README.md
agent/          AI market-maker + auto-resolver (Node CJS) — see agent/README.md
research/       hackathon rules + PREDICT pm-AMM research
quickstart/     official pm-AMM quickstart (verification only, throwaway wallet)
ARCHITECTURE.md architecture + build plan + risks
verify-pricing.cjs  independent check of the price-formula correction
```

## Run it

```bash
# web app
cd app && npm install && npm run dev      # dev server
npm run build                              # production build -> dist/ (GitHub Pages)

# agent (dry-run: no transactions)
cd agent && npm install && npm test        # 17 unit tests
DRY_RUN=1 node agent.cjs                  # seed plan + MM quotes + simulated resolves
LIVE=1 node agent.cjs                     # real devnet transactions (needs >= 0.05 SOL)
```

## Status (1 Dec 2026)

- Web app: `npm run build` passes; smoke-tested; live devnet reads verified (1,975 markets).
- Agent: 17/17 unit tests pass; DRY_RUN verified with real CoinGecko prices.
- **Not yet verified live:** any on-chain transaction (buy/sell/create/resolve/claim). Devnet
  wallets hold 1,000 mUSDC each but 0 SOL — the pm-AMM faucet's SOL reserve is empty and the
  Solana CLI airdrop is rate-limited on this VM's shared IP. Unblock: claim 2 SOL at
  faucet.solana.com for `9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx`, then run the agent
  LIVE + trade in the app for the end-to-end demo.

## Disclosure

All application code was written during the hackathon period (1 Dec 2026) with the help of an
AI coding assistant (Muse, Meta's personal AI agent). No pre-existing application code was
reused. Third-party code (pm-AMM SDK/program, Solana web3.js, Vite) is used as documented
dependencies. The pm-AMM program itself is the open-source MIT implementation by PREDICT
(sparkfun-labs/pm-amm) — we did not write or deploy it; we integrate it via its public SDK.

## License

Apache-2.0 — see [LICENSE](LICENSE).
