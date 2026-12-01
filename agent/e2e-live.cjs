// e2e-live.cjs — full live E2E for "Odds" on Solana devnet.
//   create (done by agent) -> trade (burner) -> resolve -> claim, all real txs.
// Steps:
//   0. Admin tops up SOL-market LP with the 50 mUSDC the first LIVE run
//      never reached (it died on the WS-confirm timeout before LP deposit).
//   1. Fresh in-memory burner keypair (NEVER written to disk/log — only its
//      pubkey appears in output), funded by admin: 0.1 SOL + 20 mUSDC.
//   2. Burner buys YES on the seeded SOL market (quote + swap + balance read).
//   3. Admin creates a SHORT test market (10-min expiry, strike $1, 99% YES,
//      10 mUSDC seed). Burner buys YES on it.
//   4. Wait for expiry, admin resolves (outcome from live feed), burner
//      claims winnings. Admin tries claimLpResiduals on the test market.
//   5. Final balances + summary JSON (pubkeys + signatures only).
//
// Devnet only. No mainnet wallet is touched. Confirmation is HTTP polling
// (patched connection) — never confirmTransaction/WS on this VM.
const fs = require("fs");
const path = require("path");
const {
  Connection, Keypair, PublicKey, LAMPORTS_PER_SOL,
  SystemProgram, Transaction,
} = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const {
  getAssociatedTokenAddressSync, getOrCreateAssociatedTokenAccount,
  createTransferInstruction, TOKEN_PROGRAM_ID,
} = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput } = require("@pm-amm/sdk/math");
const { fetchSpotPrices } = require("./price.cjs");
const { waitForConfirmation, patchConnection } = require("./confirm.cjs");

const RPC_URL = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const ADMIN_PUBKEY = "9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx";
const WALLET_FILE = path.join(__dirname, "..", "keys", "devnet-admin.json");
const MARKETS_FILE = path.join(__dirname, "markets.json");
const RESULT_FILE = path.join(__dirname, "e2e-live-result.json");
const RESOLUTIONS_FILE = path.join(__dirname, "resolutions.jsonl");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log("[e2e]", ...a);
const out = { steps: {}, startedAt: new Date().toISOString() };
function rec(step, data) { out.steps[step] = data; log(step, JSON.stringify(data)); }

// Corrected market state (accrual-based L_eff — see app/src/pmamm.ts).
function marketState(m) {
  const endTs = m.endTs.toNumber();
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const x = i80f48ToNumber(m.reserveYes);
  const y = i80f48ToNumber(m.reserveNo);
  return { x, y, lEff, endTs, price: priceFromReserves(x, y, lEff) };
}

async function tokenBal(conn, mint, owner) {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  try { return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount ?? 0); }
  catch { return 0; }
}

async function solBal(conn, owner) {
  return (await conn.getBalance(owner)) / LAMPORTS_PER_SOL;
}

// Send a legacy tx signed by `signer` (single signer) and HTTP-poll confirm.
async function sendTx(conn, signer, ixs) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ blockhash, lastValidBlockHeight, feePayer: signer.publicKey }).add(...ixs);
  tx.sign(signer);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  const conf = await waitForConfirmation(conn, sig);
  if (conf.status === "failed") throw new Error(`tx ${sig} failed on-chain: ${JSON.stringify(conf.err)}`);
  return { sig, status: conf.status };
}

