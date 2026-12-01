// e2e-finish.cjs — wait for the test market to expire, then resolve + claim.
// Short-lived by design: it polls at most ~110s (BUDGET_SECS, default 110)
// and exits with NOT_YET + secsLeft if the market has not expired — just
// re-run it until it finishes. Safe to re-run: it checks on-chain `resolved`
// and the burner's YES balance before resolving/claiming, so a second run
// never double-resolves or double-claims. Devnet only.
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { fetchSpotPrices } = require("./price.cjs");
const { waitForConfirmation, patchConnection } = require("./confirm.cjs");

const RPC_URL = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const ADMIN_PUBKEY = "9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx";
const WALLET_FILE = path.join(__dirname, "..", "keys", "devnet-admin.json");
const BURNER_FILE = path.join(__dirname, "..", "keys", "e2e-burner.json");
const RESUME_FILE = path.join(__dirname, "e2e-resume.json");
const RESULT_FILE = path.join(__dirname, "e2e-live-result.json");
const RESOLUTIONS_FILE = path.join(__dirname, "resolutions.jsonl");
const BUDGET_SECS = Number(process.env.BUDGET_SECS || 110);

const log = (...a) => console.log("[finish]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tokenBal(conn, mint, owner) {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  try { return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount ?? 0); }
  catch { return 0; }
}

async function main() {
  const resume = JSON.parse(fs.readFileSync(RESUME_FILE, "utf8"));
  const target = resume.targetTestMarket;
  const conn = new Connection(RPC_URL, "confirmed");
  patchConnection(conn);
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const burner = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(BURNER_FILE, "utf8"))));
  if (burner.publicKey.toBase58() !== resume.burner2Pubkey) throw new Error("burner keyfile mismatch vs resume state");
  const adminClient = PmAmmClient.fromProvider(
    new AnchorProvider(conn, new Wallet(admin), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
  const burnerClient = PmAmmClient.fromProvider(
    new AnchorProvider(conn, new Wallet(burner), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
  const pda = new PublicKey(target.marketPda);
  const result = { ...resume, finish: {} };

  // Poll until expiry (bounded budget — re-run if not yet expired).
  const deadline = Date.now() + BUDGET_SECS * 1000;
  for (;;) {
    const m = await adminClient.fetchMarket(pda);
    if (!m) throw new Error("test market not found on-chain");
    if (m.resolved) { log("market already resolved on-chain — skipping to claim checks"); break; }
    const now = Math.floor(Date.now() / 1000);
    const left = m.endTs.toNumber() - now;
    if (left <= 0) { log("market expired — proceeding to resolve"); break; }
    if (Date.now() >= deadline) {
      console.log(`NOT_YET secsLeft=${left}`);
      return;
    }
    log(`waiting for expiry: ${left}s left...`);
    await sleep(20000);
  }

  const m0 = await adminClient.fetchMarket(pda);
  if (!m0.resolved) {
    const feed = await fetchSpotPrices();
    const close = feed.SOL;
    if (!close || close.error) throw new Error("no SOL feed at resolve time — cannot resolve honestly");
    const outcome = close.price > 1 ? "yes" : "no";
    log(`resolving: SOL close $${close.price} (${close.source}) vs strike $1 -> ${outcome.toUpperCase()}`);
    const resSig = await adminClient.send.resolveMarket(pda, outcome);
    const resConf = await waitForConfirmation(conn, resSig);
    result.finish.resolve = {
      market: target.marketPda, marketId: target.marketId, outcome,
      closePrice: close.price, closeSource: close.source, closeAt: close.at,
      sig: resSig, status: resConf.status,
    };
    log(`resolved ${outcome.toUpperCase()} sig=${resSig} (${resConf.status})`);
    fs.appendFileSync(RESOLUTIONS_FILE, JSON.stringify({
      market: target.marketPda, marketId: target.marketId, name: "E2E TEST: SOL above $1 on 2026-12-01?",
      symbol: "SOL", strike: 1, outcome, closePrice: close.price, closeSource: close.source,
      closeAt: close.at, endTs: target.endTs, resolvedAt: new Date().toISOString(),
      dryRun: false, signature: resSig,
    }) + "\n");
  } else {
    result.finish.resolve = { skipped: "already resolved on-chain", winningSide: m0.winningSide };
    log(`already resolved (winningSide=${m0.winningSide})`);
  }

  const m1 = await adminClient.fetchMarket(pda);
  const yesBefore = await tokenBal(conn, m1.yesMint, burner.publicKey);
  const usdcBefore = await tokenBal(conn, USDC_MINT, burner.publicKey);
  if (yesBefore > 0) {
    const claimSig = await burnerClient.send.claimWinnings(pda);
    const claimConf = await waitForConfirmation(conn, claimSig);
    const usdcAfter = await tokenBal(conn, USDC_MINT, burner.publicKey);
    const yesLeft = await tokenBal(conn, m1.yesMint, burner.publicKey);
    result.finish.claim = {
      market: target.marketPda, marketId: target.marketId, sig: claimSig, status: claimConf.status,
      yesBefore, usdcBefore, usdcAfter, usdcWon: +(usdcAfter - usdcBefore).toFixed(6), yesLeft,
    };
    log(`claimed sig=${claimSig} (${claimConf.status}): ${usdcBefore} -> ${usdcAfter} mUSDC (won ${+(usdcAfter - usdcBefore).toFixed(4)}), YES left=${yesLeft}`);
  } else {
    result.finish.claim = { skipped: "burner holds 0 YES (already claimed or nothing to claim)", usdcBefore };
    log("claim skipped: burner holds 0 YES");
  }

  try {
    const lpSig = await adminClient.send.claimLpResiduals(pda);
    const lpConf = await waitForConfirmation(conn, lpSig);
    result.finish.adminLpResiduals = { sig: lpSig, status: lpConf.status };
    log(`admin LP residuals claimed sig=${lpSig} (${lpConf.status})`);
  } catch (e) {
    result.finish.adminLpResiduals = { error: String(e.message).slice(0, 200) };
    log(`admin LP residuals: ${String(e.message).slice(0, 120)}`);
  }

  const finalSol = await adminClient.fetchMarket(new PublicKey(JSON.parse(fs.readFileSync(require("path").join(__dirname, "markets.json"), "utf8")).find((m) => m.symbol === "SOL").marketPda));
  result.finish.final = {
    adminSol: (await conn.getBalance(admin.publicKey)) / LAMPORTS_PER_SOL,
    adminUsdc: await tokenBal(conn, USDC_MINT, admin.publicKey),
    burnerSol: (await conn.getBalance(burner.publicKey)) / LAMPORTS_PER_SOL,
    burnerUsdc: await tokenBal(conn, USDC_MINT, burner.publicKey),
    solMarketResolved: finalSol.resolved,
  };
  result.finishedAt = new Date().toISOString();
  fs.writeFileSync(RESULT_FILE, JSON.stringify(result, null, 2));
  console.log("FINISHED — summary -> " + RESULT_FILE);
}

main().catch((e) => { console.error("[FATAL]", e.message); process.exit(1); });
