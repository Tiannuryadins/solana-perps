# Solana "Perps and Prediction Markets" — Arsitektur & Rencana Build

**Tanggal:** 1 Des 2026 · **Build window:** 1–5 Des 2026 · **Deadline submit (kerja): 5 Des 21:00 UTC = 6 Des 04:00 WIB** — didukung 2 sumber sekunder independen (Web3Voyager + KuCoin), TAPI tidak ada di halaman resmi (fetch 1 Des: halaman hanya tulis launch Dec 1, tanpa timeline/rules). Klaim 8 Des: tanpa bukti. **Tandai belum terverifikasi resmi — cek ulang dari akun login user setelah launch.**
**Status:** riset rules + PREDICT selesai → PAKAI pm-AMM. Quickstart: faucet mUSDC TERBUKTI (1.000 mUSDC masuk), tapi konfirmasi WS gagal + SOL 0 (lihat blocker). Build web app + agent sedang jalan (2 subagent paralel).

## Fakta resmi terbaru (1 Des 08:02 WIB, dari user + halaman resmi)
- User SUDAH terdaftar: tombol "Registered" centang, login @tiannuryadins via tian.nuryadin@gmail.com.
- Prize pool $101.000 ($100.000 main track + $1.000 bounties) · Registered 1.032 · Submissions 0 · status SCHEDULED · **launch ~20:00 WIB 1 Des** ("Launches Dec 1, 2026 in about 12 hours").
- Build window 1–5 Des konsisten dengan deadline klaim 5 Des 21:00 UTC.

## Keputusan kunci

1. **PAKAI pm-AMM PREDICT, jangan bangun AMM sendiri.** Alasan (riset `research/predict-pmamm.md`):
   - Program Anchor sudah live di devnet (dan mainnet) dengan program ID sama — tanpa deploy.
   - SDK TS `@pm-amm/sdk` v0.2.0 (npm terverifikasi ada), repo MIT `sparkfun-labs/pm-amm`, docs + `HACKATHON.md` + quickstart resmi.
   - Bounty PREDICT $1K mensyaratkan pm-AMM sebagai inti produk (bukan mock/sampingan). Hadiah berupa investasi $1K + dukungan raise s.d. $25K di Backable; penjurian berbobot terbesar pada traction nyata (user, trade, volume, fee on-chain).
   - AMM sendiri (LMSR/constant-product tiruan) menutup bounty + lebih buruk secara teknis untuk outcome token.
2. **Tidak ada program Anchor kustom.** Semua on-chain (create market, swap, LP, resolve, claim) lewat program pm-AMM via SDK. Install avm/Anchor DIBATALKAN (proses di-kill) — tidak dibutuhkan.
3. **Diferensiasi = auto-resolver + AI market-maker.** Kelemahan resmi pm-AMM adalah resolusi manual terpusat (creator yang resolve). Kami bangun resolver otomatis berbasis feed harga publik + MM agent yang seeding market & sediakan likuiditas.

## Konstanta devnet (terverifikasi dari docs; live-nya dibuktikan quickstart)

| Item | Nilai |
|---|---|
| Program pm-AMM | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Collateral mock USDC (mUSDC, 6 dp) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` |
| RPC devnet | `https://api.devnet.solana.com` |
| Faucet | `POST https://pm-amm-devnet.vercel.app/api/faucet` → 1.000 mUSDC + 0,2 SOL (limit 1 klaim/dompet/jam) |
| App referensi | https://pm-amm-devnet.vercel.app |

## Produk: "Odds" — prediction market harga crypto + AI market-maker

**Konsep:** web app trading saham YES/NO atas pasar harga crypto ("SOL > $200 pada 5 Des 21:00 UTC?", "BTC > $100K?"). Harga bergerak via pm-AMM. Settlement on-chain via pm-AMM (`claimWinnings` 1 mUSDC per winning token). AI agent membuat/seeding pasar, sediakan likuiditas, dan me-resolve otomatis dari feed harga publik.

**Kenapa pasar harga crypto:** resolver otomatis jadi jujur & terverifikasi (harga publik di expiry) — bukan klaim subjektif.

### Komponen

```
~/workspace/solana-perps/
  research/            hackathon-rules.md, predict-pmamm.md
  keys/                devnet-admin.json (pubkey 9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx) — JANGAN commit
  quickstart/          verifikasi resmi (throwaway wallet, bukan deliverable)
  app/                 web app Vite + TS (deliverable utama)
  agent/               AI market-maker + auto-resolver, Node CJS (deliverable)
  ARCHITECTURE.md      file ini
```

