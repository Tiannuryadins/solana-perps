# SUBMISSION DRAFT — Solana "Perps and Prediction Markets" Hackathon

**Status: DRAFT — belum submit. E2E live SELESAI 1 Des 08:37 WIB (create → trade → resolve → claim, semua finalized); repo lokal siap publish; demo Pages menunggu publish.**
**Deadline kerja: 5 Des 21:00 UTC = 6 Des 04:00 WIB** (didukung Web3Voyager + KuCoin; BELUM terverifikasi
di halaman resmi — cek ulang dari akun login setelah launch 1 Des ~20:00 WIB).

## Form values (draft)

- **Project title:** Odds — Prediction Markets on Solana + AI Market-Maker
- **Tagline:** Trade YES/NO on crypto prices via the pm-AMM, with an AI agent that seeds markets, makes markets, and resolves them automatically.
- **Tracks:** Main track ($100K) + PREDICT bounty $1K "Best use of the pm-AMM" (pilih maks 3 sponsor tracks; bounty ini yang ke-2).
- **Repo:** https://github.com/Tiannuryadins/solana-perps (BELUM publish — publish via browser web-UI; repo lokal `~/workspace/solana-perps/`)
- **Live demo:** https://tiannuryadins.github.io/solana-perps/ (BELUM live — Pages aktif setelah repo publish)
- **Video:** pitch video maks 3 mnt (OPSIONAL per panduan platform — minimum submit hanya satu link; video tetap disarankan, dibuat user)

## Description (draft)

### Inspiration
Prediction markets are the most honest price-discovery machine ever built — but on Solana they
usually die at two points: nobody seeds the market, and nobody resolves it. Resolution is
centralized and manual, so markets rot unresolved. We built the missing loop: an AI agent that
seeds the market, makes the market, and resolves it from public prices — on top of the pm-AMM,
the AMM actually designed for outcome tokens.

### What it does
Odds is a devnet prediction market for crypto prices:
- **Trade YES/NO** on questions like "SOL closes above $75 on Dec 5?" — priced by the pm-AMM
  (PREDICT), settled on-chain (1 winning token = 1 mUSDC).
- **One-tap trading for judges:** no wallet needed — a burner wallet is created in the browser
  and funded automatically (1,000 mUSDC + 0.02 SOL), so anyone can trade immediately.
  Phantom/Solflare also supported.
- **AI market-maker:** seeds curated markets, provides liquidity, and nudges prices toward its
  belief from public price feeds (CoinGecko → Coinbase → Kraken).
- **Auto-resolver:** after expiry the agent resolves the market from the closing price and logs
  the source, price, and timestamp as auditable evidence.

### How I built it
Web app (Vite + TypeScript) on `@pm-amm/sdk` v0.2.0 against the pm-AMM program already live on
devnet (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, mock USDC collateral). No custom
program — the pm-AMM IS the AMM. Agent in Node (CommonJS) using the same SDK + offline pricing
math. While building we found a real bug in the official docs: the price formula
`L_eff = lZero·sqrt(endTs - now)` is wrong for markets that haven't been accrued recently —
the stored reserves are only consistent with `L_eff = lZero·sqrt(endTs - lastAccrualTs)`.
Verified live on 1,975 devnet markets (mean invariant residual 45.5M vs 2.6); the app uses the
corrected formula.

### Challenges
Two infrastructure fights: (1) this VM's WebSocket to devnet is broken, so all Node-side
confirmation uses HTTP polling instead of subscriptions; (2) devnet SOL is currently
unobtainable here (CLI airdrop rate-limited on the shared IP, pm-AMM faucet SOL reserve empty)
— wallets hold 1,000 mUSDC but 0 SOL, so live transactions are verified as far as funding
allows and the end-to-end demo runs once SOL lands.

### What's next
Live seeding + trading once funded; more market types (multi-outcome, group markets); a
dispute window before auto-resolution finalizes; mainnet when the pm-AMM is audited.

## Checklist

- [x] Riset rules + deadline kerja (5 Des 21:00 UTC — belum verifikasi resmi)
- [x] Riset PREDICT pm-AMM — keputusan PAKAI
- [x] Web app build lolos + smoke test + live devnet reads (1.975 market)
- [x] Agent 17/17 unit test + DRY_RUN harga feed nyata
- [x] Koreksi formula harga terverifikasi independen (script `verify-pricing.cjs`)
- [x] README + LICENSE (Apache-2.0) + .gitignore (keys/ tidak ke-commit)
- [x] SOL devnet untuk admin wallet (SELESAI — user klaim 2,5 SOL dari HP 1 Des 08:21 WIB, terverifikasi CLI)
- [x] Agent LIVE: 2 pasar kurasi aktif hingga 5 Des 21:00 UTC — SOL >$75 (marketId 53818816772440, createSig 284z9guH…) + BTC >$60.000 (marketId 59248247624666, createSig 2DEpvgYM…) — agent/markets.json
- [x] E2E live SELESAI 1 Des 08:30–08:37 WIB: burner beli YES 5 mUSDC → 4,900224 YES (sig 4uuEeZPa…), resolve YES @ SOL $72,09 CoinGecko (sig 27icq5bm…), claim +4,900224 mUSDC (sig 5Vf4BkpC…), semua finalized — agent/e2e-live-result.json
- [ ] Publish repo ke GitHub (browser web-UI) + aktifkan Pages + cek demo URL
- [ ] User: cek jam tutup resmi dari akun login (setelah launch)
- [ ] User: video pitch (opsional, maks 3 mnt)
- [ ] User: submit via hackathons.solana.com sebelum deadline
