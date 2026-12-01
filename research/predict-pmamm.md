# Riset Integrasi PREDICT pm-AMM — Solana "Perps and Prediction Markets" Hackathon

**Tanggal riset:** 1 Des 2026 (07:57 WIB) · **Build window:** 1–5 Des 2026, devnet only, gratis
**Bounty terkait:** "Best use of the pm-AMM by PREDICT Spark" — $1.000 (berupa INVESTASI, bukan grant; lihat §5)
**Rekomendasi singkat: PAKAI pm-AMM — jangan bangun AMM sendiri.** Alasan di §6.

---

## 1. Apa itu PREDICT dan pm-AMM

- **PREDICT** adalah implementasi open-source (MIT) dari **pm-AMM Paradigm** (paper Moallemi & Robinson, Nov 2024, https://www.paradigm.xyz/writing/pm-amm) di Solana — AMM yang dirancang khusus untuk outcome token (YES/NO), bukan AMM generik ala Uniswap/LMSR.
- Idenya: LP merugi dengan laju seragam (uniform LVR) di semua harga dan sepanjang umur market; varian dinamis menarik likuiditas seiring `√(T−t)` mendekati expiry sehingga LP rata-rata berakhir dengan ~setengah modal awal, bukan kehilangan semuanya.
- Satu program Anchor, USDC sebagai collateral (mainnet) / mock USDC (devnet). Binary YES/NO (seed 50% atau 1–99%), multi-outcome 2–32 outcome, commitment vault (crowdfund likuiditas), bet vault.
- Fee swap 2% di leg USDC (YES↔NO gratis), dibagi 50% market creator / 50% protokol (DAO treasury). Settlement: 1 winning token = 1 USDC, tanpa fee; pasangan YES+NO selalu bisa diredeem 1:1 untuk USDC. Setiap swap dicek solvabilitas on-chain (vault harus selalu menutup semua winning token yang beredar).
- **Bukan** produk Paradigm/MetaDAO/Solana Foundation — disclaimer resmi: PREDICT tidak berafiliasi/didukung mereka; paper Paradigm hanya dikreditkan sebagai mekanisme yang diimplementasikan. Proyek dijalankan Spark (justspark.fun) via futarchy di MetaDAO/Futard.io.
- **Keterbatasan resmi (§7 situs):** resolusi TERPUSAT (market creator/resolution authority yang memilih pemenang — belum ada oracle/timelock/dispute), single-key upgrade authority, TIDAK ADA audit pihak ketiga (meski ada 266 tes + solvabilitas on-chain). Untuk hackathon devnet ini tidak masalah; untuk mainnet nyata itu blocker.

**Sumber:**
- Situs resmi: https://predict-pm-amm.dev
- Paper: https://www.paradigm.xyz/writing/pm-amm
- Profil MetaDAO: https://metadao.fi/companies/predict
- Hackathon: https://hackathons.solana.com/hackathons/perps-and-prediction-markets

## 2. SDK yang tersedia

- **TypeScript SDK di npm: `@pm-amm/sdk`** — `pnpm add @pm-amm/sdk @solana/web3.js @anchor-lang/core @solana/spl-token`. Membungkus semua instruksi (typed reads, instruction builders, one-call helpers, pricing math tanpa dependensi chain via `@pm-amm/sdk/math`).
- **Repo GitHub:** https://github.com/sparkfun-labs/pm-amm (publik, MIT, dibuat 19 Sep 2026, 167 commit, 5 star, 3 fork per 1 Des 2026). Isi: `anchor/` (program Rust), `packages/sdk/`, `app/` (frontend Next.js referensi), `oracle/` (Python truth oracle), `examples/` (quickstart + burner wallet), `idl/pm_amm.json`, `HACKATHON.md`, `DEVNET.md`, `CLAUDE.md`, `llms.txt`.
- **Tidak ada crate Rust / SDK Python resmi** — hanya TypeScript. AI agent market-maker sebaiknya ditulis TypeScript/Node (atau memanggil SDK via Node), bukan Rust.
- ⚠️ **Belum terverifikasi langsung:** halaman npm `https://www.npmjs.com/package/@pm-amm/sdk` gagal dibuka saat riset (HTTP 403 dari npm). Keberadaan paket di npm hanya didukung oleh klaim situs resmi + HACKATHON.md + struktur repo (`packages/sdk/`). Verifikasi dengan `npm view @pm-amm/sdk` sebelum mengandalkan instalasi.
- ⚠️ **Diskrepansi jumlah instruksi antar sumber:** situs resmi bilang 34 instruksi; halaman MetaDAO (lebih lama) bilang 26; README repo merinci 15 instruksi inti (10 binary + 5 group-market) — sisanya kemungkinan instruksi vault/bet-vault/access-control. Angka 34 dari situs resmi adalah yang terbaru; jangan jadikan jumlah instruksi sebagai patokan.

## 3. Cara integrasi (ringkas)

**Tidak perlu deploy program sendiri — program SUDAH ter-deploy di devnet (dan mainnet) dengan program ID yang sama.**

| Konstanta devnet | Nilai |
|---|---|
| Program ID | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Collateral (mock USDC, mUSDC) | `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (6 desimal) |
| RPC | `https://api.devnet.solana.com` |
| Faucet API | `POST https://pm-amm-devnet.vercel.app/api/faucet` dengan `{"wallet":"<pubkey>"}` → 1.000 mUSDC (+ 0,2 SOL devnet bila dompet kekurangan; limit 1 klaim/dompet/jam, 429 bila kena limit) |
| App referensi (devnet, ada faucet) | https://pm-amm-devnet.vercel.app |

**Langkah (dari HACKATHON.md — "zero to live market, 5 menit"):**
1. `mkdir pm-amm-quickstart && cd pm-amm-quickstart`
2. `curl -sO https://raw.githubusercontent.com/sparkfun-labs/pm-amm/main/examples/quickstart-devnet/index.cjs` (+ `package.json` yang sama)
3. `npm install && node index.cjs` — script membuat `./devnet-wallet.json`, mendanai via faucet, membuat market dengan 50 mUSDC likuiditas, membeli YES, mencetak link market.
4. Pola kode kanonis (CommonJS — `@anchor-lang/core` adalah CJS, jadi `require()`/`.cjs` atau bundler; raw Node ESM gagal di `BN`):
   ```js
   const { PmAmmClient } = require("@pm-amm/sdk");
   const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
   await client.send.createMarket({ name, durationSecs: 3600, initialPriceBps: 5000, depositUsdc: 50 });
   await client.send.swap(marketPda, "usdcToYes", 10_000_000, minOut);
   await client.send.depositLiquidity(marketPda, 100);
   await client.send.claimWinnings(marketPda);
   ```
5. **Burner wallet kit** (penting untuk juri): tiap pengunjung web app dapat dompet di browser yang otomatis terdanai (1.000 mUSDC + 0,02 SOL) dan trading sekali tap tanpa popup — file di `https://predict-pm-amm.dev/burner/burner.ts` dan `useBurnerWallet.ts`; panduan di `examples/burner-wallet/README.md`. Buat market dari builder wallet sendiri, bukan dari burner user.
6. **AI agent market-maker:** jalankan sebagai proses Node dengan SDK — `send.swap` / `depositLiquidity` / `withdrawLiquidity` / `claimLpResiduals`, plus math offline `@pm-amm/sdk/math` (`priceFromReserves`, `estimateSwapOutput`, `simulateLpDeposit`). Tidak perlu program Anchor sendiri untuk MM.
7. **Gotcha penting:**
   - `send.*` memakai unit HUMAN USDC (`50` = 50 mUSDC), **kecuali** `send.swap` dan `send.redeemPair` yang memakai raw 6-dp (`5_000_000` = 5). `ix.*` builders selalu raw.
   - Fee 2% di leg USDC; `estimateSwapOutput` mengabaikan fee — quote dengan `0.98 × amountIn` untuk `minOut`.
   - Harga saat ini: `L_eff = lZero × √(endTs − now)`, lalu `priceFromReserves(...)`.
   - Durasi market ≥ 300 detik; jendela commit vault ≥ 60 detik. Siklus penuh create→trade→resolve→claim ~5 menit.
   - **Resolusi manual:** siapa yang membuat market adalah authority dan me-resolve setelah `endTs` (`send.resolveMarket(market, "yes" | "no")`). TIDAK ADA oracle. Membangun oracle/dispute/AI-resolver justru disarankan sebagai proyek hackathon.
   - Listing market: `client.fetchAllMarkets(443)`; devnet berisi ~46 market test kedaluwarsa — filter `endTs`/`resolved`.
   - Satu copy `@solana/web3.js` saja (dua copy merusak `instanceof PublicKey`); Vite butuh polyfill `Buffer`.
   - ⚠️ Program ID yang sama juga jalan di mainnet dengan USDC asli — selalu pakai mint mUSDC devnet + RPC devnet; jangan pernah paste secret key wallet mainnet.

**Dokumen lanjutan di repo:** `HACKATHON.md` (kit utama, agent-ready), `packages/sdk/README.md` (quickstart), `doc/api-reference.md` (semua instruksi), `packages/sdk/llms.txt` (juga di https://pm-amm-devnet.vercel.app/llms.txt), `DEVNET.md` (ops faucet/seeding), `CLAUDE.md` + `llms.txt` (repo map & invariansi matematika).

## 4. Devnet-ready? Ya — sangat.

- Program sudah live di devnet dengan program ID yang sama dengan mainnet — **tidak perlu deploy**.
- Faucet mUSDC + SOL devnet tersedia (API + tombol di app referensi). Gratis, tanpa KYC.
- Quickstart resmi menargetkan "zero to working market on devnet in one session" (klaim situs + MetaDAO).
- App referensi live di devnet: https://pm-amm-devnet.vercel.app
- ⚠️ **Belum diverifikasi secara live oleh peneliti ini** (tidak ada live browser / tidak menjalankan faucet atau quickstart — sesuai batas tugas): klaim "program live di devnet" dan "faucet berfungsi" berasal dari situs + HACKATHON.md yang di-crawl 1 Des 2026 00:57 UTC. Langkah pertama tim build harus menjalankan quickstart dan mengonfirmasi market tercipta di devnet explorer.

## 5. Estimasi effort integrasi (tim kecil, sisa waktu s.d. 5 Des 21:00 UTC / 6 Des 04:00 WIB)

| Pekerjaan | Estimasi |
|---|---|
| Quickstart → market live pertama di devnet (faucet + create + swap) | ~0,5–1 jam (klaim resmi: 5 menit; anggap 1 jam termasuk gotcha ESM/Buffer/unit) |
| Web app trading YES/NO di atas SDK (wallet adapter / burner wallet, daftar market, chart harga dari `priceFromReserves`, buy/sell, claim) | ~1–1,5 hari |
| AI agent market-maker (Node + SDK: quote via math offline, swap/deposit berkala, keeper `accrue` permissionless) | ~0,5–1 hari (paralel dengan web app) |
| Settlement/resolusi: pakai `resolveMarket` manual oleh creator (atau resolver sederhana/AI/oracle harga saham — nilai tambah, bukan wajib) | ~2–4 jam untuk manual; +0,5–1 hari untuk resolver otomatis |
| Polish, video demo, submit | ~0,5 hari |
| **Total** | **~2–3 hari kerja untuk produk utuh — muat dalam window 1–5 Des** |

Catatan: effort di atas mengasumsikan tim TIDAK menulis program Anchor sendiri. Menulis AMM sendiri (kurva pm-AMM atau LMSR dari nol + audit matematika + test) dalam 4 hari adalah risiko terbesar proyek dan hampir pasti mengorbankan web app + demo.

## 6. Rekomendasi akhir: **PAKAI pm-AMM**

**Alasan konkret:**
1. **Devnet sudah live, tanpa deploy.** Program ID `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, faucet mUSDC+SOL gratis, quickstart 5 menit, app referensi live. Ini menghilangkan pekerjaan on-chain tersulit.
2. **SDK + docs lengkap dan agent-ready.** `@pm-amm/sdk` (TS), API reference lengkap, `HACKATHON.md` yang ditulis untuk coding agent, `llms.txt`, contoh quickstart + burner wallet. Jauh di atas standar proyek hackathon.
3. **Bounty $1K mensyaratkan pm-AMM sebagai inti produk, bukan fitur samping/mock.** Memakai pm-AMM membuka bounty ini; AMM sendiri menutupnya. Kriteria penjurian bounty: **traction berbobot terbesar** (jumlah user, trade, volume, fee on-chain nyata) + penjelasan "why pm-AMM" vs order book/LMSR/constant-product. Burner wallet kit adalah kunci traction: juri bisa trading sekali tap tanpa install wallet.
4. **Cocok dengan konsep tim.** Trading saham YES/NO + AI market-maker adalah persis use case yang didukung: binary market, `depositLiquidity`/`swap` untuk MM agent, dan resolusi manual/AI-resolver sebagai diferensiasi (situs sendiri menyarankan "resolution" sebagai proyek hackathon yang bagus).
5. **Biaya nol.** MIT license, devnet gratis, faucet gratis.

**Yang harus DIUBAH dari rencana awal tim:**
- **Jangan bangun program Anchor AMM/settlement sendiri.** pm-AMM sudah menangani pricing, swap, LP, redeem, dan settlement (`claimWinnings` 1 USDC per winning token). Program Anchor sendiri hanya dibutuhkan bila ada logika kustom di luar pm-AMM (mis. staking/poin/reputasi) — dan itu pun opsional; prioritasnya web app + MM agent + resolver.
- **Jangan bangun AMM sederhana sendiri (mis. constant-product/LMSR tiruan).** Selain menutup bounty $1K, AMM generik adalah jawaban yang secara teknis lebih buruk untuk outcome token (alasan itulah pm-AMM dibuat) dan juri bounty secara eksplisit meminta penjelasan kenapa pm-AMM lebih baik dari alternatif itu.

**Risiko / catatan jujur:**
- Resolusi terpusat (creator market = resolver), single-key upgrade, tanpa audit — dapat diterima untuk demo devnet; sebutkan secara terbuka di submission ("solve resolution honestly" adalah tips resmi Spark) dan, bila sempat, tambahkan resolver berbasis oracle harga saham (Pyth/Switchboard) atau AI/multisig sebagai diferensiasi.
- Fee 2% per swap (50% ke creator market — tim mendapat setengah fee dari market yang mereka buat).
- Repo kecil (5 star, 3 fork) dan relatif baru (Sep 2026); dukungan utama via Telegram @mathis_btc / channel t.me/sparkdotfun/4496. Bila SDK bermasalah, fallback: pakai IDL (`idl/pm_amm.json`) + Anchor client langsung.
- Halaman npm `@pm-amm/sdk` belum terverifikasi langsung (403 saat riset); verifikasi `npm view @pm-amm/sdk` di awal build. Bila npm bermasalah, SDK ada di repo (`packages/sdk/`) dan bisa di-link lokal.

## 7. Yang TIDAK bisa diverifikasi dalam riset ini
- Faucet devnet benar-benar berfungsi saat ini, dan program devnet benar-benar merespons (hanya klaim dokumen; butuh run quickstart).
- Paket `@pm-amm/sdk` di npm (halaman npm 403 saat dibuka; belum dicek via `npm view`).
- Jumlah instruksi pasti (34 vs 26 vs 15 — lihat §2).
- Detail syarat bounty di luar yang tercantum di halaman hackathon (mis. apakah "investasi $1K" membawa syarat lanjutan; halaman hackathon menyebut hadiah berupa investasi + dukungan raise s.d. $25K di Backable, dan "if no submission meets the eligibility bar, no winner will be selected").
- Deadline resmi: halaman hackathon menyebut penutupan 5 Des 21:00 UTC; halaman MetaDAO (lebih lama) masih menyebut "Submissions close October 2" — itu tanggal edisi lama dan sudah basi. Ikuti halaman hackathon resmi.