### 1. Web app (`app/`) — Vite + TypeScript, static, GitHub Pages
- Stack: Vite + TS + `@pm-amm/sdk` + `@solana/web3.js` + wallet-adapter (devnet) + **burner wallet kit** (dompet browser otomatis terdanai 1.000 mUSDC + 0,02 SOL — juri trading sekali tap tanpa install wallet).
- Fitur: daftar market live (`fetchAllMarkets`, filter `endTs`/resolved), detail market (harga live dari `priceFromReserves`, chart sederhana), buy/sell YES/NO (quote `estimateSwapOutput` × 0,98 untuk fee 2%), claim winnings, buat market (opsional, dari admin wallet untuk kurasi).
- Gotcha SDK: CommonJS (`require()`/`.cjs` untuk Node; Vite butuh polyfill `Buffer`); `send.*` unit HUMAN USDC kecuali `send.swap`/`send.redeemPair` (raw 6-dp); satu copy `@solana/web3.js` saja; durasi market ≥ 300 detik.
- Deploy: `npm run build` → `dist/` → GitHub Pages (repo `tiannuryadins/solana-perps`, publish via browser web-UI oleh parent/user).

### 2. AI market-maker + auto-resolver (`agent/`) — Node CJS
- Proses Node + `@pm-amm/sdk` (bukan Rust — tidak ada SDK Rust resmi).
- Tugas:
  - **Seed markets:** buat market kurasi (harga crypto, expiry 5 Des 21:00 UTC / sebelum deadline) dengan likuiditas awal dari admin wallet.
  - **Market-making:** `depositLiquidity`, swap berkala mengikuti belief dari feed harga (harga spot publik → probabilitas implisit), quote via `@pm-amm/sdk/math` offline.
  - **Keeper:** panggil `accrue` permissionless berkala.
  - **Auto-resolver:** setelah `endTs`, ambil harga penutupan dari feed publik (CoinGecko/Binance public API via proxy), `send.resolveMarket(market, "yes"|"no")`, log bukti harga + tx.
- Feed harga: API publik gratis tanpa key (CoinGecko `/simple/price` atau Binance `/api/v3/ticker/price`); fallback antar keduanya; catat sumber + timestamp tiap resolusi agar juri bisa audit.

### 3. Dompet devnet
- Admin/creator + MM agent: `keys/devnet-admin.json` (9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx), mode 600, TIDAK PERNAH di-commit. Didanai via faucet pm-AMM (1.000 mUSDC + 0,2 SOL/jam) — airdrop CLI Solana sedang rate-limit (IP egress bersama), jangan andalkan.
- Juri/pengunjung: burner wallet kit (otomatis, terdanai via faucet yang sama).

## Rencana build (berurutan)

| Tahap | Kerja | Verifikasi |
|---|---|---|
| 0. DONE | Riset rules (deadline) + riset PREDICT | 2 file di `research/` |
| 1. Sekarang | Quickstart resmi: faucet + create + buy YES | Market live di devnet explorer + tx hash |
| 2. Paralel | (a) Web app Vite+TS; (b) agent MM + resolver | Build lolos, unit test math/quote lolos |
| 3. Integrasi | Agent seed market kurasi → web app trading via burner wallet | Transaksi devnet nyata end-to-end |
| 4. E2E | create → trade → resolve (auto) → claim, semua di devnet | Tx hash tiap langkah + saldo mUSDC berubah |
| 5. Demo | Build Pages + README + SUBMISSION draft | Demo URL live, repo siap publish via browser |
| 6. Lapor parent | Status + link + yang kurang (user: registrasi, video, submit) | — |

## Status akhir tahap build (1 Des ~08:20 WIB)
- [x] Tahap 0–2 SELESAI + terverifikasi independen (lihat bawah).
- [ ] Tahap 3–4 TERBLOKIR: 0 SOL devnet (faucet pm-AMM reserve kosong, CLI airdrop rate-limit).
- [x] Tahap 5 SEBAGIAN: README + SUBMISSION.md + LICENSE + .gitignore siap; Pages menunggu repo publish.

### Verifikasi independen oleh koordinator
- Agent: `npm test` dijalankan ulang → **17/17 lolos**; log DRY_RUN dibaca (harga feed nyata SOL $72,03 / BTC $59.338).
- Web app: `npm run build` dijalankan ulang → **lolos 4,56 dtk**; dist/ lengkap; scan bundle bersih (pubkey admin 0 hit, tanpa secret).
- **Koreksi formula harga terverifikasi independen** (`verify-pricing.cjs`, 1.975 market, 113 live): mean residual now-based 45.536.845,7 vs accrual-based 2,6; market #211420126205125: 67,27% vs 63,76% — persis klaim builder. Ini diferensiasi nyata untuk submission (dan layak dilaporkan ke PREDICT).

