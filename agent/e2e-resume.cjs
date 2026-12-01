// e2e-resume.cjs — resume the killed E2E run with a NEW burner.
// What happened: the first e2e-live.cjs run was SIGTERM'd ~2 min in (during
// the 10-min expiry wait). On-chain state proves it got through the SOL LP
// deposit, burner funding, SOL-market YES buy, test-market creation + YES buy.
// The first burner keypair was in-memory only and is LOST with the killed
// process — its ~5 YES (test market) + ~15 YES (SOL market) are stranded
// (worth ~10 devnet mUSDC, negligible). This script:
//   1. Finds the test market on-chain (endTs) + recovers burner #1's pubkey
//      from the admin's recent tx history (reporting only).
//   2. Creates burner #2 with its keypair PERSISTED to keys/e2e-burner.json
//      (mode 600, git-ignored via keys/) — never lost again.
//   3. Funds burner #2 (0.1 SOL + 20 mUSDC) and buys YES on the test market
//      if it has >120s left; otherwise creates a FRESH 10-min test market
//      and buys there (and resolves the old one — admin can resolve it).
//   4. Writes e2e-resume.json with all state for the resolve+claim phase.
// Short-lived by design (no long waits) — the expiry wait happens in
// separate short poll steps. Devnet only; no mainnet wallet touched.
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
const { waitForConfirmation, patchConnection } = require("./confirm.cjs");

const RPC_URL = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const ADMIN_PUBKEY = "9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx";
const WALLET_FILE = path.join(__dirname, "..", "keys", "devnet-admin.json");
const BURNER_FILE = path.join(__dirname, "..", "keys", "e2e-burner.json");
const MARKETS_FILE = path.join(__dirname, "markets.json");
const RESUME_FILE = path.join(__dirname, "e2e-resume.json");
const TEST_NAME = "E2E TEST: SOL above $1 on 2026-12-01?";

const log = (...a) => console.log("[resume]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function sendTx(conn, signer, ixs) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ blockhash, lastValidBlockHeight, feePayer: signer.publicKey }).add(...ixs);
  tx.sign(signer);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  const conf = await waitForConfirmation(conn, sig);
  if (conf.status === "failed") throw new Error(`tx ${sig} failed: ${JSON.stringify(conf.err)}`);
  return { sig, status: conf.status };
}

