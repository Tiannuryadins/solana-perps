# Solana "Perps and Prediction Markets" — Verifikasi Rules Resmi

**Diverifikasi:** 1 Des 2026 ~07:57–08:00 WIB (fetch halaman 1 Des 2026 00:57–00:58 UTC)
**Metode:** `browser.open` (ambil teks halaman publik saja) + `browser.search`. TIDAK ada live browser, TIDAK login, TIDAK submit.
**Halaman utama:** https://hackathons.solana.com/hackathons/perps-and-prediction-markets

> Status saat fetch: `SCHEDULED`, "Launches Dec 1, 2026 in about 13 hours", Registered 1.031, Submissions 0.

---

## 1. Jam tutup submit — ⚠️ TIDAK ADA di halaman resmi; konsensus sekunder = 5 Des 21:00 UTC

**Bukti dari halaman resmi (fetch 1 Des 2026 00:57 UTC, 110 baris dibaca penuh):**
- Satu-satunya tanggal yang tampil: **"Dec 1, 2026 in about 13 hours"** (tanggal launch).
- Pencarian teks di halaman: `Dec 5` → TIDAK ADA hasil; `deadline` → TIDAK ADA hasil.
- Halaman resmi TIDAK menampilkan jam/tanggal tutup submit, TIDAK ada seksi Timeline / Rules / FAQ / Terms untuk event ini.
- Ini konsisten dengan laporan 29 Nov 2026 bahwa halaman resmi tidak menampilkan jam tutup.

**Klaim 5 Des 21:00 UTC (= 6 Des 04:00 WIB) — didukung 2 sumber sekunder independen:**
- Web3Voyager, "Web3 and AI Hackathons to Join in December 2026" (published/updated 25 Nov 2026): *"When: December 1–5, 2026"* dan *"Submissions close December 5, with the deadline falling at 21:00 UTC."* — https://web3voyager.com/blog/web3-hackathons-december-2026
- KuCoin, "Eight Solana DeFi deadlines through Dec 10" (fetch 1 Des 00:58 UTC): *"Dec 5, 21:00 UTC (Dec 6, 04:00 ICT): Solana Perps & Prediction Markets hackathon deadline, $101K"* — https://www.kucoin.com/news/trends/SOL/6aff4cd09278e40007d8b44c (ICT = UTC+7 = WIB, jadi 21:00 UTC = 04:00 WIB keesokan hari)
- OpenGrants juga menulis *"Next deadline: Dec 5, 2026"* — https://opengrants.io/guides/crypto-grants/ (sekunder, ringkasan)

**Klaim 8 Des — TIDAK ADA bukti.** Pencarian `"Perps and Prediction Markets" Solana "December 8" / "Dec 8"` hanya mengembalikan hasil Polymarket yang tidak terkait. Tidak ada sumber apa pun yang mengaitkan 8 Des dengan hackathon ini.