## Yang TIDAK dilakukan
- Tidak ada program Anchor kustom, tidak ada deploy program (hemat ~1–2 hari + risiko toolchain).
- Tidak ada mainnet (devnet only), tidak ada uang keluar, tidak ada seed/private key user dipakai.
- Tidak ada submit (itu langkah user via parent), tidak ada repo GitHub via connector (publish via browser web-UI).

## Syarat submit (riset rules 1 Des — `research/hackathon-rules.md`)
- Platform: **hackathons.solana.com sendiri** (bukan Colosseum/DoraHacks/Devpost). Alur: sign in wallet/Google → register → Submit Project di halaman event → pilih maks 3 sponsor tracks. Proyek private sampai judging selesai.
- Yang diminta (panduan platform, semua Optional): GitHub repo, live demo (devnet/mainnet), pitch video maks 3 mnt, technical video 5 mnt, team members, sponsor tracks. **Video TIDAK wajib** — syarat minimum: setidaknya satu link. "Late submissions aren't accepted."
- Eligibility: untuk semua orang; solo maupun tim boleh; satu submission per tim; tidak ada batas negara/KYC di halaman resmi.
- Penilaian main track: kriteria tidak dipublikasikan; juri Solana Foundation, skor 1–10. Preseden: "could this be a real app people will actually use?" (real user/problem, demo end-to-end, alasan di Solana, kualitas eksekusi).
- Bounty PREDICT $1K (investment + Backable raise s.d. $25K): kriteria Traction (bobot terbesar — user/trades/volume/fees on-chain riil), Why the pm-AMM, Narrative, Depth of integration, Product today, Standalone potential. Tanpa pemenang bila tidak ada yang memenuhi bar.
- Yang masih butuh user (HP login, setelah launch): (a) tanggal/jam tutup yang tampil di halaman login/countdown, (b) field persis form Submit Project, (c) halaman Terms/Rules tambahan bila muncul.

## Risiko terbuka
- Deadline resmi belum terverifikasi (riset rules selesai, laporan menunggu delivery) — patokan sementara 5 Des 21:00 UTC.
- **BLOKER SOL (1 Des ~08:05):** dompet devnet punya 1.000 mUSDC tapi 0 SOL → tidak bisa kirim transaksi apa pun.
  - Bukti: faucet pm-AMM `POST /api/faucet` untuk admin wallet kembalikan `{"ok":true,"amount":1000,"sol":0,"solSkipped":"reserve"}` (tx 5L3e6XqKXxwuXmzgdWzKrXVHMbzQc8wjeZ6HQLVz6mxMX7zjugskzgrVZ3hkn7ZxRJgy1M1bfC2thmKHHaBeoZoU); CLI `solana airdrop` rate-limit (IP egress bersama) untuk 2 dompet.
  - Unblock: (a) retry faucet pm-AMM tiap jam (reserve SOL bisa terisi lagi); (b) retry CLI airdrop berkala; (c) parent/browser klaim 2 SOL di faucet.solana.com untuk admin wallet `9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx` — jalur tercepat yang pasti.
  - Dampak: build code + dry-run tetap jalan; live E2E (create→trade→resolve→claim) menunggu SOL.
- **Gotcha VM — WebSocket devnet MATI:** `wss://api.devnet.solana.com` gagal (`ws error: write EPROTO ... wrong version number`) → `confirmTransaction` di @solana/web3.js timeout 30 dtk. Tx tetap TERKIRIM dan FINAL (cek via CLI `solana confirm` — tx quickstart 5yajuDnqz... terkonfirmasi Finalized). Semua script Node di VM ini WAJIB konfirmasi via HTTP polling `getSignatureStatuses`, jangan pakai WS/subscription. (Web app di browser juri tidak kena — WS jalan di browser mereka.)
- Faucet pm-AMM TERBUKTI: quickstart wallet 9PMADC4NYnuWnih7JuS9Mgs566B5Rqc3dqvsdZL3wHX6 terima 1.000 mUSDC (cek `spl-token accounts`).
- Fee 2% per swap; 50% fee ke creator market (kami dapat setengah fee market yang kami buat).
- Resolusi pm-AMM terpusat (creator = resolver) — kami mitigasi dengan auto-resolver transparan + log bukti harga.
- Repo pm-AMM kecil/baru (5 star, Sep 2026), tanpa audit — fallback: IDL `idl/pm_amm.json` + Anchor client langsung bila SDK bermasalah.