async function main() {
  const conn = new Connection(RPC_URL, "confirmed");
  patchConnection(conn);
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const adminClient = PmAmmClient.fromProvider(
    new AnchorProvider(conn, new Wallet(admin), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);
  const state = { startedAt: new Date().toISOString() };

  // 1. Find the test market on-chain.
  const all = await adminClient.fetchAllMarkets();
  const { decodeName } = require("@pm-amm/sdk");
  const tests = all.filter((m) => {
    const name = decodeName(m.account.name) || "";
    return m.account.authority?.toBase58() === ADMIN_PUBKEY && name === TEST_NAME;
  });
  log(`test markets on-chain by admin: ${tests.length}`);
  let test = null;
  if (tests.length) {
    const m = tests[tests.length - 1];
    test = {
      marketPda: m.publicKey.toBase58(),
      marketId: m.account.marketId.toString(),
      endTs: m.account.endTs.toNumber(),
      resolved: m.account.resolved,
    };
    log(`latest test market: ${JSON.stringify(test)} (now=${Math.floor(Date.now() / 1000)}, secsLeft=${test.endTs - Math.floor(Date.now() / 1000)})`);
  }
  state.testMarketFound = test;

  // 2. Recover burner #1 pubkey from admin's recent tx history (reporting only).
  try {
    const sigs = await conn.getSignaturesForAddress(admin.publicKey, { limit: 15 });
    for (const s of sigs) {
      const tx = await conn.getParsedTransaction(s.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (!tx) continue;
      for (const ix of tx.transaction.message.instructions) {
        if (ix.program === "system" && ix.parsed?.type === "transfer" && ix.parsed?.info?.lamports === 100_000_000) {
          state.burner1Pubkey = ix.parsed.info.destination;
          log(`burner #1 recovered from tx ${s.signature}: ${state.burner1Pubkey}`);
        }
      }
      if (state.burner1Pubkey) break;
    }
    if (!state.burner1Pubkey) log("burner #1 NOT found in last 15 admin txs (non-fatal)");
  } catch (e) {
    log(`burner #1 recovery failed (non-fatal): ${String(e.message).slice(0, 120)}`);
  }

  // 3. Burner #2 (persisted) + fund + buy YES on a live test market.
  const burner = Keypair.generate();
  fs.writeFileSync(BURNER_FILE, JSON.stringify(Array.from(burner.secretKey)));
  fs.chmodSync(BURNER_FILE, 0o600);
  state.burner2Pubkey = burner.publicKey.toBase58();
  state.burner2Keyfile = "keys/e2e-burner.json (mode 600, git-ignored)";
  log(`burner #2: ${state.burner2Pubkey} (keypair saved to keys/e2e-burner.json)`);
  const burnerClient = PmAmmClient.fromProvider(
    new AnchorProvider(conn, new Wallet(burner), { commitment: "confirmed" }), PROGRAM_ID, USDC_MINT);

  const now = Math.floor(Date.now() / 1000);
  let target = test;
  if (!test || test.resolved || test.endTs - now < 120) {
    if (test && !test.resolved && test.endTs <= now) log("old test market already expired — will resolve it in the claim phase");
    const { marketId, marketPda, signature } = await adminClient.send.createMarket({
      name: TEST_NAME, durationSecs: 600, initialPriceBps: 9900, depositUsdc: 10,
    });
    const conf = await waitForConfirmation(conn, signature);
    target = { marketPda, marketId: marketId.toString(), endTs: Math.floor(Date.now() / 1000) + 600, resolved: false };
    state.testMarketCreated = { market: marketPda, marketId: target.marketId, sig: signature, status: conf.status };
    log(`fresh test market created: ${marketPda} (id ${target.marketId}) sig=${signature} (${conf.status})`);
  } else {
    log(`using existing test market (${test.endTs - now}s left)`);
  }
  state.targetTestMarket = target;

  const fundSol = await sendTx(conn, admin, [SystemProgram.transfer({
    fromPubkey: admin.publicKey, toPubkey: burner.publicKey, lamports: Math.round(0.1 * LAMPORTS_PER_SOL),
  })]);
  const burnerAta = await getOrCreateAssociatedTokenAccount(conn, admin, USDC_MINT, burner.publicKey);
  const fundUsdc = await sendTx(conn, admin, [createTransferInstruction(
    getAssociatedTokenAddressSync(USDC_MINT, admin.publicKey),
    burnerAta.address, admin.publicKey, 20_000_000, [], TOKEN_PROGRAM_ID)]);
  state.burner2Funded = { sol: 0.1, usdc: 20, solSig: fundSol.sig, usdcSig: fundUsdc.sig };
  log(`burner #2 funded: SOL=${(await conn.getBalance(burner.publicKey)) / LAMPORTS_PER_SOL} mUSDC=${await tokenBal(conn, USDC_MINT, burner.publicKey)}`);

  const acct = await adminClient.fetchMarket(new PublicKey(target.marketPda));
  const st = marketState(acct);
  const amountInRaw = 5 * 1e6;
  const q = estimateSwapOutput(st.x, st.y, st.lEff, amountInRaw * 0.98, "yes");
  const minOut = Math.floor(q.output * 0.99);
  log(`test market YES=${(st.price * 100).toFixed(2)}% quote: 5 mUSDC -> ~${(q.output / 1e6).toFixed(4)} YES`);
  const swapSig = await burnerClient.send.swap(new PublicKey(target.marketPda), "usdcToYes", amountInRaw, minOut);
  const swapConf = await waitForConfirmation(conn, swapSig);
  const yesAfter = await tokenBal(conn, acct.yesMint, burner.publicKey);
  state.burner2BuyYes = {
    market: target.marketPda, marketId: target.marketId, amountUsdc: 5,
    quoteYes: q.output / 1e6, minOutRaw: minOut, sig: swapSig, status: swapConf.status, yesBalanceAfter: yesAfter,
  };
  log(`burner #2 bought YES: sig=${swapSig} (${swapConf.status}), YES balance=${yesAfter}`);

  state.finishedAt = new Date().toISOString();
  fs.writeFileSync(RESUME_FILE, JSON.stringify(state, null, 2));
  log(`resume state -> ${RESUME_FILE}; target market endTs=${target.endTs} (${new Date(target.endTs * 1000).toISOString()})`);
}

main().catch((e) => { console.error("[FATAL]", e.message); process.exit(1); });