async function main() {
  const conn = new Connection(RPC_URL, "confirmed");
  patchConnection(conn);
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  if (admin.publicKey.toBase58() !== ADMIN_PUBKEY) throw new Error("keypair mismatch");
  const adminClient = PmAmmClient.fromProvider(
    new AnchorProvider(conn, new Wallet(admin), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
  const markets = JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8"));
  const solM = markets.find((m) => m.symbol === "SOL");
  const btcM = markets.find((m) => m.symbol === "BTC");
  if (!solM || !btcM) throw new Error("markets.json must hold SOL + BTC entries");
  log(`admin ${ADMIN_PUBKEY} SOL=${await solBal(conn, admin.publicKey)}`);
  log(`SOL market ${solM.marketPda} (id ${solM.marketId}); BTC market ${btcM.marketPda} (id ${btcM.marketId})`);

  // --- Step 0: complete the SOL seed with its 50 mUSDC LP deposit. ---
  const lpSig = await adminClient.send.depositLiquidity(new PublicKey(solM.marketPda), 50);
  const lpConf = await waitForConfirmation(conn, lpSig);
  rec("sol_lp_deposit", { market: solM.marketPda, amountUsdc: 50, sig: lpSig, status: lpConf.status });

  // --- Step 1: fresh burner (memory only), funded by admin. ---
  const burner = Keypair.generate();
  log(`burner pubkey (public only): ${burner.publicKey.toBase58()}`);
  const fundSol = await sendTx(conn, admin, [SystemProgram.transfer({
    fromPubkey: admin.publicKey, toPubkey: burner.publicKey, lamports: Math.round(0.1 * LAMPORTS_PER_SOL),
  })]);
  rec("burner_sol_fund", { to: burner.publicKey.toBase58(), sol: 0.1, ...fundSol });
  const burnerAta = await getOrCreateAssociatedTokenAccount(conn, admin, USDC_MINT, burner.publicKey);
  const fundUsdc = await sendTx(conn, admin, [createTransferInstruction(
    getAssociatedTokenAddressSync(USDC_MINT, admin.publicKey),
    burnerAta.address, admin.publicKey, 20_000_000, [], TOKEN_PROGRAM_ID)]);
  rec("burner_usdc_fund", { to: burner.publicKey.toBase58(), usdc: 20, ...fundUsdc });
  const burnerClient = PmAmmClient.fromProvider(
    new AnchorProvider(conn, new Wallet(burner), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
  log(`burner funded: SOL=${await solBal(conn, burner.publicKey)} mUSDC=${await tokenBal(conn, USDC_MINT, burner.publicKey)}`);

  // --- Step 2: burner buys YES on the seeded SOL market (app's exact flow). ---
  const solPda = new PublicKey(solM.marketPda);
  const solAcct = await adminClient.fetchMarket(solPda);
  const st = marketState(solAcct);
  const buyUsdc = 5;
  const amountInRaw = buyUsdc * 1e6;
  const q = estimateSwapOutput(st.x, st.y, st.lEff, amountInRaw * 0.98, "yes");
  const minOut = Math.floor(q.output * 0.99);
  log(`SOL market YES price=${(st.price * 100).toFixed(2)}% quote: ${buyUsdc} mUSDC -> ~${(q.output / 1e6).toFixed(4)} YES (minOut ${minOut} raw, priceAfter ${(q.priceAfter * 100).toFixed(2)}%)`);
  const swapSig = await burnerClient.send.swap(solPda, "usdcToYes", amountInRaw, minOut);
  const swapConf = await waitForConfirmation(conn, swapSig);
  const yesAfter = await tokenBal(conn, solAcct.yesMint, burner.publicKey);
  rec("burner_buy_yes_sol", {
    market: solM.marketPda, marketId: solM.marketId, amountUsdc: buyUsdc,
    quoteYes: q.output / 1e6, minOutRaw: minOut, sig: swapSig, status: swapConf.status,
    yesBalanceAfter: yesAfter,
  });

  // --- Step 3: short test market (10 min) + burner buys YES on it. ---
  const testName = "E2E TEST: SOL above $1 on 2026-12-01?";
  const { marketId: testId, marketPda: testPda, signature: testCreateSig } =
    await adminClient.send.createMarket({ name: testName, durationSecs: 600, initialPriceBps: 9900, depositUsdc: 10 });
  const testCreateConf = await waitForConfirmation(conn, testCreateSig);
  rec("test_market_create", { market: testPda, marketId: testId, name: testName, durationSecs: 600, initialPriceBps: 9900, depositUsdc: 10, sig: testCreateSig, status: testCreateConf.status });
  const testAcct = await adminClient.fetchMarket(new PublicKey(testPda));
  const tst = marketState(testAcct);
  const tq = estimateSwapOutput(tst.x, tst.y, tst.lEff, amountInRaw * 0.98, "yes");
  const tMinOut = Math.floor(tq.output * 0.99);
  log(`test market YES price=${(tst.price * 100).toFixed(2)}% quote: ${buyUsdc} mUSDC -> ~${(tq.output / 1e6).toFixed(4)} YES`);
  const tSwapSig = await burnerClient.send.swap(new PublicKey(testPda), "usdcToYes", amountInRaw, tMinOut);
  const tSwapConf = await waitForConfirmation(conn, tSwapSig);
  const tYesAfter = await tokenBal(conn, testAcct.yesMint, burner.publicKey);
  rec("burner_buy_yes_test", {
    market: testPda, marketId: testId, amountUsdc: buyUsdc,
    quoteYes: tq.output / 1e6, minOutRaw: tMinOut, sig: tSwapSig, status: tSwapConf.status,
    yesBalanceAfter: tYesAfter,
  });

  // --- Step 4: wait for expiry, resolve from live feed, claim winnings. ---
  const endTs = testAcct.endTs.toNumber();
  log(`waiting for test market expiry (endTs ${endTs}, ${new Date(endTs * 1000).toISOString()})...`);
  for (;;) {
    const now = Math.floor(Date.now() / 1000);
    if (now > endTs) break;
    log(`  ${endTs - now}s left...`);
    await sleep(20000);
  }
  const feed = await fetchSpotPrices();
  const close = feed.SOL;
  if (!close || close.error) throw new Error("no SOL feed at resolve time — cannot resolve honestly");
  const outcome = close.price > 1 ? "yes" : "no";
  log(`resolving: SOL close $${close.price} (${close.source} @ ${close.at}) vs strike $1 -> ${outcome.toUpperCase()}`);
  const resSig = await adminClient.send.resolveMarket(new PublicKey(testPda), outcome);
  const resConf = await waitForConfirmation(conn, resSig);
  rec("test_market_resolve", {
    market: testPda, marketId: testId, outcome, closePrice: close.price,
    closeSource: close.source, closeAt: close.at, sig: resSig, status: resConf.status,
  });
  fs.appendFileSync(RESOLUTIONS_FILE, JSON.stringify({
    market: testPda, marketId: testId, name: testName, symbol: "SOL", strike: 1,
    outcome, closePrice: close.price, closeSource: close.source, closeAt: close.at,
    endTs, resolvedAt: new Date().toISOString(), dryRun: false, signature: resSig,
  }) + "\n");
  const usdcBefore = await tokenBal(conn, USDC_MINT, burner.publicKey);
  const claimSig = await burnerClient.send.claimWinnings(new PublicKey(testPda));
  const claimConf = await waitForConfirmation(conn, claimSig);
  const usdcAfter = await tokenBal(conn, USDC_MINT, burner.publicKey);
  const yesLeft = await tokenBal(conn, testAcct.yesMint, burner.publicKey);
  rec("burner_claim_winnings", {
    market: testPda, marketId: testId, sig: claimSig, status: claimConf.status,
    usdcBefore, usdcAfter, usdcWon: +(usdcAfter - usdcBefore).toFixed(6), yesLeft,
  });

  // --- Step 5: admin LP residuals on the resolved test market (best effort). ---
  try {
    const lpResSig = await adminClient.send.claimLpResiduals(new PublicKey(testPda));
    const lpResConf = await waitForConfirmation(conn, lpResSig);
    rec("admin_claim_lp_residuals_test", { market: testPda, sig: lpResSig, status: lpResConf.status });
  } catch (e) {
    rec("admin_claim_lp_residuals_test", { market: testPda, error: String(e.message).slice(0, 200) });
  }

  // --- Final balances + positions. ---
  const finalSol = await adminClient.fetchMarket(solPda);
  const finalBtc = await adminClient.fetchMarket(new PublicKey(btcM.marketPda));
  rec("final", {
    adminSol: await solBal(conn, admin.publicKey),
    adminUsdc: await tokenBal(conn, USDC_MINT, admin.publicKey),
    burnerSol: await solBal(conn, burner.publicKey),
    burnerUsdc: await tokenBal(conn, USDC_MINT, burner.publicKey),
    burnerYesSolMarket: await tokenBal(conn, finalSol.yesMint, burner.publicKey),
    burnerNoSolMarket: await tokenBal(conn, finalSol.noMint, burner.publicKey),
    solMarketYesPricePct: +(marketState(finalSol).price * 100).toFixed(2),
    btcMarketYesPricePct: +(marketState(finalBtc).price * 100).toFixed(2),
    solMarketResolved: finalSol.resolved,
    btcMarketResolved: finalBtc.resolved,
  });
  out.finishedAt = new Date().toISOString();
  fs.writeFileSync(RESULT_FILE, JSON.stringify(out, null, 2));
  log("E2E complete. Summary -> " + RESULT_FILE);
}

main().catch((e) => {
  console.error("[FATAL]", e.message);
  try { out.error = e.message; out.finishedAt = new Date().toISOString(); fs.writeFileSync(RESULT_FILE, JSON.stringify(out, null, 2)); } catch {}
  process.exit(1);
});
