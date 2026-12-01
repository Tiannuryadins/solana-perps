# Odds agent — AI market-maker + auto-resolver (pm-AMM, Solana devnet)

Node CommonJS agent for the "Odds" prediction market (Solana "Perps and
Prediction Markets" hackathon, 1–5 Dec 2026). It seeds curated crypto-price
markets on the live PREDICT pm-AMM program, makes markets against a public
price feed, keeps LP accounting current (`accrue`), and resolves expired
markets automatically from the same feed — the pm-AMM's own resolution is
manual/centralised, so the auto-resolver is the product's differentiator.

**Devnet only. No mainnet, no money, no submits from this agent.**

## Files

| File | What it is |
|---|---|
| `agent.cjs` | Main agent: `seedMarket`, `provideLiquidity`, `mmLoop`, `keeper`, `autoResolve`, LIVE balance guard, HTTP-poll confirmation |
| `price.cjs` | Price feeds (CoinGecko → Coinbase → Kraken → CoinGecko-via-proxy → Binance), implied probability, strike picker, `minOut = 0.98 × quote` |
| `confirm.cjs` | `waitForConfirmation` — polls `getSignatureStatuses` over HTTPS (the VM's devnet WebSocket is dead; never use `confirmTransaction` here) |
| `agent.test.cjs` | 17 unit tests, no network/wallet/tx (`npm test`) |
| `run-dry-run.log` | Evidence: full DRY_RUN end-to-end run, 1 Dec 2026 ~08:07 WIB |
| `resolutions.jsonl` | Resolution evidence log (market, outcome, close price, source, timestamp, signature). Entries written by the dry-run are marked `"dryRun": true` |
| `markets.json` | Created by LIVE seeding (marketId, PDA, strike, endTs). Absent until the first real market exists |

## Install

```bash
cd ~/workspace/solana-perps/agent
export TMPDIR=$HOME/workspace/tools/tmp
npm_config_proxy="$HTTPS_PROXY" npm_config_https_proxy="$HTTPS_PROXY" npm install
```

Single copy of `@solana/web3.js` (1.99.0, deduped — two copies break
`instanceof PublicKey`). Never write the proxy URL into any file.

## Run

```bash
# Dry run (default) — logs what WOULD happen, sends nothing:
DRY_RUN=1 node agent.cjs [seed|mm|keeper|resolve|all]

# Live — real devnet transactions (refuses to start below 0.05 SOL):
LIVE=1 node agent.cjs [seed|mm|keeper|resolve|all]
```

## Env vars

| Var | Default | Meaning |
|---|---|---|
| `MARKET_EXPIRY_ISO` | `2026-12-05T21:00:00Z` | Market expiry (claimed close; official deadline still being verified) |
| `RPC_URL` | `https://api.devnet.solana.com` | Devnet RPC |
| `WALLET` | `../keys/devnet-admin.json` | Admin keypair (mode 600; read at runtime only, secret never logged) |
| `SEED_DEPOSIT_USDC` | `50` | mUSDC bundled into `createMarket` |
| `LP_DEPOSIT_USDC` | `50` | Extra `depositLiquidity` after seeding |
| `MM_THRESHOLD_PCT` | `3` | Min \|feed prob − AMM price\| that triggers a corrective swap |
| `MM_SWAP_USDC` | `5` | Size of each corrective swap |

## How it works

**Seed plan.** Live spot is fetched first; strikes are the next round number
above spot (SOL steps of $5, BTC steps of $1,000). The seed price is the
feed-implied probability `P(close > strike)` under a driftless lognormal
(annual vol SOL 80%, BTC 60% — assumptions, documented in `price.cjs`),
converted to bps and clamped to the on-chain range [100, 9900].
Example from the 1 Dec dry run (SOL $72.03, BTC $59,338):
`SOL closes above $75 on 2026-12-05?` → 31.4% → 3137 bps;
`BTC closes above $60,000 on 2026-12-05?` → 42.3% → 4226 bps.

**Market-making.** Each pass compares the feed-implied probability with the
AMM price (`priceFromReserves`). If the gap exceeds the threshold, it swaps
toward the feed (buy YES if YES is underpriced, buy NO otherwise). Quotes
come from the SDK's offline `estimateSwapOutput`; `minOut = 0.98 × quote`
(the 2% USDC-leg fee, plus slippage guard). LIVE re-quotes against real
on-chain reserves fetched from the market account.

**Pool-state gotcha (found by the tests, 1 Dec).** `estimateSwapOutput`
needs reserves satisfying the pm-AMM invariant — with `u = Φ⁻¹(p)`:
`y = L·(u·p + φ(u))`, `x = y − L·u`. At 50%, `x = y = 0.3989·L`, **not**
`L/2`. An arbitrary `x = y = L/2` triple makes the SDK clamp the quote
output to 0. `reservesForPrice()` in `agent.cjs` builds consistent states;
the unit test round-trips them through `priceFromReserves`.

**Keeper.** Permissionless `accrue` per market (`send.accrue`), which keeps
`L_eff` / LP accounting current.

**Auto-resolver.** For each market whose `endTs` has passed and which is not
yet `resolved` on-chain: fetch the closing price (with source + timestamp),
`yes` iff `close > strike` (ties resolve `no` — "above" is strict), call
`send.resolveMarket(market, outcome)`, and append the evidence to
`resolutions.jsonl`. LIVE re-checks `resolved` on-chain first, so a market
is never resolved twice.

## Price feeds — what works from this VM (tested live, 1 Dec 2026)

| Source | Direct `fetch` | Via proxy (`undici` ProxyAgent) |
|---|---|---|
| CoinGecko `/simple/price` | ✅ (primary) | ✅ |
| Coinbase Exchange ticker | ✅ | — |
| Kraken ticker | ✅ | — |
| Binance `/api/v3/ticker/price` | ❌ HTTP 451 geo-block | ❌ HTTP 451 geo-block |

Order tried: CoinGecko → Coinbase → Kraken → CoinGecko-via-proxy → Binance.
The dry run proved the fallback works: one resolve leg fell back to
Coinbase when CoinGecko missed. No API keys anywhere.

## Verified status (1 Dec 2026 ~08:07 WIB)

- ✅ `npm install` clean, single `@solana/web3.js`, SDK math verified
- ✅ Unit tests: 17/17 pass (`npm test`)
- ✅ DRY_RUN end-to-end: seed plan → MM quotes → simulated resolve, with
  real feed prices (SOL $72.03, BTC $59,338, CoinGecko) — see `run-dry-run.log`
- ✅ On-chain read works with 0 SOL: devnet has 1,974 markets, 113
  unresolved & unexpired; sample market YES price 67.26% via `priceFromReserves`
- ✅ LIVE guard verified: `LIVE=1` with 0 SOL aborts before any send
  (`LIVE ABORTED ... No transaction was sent.`), exit 1, no `markets.json`
- ✅ LIVE E2E verified 1 Dec 2026 ~08:37 WIB (after the user claimed 2.5 SOL
  from the phone faucet): seed SOL + BTC markets, LP deposits, MM pass (hold —
  AMM prices matched the feed), keeper accrue, burner trade, short-market
  create → trade → resolve → claim — ALL with real devnet txs (see
  `e2e-live-result.json` + `e2e-resume.json`). Test market resolved YES
  (SOL close $72.09 vs strike $1); burner claimed 4.9002 mUSDC back from a
  5 mUSDC YES buy. Admin LP residuals claimed too.
- ✅ Two live fixes found during E2E (both in-repo):
  - SDK sends confirm internally via `connection.confirmTransaction` (WS) —
    times out after 30s on this VM even when the tx finalized. Fixed by
    patching the connection to HTTP polling (`patchConnection` in
    `confirm.cjs`, used by `agent.cjs` + E2E scripts). First proof: SOL
    createMarket tx `284z9guH…` finalized while the SDK threw the timeout.
  - `send.accrue` uses CU.DEFAULT (400k) and the program exceeds it on
    long-duration markets ("consumed 399850 of 399850"). Fixed with
    CU.HEAVY (1.4M) retry in `keeper()`; both accrues finalized. (Second
    accrue minutes later fits 400k — cost scales with time since last
    accrual. Accrue is NOT on the critical path for trade/resolve/claim.)
- ⚠️ E2E incident: the first `e2e-live.cjs` run was SIGTERM'd ~2 min in
  (during the 10-min expiry wait) — long backgrounded execs do not survive
  here. Its in-memory burner #1 (`7xy68dau…`) is LOST with the process; its
  YES positions (~5 test + ~15 SOL market) are stranded (~10 devnet mUSDC,
  negligible). Recovered via `e2e-resume.cjs` with burner #2
  (`DEJ7VDXa…`, keypair persisted to `keys/e2e-burner.json`, mode 600).
  Lesson: never run waits >~110s in one exec; poll in short steps.
- Not yet run: `mm` corrective swap in LIVE (no gap >3% seen yet — prices
  track the feed); resolving the real SOL/BTC markets (expiry 5 Dec 21:00
  UTC); `fetchAllMarkets` full-scan cost/latency under a loop.