**Sumber basi yang harus diabaikan:**
- MetaDAO PREDICT (https://metadao.fi/companies/predict): *"Submissions close October 2"* — jadwal lama sebelum event dijadwal-ulang ke Desember.
- DevGrantsDaily (https://devgrantsdaily.com/items/2026-09-27-solana-perps-prediction-markets-hackathon/): menyebut deadline 9 Okt 2026 + judging s.d. 23 Okt 2026 — template basi yang sama.

**Keputusan praktis:** pakai **5 Des 2026 21:00 UTC = 6 Des 2026 04:00 WIB** sebagai deadline kerja, TAPI ini **belum terverifikasi langsung di sumber resmi**. Begitu hackathon launch (1 Des), halaman resmi / tombol submit saat login kemungkinan menampilkan countdown atau tanggal tutup — cek ulang dari akun user yang sudah login sebelum submit.

**Catatan konflik internal di situs resmi:** halaman panduan umum (how-it-works) menulis *"Build for 2 weeks… You have 14 days from launch to submission deadline"* — ini panduan generik platform dan BERTENTANGAN dengan jendela event ini (1–5 Des = 5 hari). Jangan pakai angka 14 hari itu.

---

## 2. Apa yang diminta form submit — ✅ terverifikasi di tingkat platform (bukan per-event)

Halaman event Perps sendiri TIDAK memuat daftar isian submit. Yang ada adalah panduan platform + preseden event sebelumnya (Stocklana, event yang sama platformnya, selesai Okt 2026).

**Panduan platform — https://hackathons.solana.com/how-it-works ("What to submit"):**
> "Add the strongest supporting materials you have. Submit before the deadline; late submissions aren't accepted."
- GitHub repo — Open-source code — **Optional**
- Live demo — Deployed to devnet or mainnet — **Optional**
- Pitch video — 3 min max, sell your project — **Optional**
- Technical video — 5 min walkthrough of the code — **Optional**
- Team members — Invite by username — **Optional**
- Sponsor tracks — Pick up to 3 tracks to compete for — **Optional**

**Preseden Stocklana — https://hackathons.solana.com/hackathons/stocklana ("Submitting"):**
- "Register, then **Submit Project** before the deadline"
- "Include **at least one link: GitHub, live demo, or video**"
- "Invite teammates from the submit form"
- "Edits are allowed until submissions close"

**Kesimpulan:**
- **Video demo TIDAK wajib** (terdaftar Optional di panduan platform; syarat minimum preseden Stocklana hanya "setidaknya satu link").
- **Repo GitHub TIDAK wajib sendirian** — tapi praktisnya wajib untuk bounty PREDICT (lihat §4) dan sangat dianjurkan untuk main track.
- **Deskripsi proyek:** tidak ada daftar field eksplisit yang terverifikasi; form submit asli berada di balik login dan TIDAK bisa diverifikasi tanpa live browser/login.
- ❌ **TIDAK terverifikasi:** field persis form submit event Perps (nama proyek, deskripsi, logo, dsb.) — butuh cek dari akun login user.

---

## 3. Eligibility — ✅ terverifikasi di tingkat platform

**Panduan platform — https://hackathons.solana.com/how-it-works ("Who can participate?"):**
> "For everyone."
> "Builders — Register, form teams, submit projects, and compete for prizes. Connect a wallet or sign in with Google."

**Preseden Stocklana — https://hackathons.solana.com/hackathons/stocklana ("Eligibility"):**
> "Individuals and teams, one submission per team, original work. Open-source components are fine if you say so."

**Yang terverifikasi:**
- Solo BOLEH, tim BOLEH; satu submission per tim; karya original.
- Registrasi via wallet atau Google sign-in.
- TIDAK ada batasan negara/KYC yang tercantum di halaman resmi platform (OpenGrants merangkum hal yang sama: "The official page lists no country or KYC limits" — sekunder).

**❌ TIDAK terverifikasi untuk event ini:** batas usia, daftar negara yang disanksi/dikecualikan, syarat bahasa. Aturan resmi Solana lama (mis. Grizzlython 2023) punya daftar eksklusi sanksi, tapi itu event berbeda — JANGAN diimpor ke event ini. Tidak ditemukan halaman Terms/Rules khusus event Perps.

---

## 4. Track dan hadiah — ✅ TERKONFIRMASI dari halaman resmi

**Halaman utama event (fetch 1 Des 2026 00:57 UTC):**
- *"Prize pool $101,000 — $100,000 main track + $1,000 bounties"*
- *"$100K in prizes. One week to build perpetuals and prediction markets on Solana."*

**Main track — Prize pool $100,000, "Awarded by the Solana Foundation, judged across every submission":**
1. 1st Place — **$50,000**
2. 2nd Place — **$30,000**
3. 3rd Place — **$20,000**

**Sponsor bounty — PREDICT Spark, "Best use of the pm-AMM" — $1,000 — status "Funded":**
- Syarat: produk memakai **$PREDICT pm-AMM sebagai bagian inti** cara kerjanya, bukan fitur sampingan atau mock.
- *"Working code with a public repo and a short demo."* (di sini repo publik + demo singkat eksplisit diminta)
- **NUANSA PENTING:** *"the prize is a **$1,000 investment** in the winning project (**not a grant**), plus support from the Spark team to raise up to **$25,000 on Backable**."* Jadi bukan hibah tunai biasa.
- *"If no submission meets the eligibility bar, no winner will be selected."*
- Didanai treasury $PREDICT via futarchy proposal #002 (MetaDAO).
- Link: pm-AMM https://predict-pm-amm.dev, X @Predict_PM_AMM, Telegram t.me/sparkdotfun/4496, Spark https://justspark.fun

**Bukan hadiah:** OrbitFlare "Free RPC for All Hackathon Participants" — Developer plan ($49/mo) gratis 1 minggu sejak hackathon dimulai (klaim via sign-up orbitflare.com + tiket Discord). Ini infrastruktur, bukan hadiah yang dinilai.

**Pembayaran (panduan platform):** main-track winners dihubungi Solana Foundation untuk payout; sponsor bounty dibayar dari onchain escrow USDC ke wallet pemenang.

---

## 5. Kriteria penilaian

**Main track — ❌ TIDAK dipublikasikan di halaman event Perps.** Tidak ada seksi Judging di halaman tersebut.

**Yang ada di tingkat platform:**
- https://hackathons.solana.com/how-it-works (Step 07 Judging): *"Main track judges (selected by Solana Foundation) review all submissions"*; juri main track *"Review submissions, score 1 to 10, and help pick winners."* Sponsor judges hanya menilai submission di track-nya.
- Preseden Stocklana (https://hackathons.solana.com/hackathons/stocklana, "Judging"): *"One question: **could this be a real app that people will actually use?** Judges look for a real user and problem, a working end-to-end demo, a reason it belongs on Solana, and quality of execution."* — ini event sebelumnya, bukan janji untuk event Perps, tapi indikasi arah penilaian yang sama.

**Bounty PREDICT — ✅ kriteria lengkap di halaman resmi event:**
1. **Traction (bobot terbesar):** jumlah user riil, trades, volume, dan fees yang dihasilkan di pm-AMM — angka on-chain, bukan rencana/proyeksi.
2. **Why the pm-AMM:** paham teknologinya (docs predict-pm-amm.dev); jelaskan kenapa pm-AMM lebih baik dari alternatif (order book, LMSR, constant-product AMM, parimutuel).
3. **Narrative:** kenapa produk ini penting, kenapa sekarang, kenapa orang peduli.
4. **Depth of pm-AMM integration:** seberapa sentral dan seberapa baik integrasinya.
5. **Product today:** apa yang berfungsi sekarang, end-to-end.
6. **Standalone potential:** bisakah jadi proyek nyata setelah hackathon.

---

## 6. Alur registrasi / submit — ✅ platform milik Solana sendiri

- **Platform: hackathons.solana.com** — hub hackathon resmi Solana Foundation. **BUKAN Colosseum, BUKAN DoraHacks, BUKAN Devpost.**
  - Bukti: seluruh alur (registrasi, Submit Project, judging, payout) dijelaskan di https://hackathons.solana.com/how-it-works; halaman event berada di domain yang sama.
  - Colosseum disebut di halaman Stocklana hanya sebagai langkah lanjut SETELAH event (*"Taking it further after Stocklana? Colosseum's World's Fair is the next stop"* — https://colosseum.com/worldsfair), bukan platform event ini.
- **Alur (how-it-works, Step 05–06):** Register → form a team → build → **Submit your project** sebelum deadline, tambah supporting links, pilih **up to 3 sponsor tracks**. *"Projects are private until after judging."*
- **Login:** connect wallet atau sign in dengan Google (per "Who can participate?").
- **Link langsung:** https://hackathons.solana.com/hackathons/perps-and-prediction-markets (registrasi + submit di halaman ini setelah login).

---

## Ringkasan status verifikasi

| Poin | Status |
|---|---|
| Deadline 5 Des 21:00 UTC / 6 Des 04:00 WIB | ⚠️ Konsensus 2 sumber sekunder; TIDAK tampil di halaman resmi — cek ulang setelah launch |
| Klaim 8 Des | ❌ Tidak ada bukti; kemungkinan salah/tertukar |
| Hadiah $100K (50/30/20K) + PREDICT $1K | ✅ Resmi, terkonfirmasi |
| PREDICT = investasi $1K (bukan grant) + dukungan raise s.d. $25K | ✅ Resmi |
| Video demo wajib? | ❌ TIDAK wajib (Optional di panduan; min. 1 link) |
| Repo/demo/deskripsi di form | ⚠️ Daftar platform terverifikasi; field persis form Perps (di balik login) belum |
| Solo/tim, tanpa batas negara/KYC | ✅ Platform; tanpa halaman Terms khusus event |
| Kriteria main track | ❌ Tidak dipublikasikan untuk event ini (hanya skor juri 1–10 + preseden Stocklana) |
| Kriteria bounty PREDICT | ✅ Lengkap di halaman resmi |
| Platform submit | ✅ hackathons.solana.com sendiri (bukan Colosseum/DoraHacks/Devpost) |

**Tindak lanjut yang masih butuh manusia (user, dari HP login):** buka halaman event setelah launch 1 Des dan catat (a) tanggal/jam tutup yang tampil di halaman login/countdown, (b) field persis form Submit Project, (c) apakah ada halaman Terms/Rules tambahan yang muncul setelah login.
