// agent.cjs — "Odds" AI market-maker + auto-resolver for PREDICT pm-AMM (devnet).
//
//   DRY_RUN=1 node agent.cjs [seed|mm|keeper|resolve|all]   (default: DRY_RUN=1, all)
//   LIVE=1    node agent.cjs ...                            (real transactions)
//
// DRY_RUN is the default: no transaction is ever sent, only the actions that
// WOULD be taken are logged, with quotes computed from REAL live feed prices
// and the SDK's offline math. LIVE sends real devnet transactions — and it
// refuses to start if the admin wallet holds < 0.05 SOL (fees), so a 0-SOL
// wallet can never silently "succeed" or burn a half-signed flow.
//
// NEVER confirmTransaction: the VM's devnet WebSocket is dead, so every
// signature is confirmed by HTTP polling (confirm.cjs).
// NEVER mainnet: RPC + mint are hard-coded to devnet below.

const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL, ComputeBudgetProgram } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { PmAmmClient, CU } = require("@pm-amm/sdk");
const { i80f48ToNumber, priceFromReserves, estimateSwapOutput, phi, phiInv } = require("@pm-amm/sdk/math");
const { fetchSpotPrices, impliedProbAbove, pickStrike, probToBps, minOutFromQuote } = require("./price.cjs");
const { waitForConfirmation, patchConnection } = require("./confirm.cjs");

// ---------------------------------------------------------------------------
// Constants (devnet only — hard-coded on purpose)
// ---------------------------------------------------------------------------
const RPC_URL = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // mUSDC, 6 dp
const ADMIN_PUBKEY = "9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx";
const WALLET_FILE = process.env.WALLET || path.join(__dirname, "..", "keys", "devnet-admin.json");
const MARKETS_FILE = path.join(__dirname, "markets.json");
const RESOLUTIONS_FILE = path.join(__dirname, "resolutions.jsonl");

const DRY_RUN = process.env.LIVE !== "1"; // LIVE=1 is the only way to send txs
const MODE = DRY_RUN ? "DRY_RUN" : "LIVE";
const MIN_SOL_LIVE = 0.05;

// Expiry is configurable because the official deadline is still being
// verified; default = claimed close 5 Dec 2026 21:00 UTC.
const EXPIRY_ISO = process.env.MARKET_EXPIRY_ISO || "2026-12-05T21:00:00Z";
const SEED_DEPOSIT_USDC = Number(process.env.SEED_DEPOSIT_USDC || 50);
const LP_DEPOSIT_USDC = Number(process.env.LP_DEPOSIT_USDC || 50);
const MM_THRESHOLD = Number(process.env.MM_THRESHOLD_PCT || 3) / 100; // 3% default
const MM_SWAP_USDC = Number(process.env.MM_SWAP_USDC || 5);

const log = (...a) => console.log(`[${MODE}]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Wallet / client (keypair file is READ ONLY at runtime; its secret is never
// printed, copied, or logged — only the public key ever appears in output)
// ---------------------------------------------------------------------------
function loadKeypair() {
  const raw = JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"));
  return Keypair.fromSecretKey(Uint8Array.from(raw));
}

function buildClient(conn, kp) {
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}

async function walletBalances(conn, pubkey) {
  const sol = (await conn.getBalance(pubkey)) / LAMPORTS_PER_SOL;
  let usdc = 0;
  try {
    const ata = getAssociatedTokenAddressSync(USDC_MINT, pubkey);
    usdc = Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch { /* no ATA yet */ }
  return { sol, usdc };
}

/** LIVE gate: refuse to send anything if fees cannot be paid. */
function assertLiveFunded({ sol }) {
  if (!DRY_RUN && sol < MIN_SOL_LIVE) {
    throw new Error(
      `LIVE ABORTED: admin wallet ${ADMIN_PUBKEY} holds ${sol} SOL (< ${MIN_SOL_LIVE} SOL needed for fees). ` +
        `Top up devnet SOL (faucet.solana.com or pm-AMM faucet) and re-run. No transaction was sent.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Market plan — curated "closes above $K" markets, strikes from live spot
// ---------------------------------------------------------------------------
function marketState(m) {
  const now = Math.floor(Date.now() / 1000);
  const endTs = m.endTs.toNumber();
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(endTs - now, 1));
  const x = i80f48ToNumber(m.reserveYes);
  const y = i80f48ToNumber(m.reserveNo);
  return { x, y, lEff, endTs, price: priceFromReserves(x, y, lEff) };
}

/** Build the seed plan from live feed prices. Pure + testable. */
function buildSeedPlan(feed, expiryIso = EXPIRY_ISO) {
  const endTs = Math.floor(new Date(expiryIso).getTime() / 1000);
  const now = Math.floor(Date.now() / 1000);
  const durationSecs = endTs - now;
  if (durationSecs < 300) throw new Error(`expiry ${expiryIso} is <300s away — market duration must be >= 300s`);
  const plan = [];
  for (const symbol of ["SOL", "BTC"]) {
    const quote = feed[symbol];
    if (!quote || quote.error) { log(`seed plan: skip ${symbol} — no feed (${quote?.error || "?"})`); continue; }
    const strike = pickStrike(quote.price, symbol);
    const prob = impliedProbAbove(quote.price, strike, durationSecs, symbol);
    const dateLabel = expiryIso.slice(0, 10);
    plan.push({
      symbol,
      spot: quote.price,
      spotSource: quote.source,
      spotAt: quote.at,
      strike,
      prob,
      initialPriceBps: probToBps(prob),
      name: `${symbol} closes above $${strike.toLocaleString("en-US")} on ${dateLabel}?`,
      durationSecs,
      endTs,
      depositUsdc: SEED_DEPOSIT_USDC,
    });
  }
  return plan;
}

// ---------------------------------------------------------------------------
// 1. seedMarket — create a binary market + initial liquidity (bundled deposit)
// ---------------------------------------------------------------------------
async function seedMarket(client, conn, planEntry) {
  log(`seed: "${planEntry.name}"`);
  log(`  spot ${planEntry.symbol} $${planEntry.spot} (${planEntry.spotSource} @ ${planEntry.spotAt}) -> strike $${planEntry.strike}, P(above)=${(planEntry.prob * 100).toFixed(1)}%, seed ${planEntry.initialPriceBps} bps, deposit ${planEntry.depositUsdc} mUSDC, ends ${new Date(planEntry.endTs * 1000).toISOString()}`);
  if (DRY_RUN) {
    log(`  [dry-run] WOULD send createMarket({name, durationSecs:${planEntry.durationSecs}, initialPriceBps:${planEntry.initialPriceBps}, depositUsdc:${planEntry.depositUsdc}}) — no tx sent`);
    return { dryRun: true, ...planEntry };
  }
  const { marketId, marketPda, signature } = await client.send.createMarket({
    name: planEntry.name,
    durationSecs: planEntry.durationSecs,
    initialPriceBps: planEntry.initialPriceBps,
    depositUsdc: planEntry.depositUsdc,
  });
  const conf = await waitForConfirmation(conn, signature);
  log(`  created marketId=${marketId} pda=${marketPda} sig=${signature} (${conf.status})`);
  const rec = { marketId, marketPda, ...planEntry, createSig: signature };
  const prev = fs.existsSync(MARKETS_FILE) ? JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8")) : [];
  prev.push(rec);
  fs.writeFileSync(MARKETS_FILE, JSON.stringify(prev, null, 2));
  return rec;
}

// ---------------------------------------------------------------------------
// 2. provideLiquidity — depositLiquidity into a market
// ---------------------------------------------------------------------------
async function provideLiquidity(client, conn, marketPda, amountUsdc = LP_DEPOSIT_USDC) {
  log(`liquidity: deposit ${amountUsdc} mUSDC into ${marketPda}`);
  if (DRY_RUN) {
    log(`  [dry-run] WOULD send depositLiquidity(${marketPda}, ${amountUsdc}) — no tx sent`);
    return { dryRun: true };
  }
  const sig = await client.send.depositLiquidity(new PublicKey(marketPda), amountUsdc);
  const conf = await waitForConfirmation(conn, sig);
  log(`  deposited, sig=${sig} (${conf.status})`);
  return { signature: sig, ...conf };
}

// ---------------------------------------------------------------------------
// 3. mmLoop — one pass: feed -> target prob -> compare vs AMM price -> quote/swap
// ---------------------------------------------------------------------------
/**
 * Decide a corrective trade for one market.
 * @param {number} ammPrice current YES price on the AMM (0..1)
 * @param {number} targetProb feed-implied P(above) (0..1)
 * @param {number} threshold min |gap| that justifies a trade
 * @returns {{action: 'buyYes'|'buyNo'|'hold', gap: number, reason: string}}
 */
function decideTrade(ammPrice, targetProb, threshold = MM_THRESHOLD) {
  const gap = targetProb - ammPrice;
  if (gap > threshold) return { action: "buyYes", gap, reason: `YES underpriced by ${(gap * 100).toFixed(1)}pp (AMM ${(ammPrice * 100).toFixed(1)}% vs feed ${(targetProb * 100).toFixed(1)}%)` };
  if (gap < -threshold) return { action: "buyNo", gap, reason: `NO underpriced by ${(-gap * 100).toFixed(1)}pp (AMM ${(ammPrice * 100).toFixed(1)}% vs feed ${(targetProb * 100).toFixed(1)}%)` };
  return { action: "hold", gap, reason: `gap ${(gap * 100).toFixed(1)}pp within ±${(threshold * 100).toFixed(0)}% threshold — no trade` };
}

/**
 * Offline quote for a corrective swap against a pool state.
 * The pool state MUST satisfy the pm-AMM invariant (see reservesForPrice);
 * an arbitrary (x, y, L) triple makes estimateSwapOutput return 0 / nonsense.
 * LIVE callers pass real reserves from fetchMarket; DRY_RUN passes a
 * synthetic state built by reservesForPrice (labelled as such in the log).
 */
function quoteCorrection({ x, y, lEff }, side, amountUsdc = MM_SWAP_USDC) {
  const amountInRaw = Math.round(amountUsdc * 1e6);
  const { output, priceAfter, priceImpact } = estimateSwapOutput(x, y, lEff, amountInRaw * 0.98, side);
  return {
    side, amountInRaw,
    quoteOutput: output,
    minOut: minOutFromQuote(output), // 0.98 x quote (fee 2% + slippage guard)
    priceAfter, priceImpact,
  };
}

/**
 * Reserves consistent with the pm-AMM invariant at a given price and L_eff.
 * From the SDK's own curve (findXFromY/findYFromX): with u = Phi^-1(p),
 *   y = L * (u*p + phi(u)),  x = y - L*u.
 * At p=0.5 (u=0): x = y = L*phi(0) = 0.3989*L — NOT L/2. An arbitrary
 * x=y=L/2 triple violates the invariant and estimateSwapOutput clamps to 0
 * (caught by the unit tests on 1 Dec 2026).
 */
function reservesForPrice(price, lEff) {
  const u = phiInv(price);
  const y = lEff * (u * price + phi(u));
  const x = y - lEff * u;
  return { x, y };
}

/** L_eff of a freshly seeded pool: pool value V = L_eff * phi(Phi^-1(p)). */
function lEffForSeed(depositRaw, price) {
  return depositRaw / phi(phiInv(price));
}

async function mmLoop(client, conn, plan) {
  log("mm: one pass over curated markets (live feed, offline quotes)");
  // Read-only peek at real on-chain state (works with 0 SOL).
  try {
    const all = await client.fetchAllMarkets();
    const live = all.filter((m) => !m.account.resolved && m.account.endTs.toNumber() > Date.now() / 1000);
    log(`mm: devnet has ${all.length} markets on-chain, ${live.length} unresolved & unexpired`);
    if (live.length) {
      const s = marketState(live[0].account);
      log(`mm: sample live market ${live[0].publicKey.toBase58()} YES=${(s.price * 100).toFixed(2)}% (priceFromReserves on real reserves)`);
    }
  } catch (e) {
    log(`mm: fetchAllMarkets failed (non-fatal): ${String(e.message).slice(0, 120)}`);
  }

  for (const entry of plan) {
    const secsLeft = entry.endTs - Math.floor(Date.now() / 1000);
    const target = impliedProbAbove(entry.spot, entry.strike, secsLeft, entry.symbol);
    // Synthetic pool state: freshly seeded market, AMM price still at its
    // seed price; the "stale AMM" scenario below (50%) shows the logic firing.
    // Reserves are built with reservesForPrice so they satisfy the pm-AMM
    // invariant; L_eff comes from the seed deposit (pool value = L*phi(u)).
    const seededPrice = entry.initialPriceBps / 10000;
    const lEff = lEffForSeed(SEED_DEPOSIT_USDC * 1e6, seededPrice);
    const scenarios = [
      { label: "freshly seeded pool", ammPrice: seededPrice },
      { label: "stale-AMM scenario (pool stuck at 50%)", ammPrice: 0.5 },
    ];
    for (const sc of scenarios) {
      const d = decideTrade(sc.ammPrice, target);
      log(`mm: ${entry.symbol} $${entry.strike} [${sc.label}] AMM ${(sc.ammPrice * 100).toFixed(1)}% vs feed ${(target * 100).toFixed(1)}% -> ${d.action} (${d.reason})`);
      if (d.action !== "hold") {
        const { x, y } = reservesForPrice(sc.ammPrice, lEff);
        const q = quoteCorrection({ x, y, lEff }, d.action === "buyYes" ? "yes" : "no");
        log(`  quote: swap ${MM_SWAP_USDC} mUSDC -> ${d.action === "buyYes" ? "YES" : "NO"} ~${(q.quoteOutput / 1e6).toFixed(4)} tokens, minOut ${q.minOut} raw (0.98x quote), priceAfter ${(q.priceAfter * 100).toFixed(2)}%, impact ${(q.priceImpact * 100).toFixed(2)}%`);
        if (DRY_RUN) {
          log(`  [dry-run] WOULD send swap(market, "${d.action === "buyYes" ? "usdcToYes" : "usdcToNo"}", ${q.amountInRaw}, ${q.minOut}) — no tx sent`);
        } else {
          // LIVE: re-quote against REAL on-chain reserves, never the synthetic state.
          const rec = (fs.existsSync(MARKETS_FILE) ? JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8")) : [])
            .find((m) => m.symbol === entry.symbol && m.strike === entry.strike);
          if (!rec) { log("  LIVE: no seeded market PDA on file for this entry — skipping swap"); continue; }
          const liveM = await client.fetchMarket(new PublicKey(rec.marketPda));
          if (!liveM) { log(`  LIVE: market ${rec.marketPda} not found on-chain — skipping`); continue; }
          const st = marketState(liveM);
          const liveD = decideTrade(st.price, target);
          if (liveD.action === "hold") { log(`  LIVE: real AMM price ${(st.price * 100).toFixed(1)}% — ${liveD.reason}`); continue; }
          const liveQ = quoteCorrection(st, liveD.action === "buyYes" ? "yes" : "no");
          const sig = await client.send.swap(new PublicKey(rec.marketPda), liveD.action === "buyYes" ? "usdcToYes" : "usdcToNo", liveQ.amountInRaw, liveQ.minOut);
          const conf = await waitForConfirmation(conn, sig);
          log(`  swapped, sig=${sig} (${conf.status})`);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4. keeper — permissionless accrue (keeps L_eff / LP accounting current)
// ---------------------------------------------------------------------------
async function keeper(client, conn, marketPdas) {
  for (const pda of marketPdas) {
    log(`keeper: accrue ${pda}`);
    if (DRY_RUN) {
      log(`  [dry-run] WOULD send accrue(${pda}) — no tx sent`);
      continue;
    }
    const sig = await client.send.accrue(new PublicKey(pda)).catch(async (e) => {
      // Fallback: the SDK's accrue uses CU.DEFAULT (400k) and the program
      // exceeds it on long-duration markets (verified 1 Dec 2026: "consumed
      // 399850 of 399850"). Retry the same ix with CU.HEAVY (1.4M).
      if (!String(e.message).includes("exceeded CUs") && !String(e.message).includes("399850")) throw e;
      log(`  accrue exceeded 400k CU — retrying with CU.HEAVY (${CU.HEAVY})`);
      const ix = await client.ix.accrue({ market: new PublicKey(pda) });
      return client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }), ix]);
    });
    const conf = await waitForConfirmation(conn, sig);
    log(`  accrued, sig=${sig} (${conf.status})`);
  }
}

// ---------------------------------------------------------------------------
// 5. autoResolve — resolve expired markets from the public price feed
// ---------------------------------------------------------------------------
/** Pure decision: did spot close above the strike? */
function decideOutcome(spot, strike) {
  return spot > strike ? "yes" : "no";
}

function recordResolution(rec) {
  fs.appendFileSync(RESOLUTIONS_FILE, JSON.stringify(rec) + "\n");
}

async function autoResolve(client, conn, markets) {
  const now = Math.floor(Date.now() / 1000);
  for (const m of markets) {
    const endTs = m.endTs;
    if (endTs > now) {
      log(`resolve: ${m.name || m.marketPda} not expired yet (ends ${new Date(endTs * 1000).toISOString()}) — skip`);
      continue;
    }
    // LIVE: verify on-chain state first (already resolved?).
    let onChain = null;
    if (!DRY_RUN && m.marketPda) {
      onChain = await client.fetchMarket(new PublicKey(m.marketPda));
      if (!onChain) { log(`resolve: market ${m.marketPda} not found on-chain — skip`); continue; }
      if (onChain.resolved) { log(`resolve: ${m.marketPda} already resolved (winner=${onChain.winningSide}) — skip`); continue; }
    }
    const feed = await fetchSpotPrices();
    const q = feed[m.symbol];
    if (!q || q.error) { log(`resolve: no feed for ${m.symbol} — cannot resolve honestly, skip`); continue; }
    const outcome = decideOutcome(q.price, m.strike);
    const rec = {
      market: m.marketPda || null,
      marketId: m.marketId ?? null,
      name: m.name,
      symbol: m.symbol,
      strike: m.strike,
      outcome,
      closePrice: q.price,
      closeSource: q.source,
      closeAt: q.at,
      endTs,
      resolvedAt: new Date().toISOString(),
      dryRun: DRY_RUN,
      signature: null,
    };
    if (DRY_RUN) {
      log(`resolve: "${m.name}" expired; close ${m.symbol} $${q.price} (${q.source} @ ${q.at}) vs strike $${m.strike} -> ${outcome.toUpperCase()} [dry-run] WOULD send resolveMarket(${m.marketPda || "?"}, "${outcome}") — no tx sent`);
      recordResolution(rec);
      log(`  evidence recorded -> resolutions.jsonl (dryRun:true)`);
      continue;
    }
    const sig = await client.send.resolveMarket(new PublicKey(m.marketPda), outcome);
    const conf = await waitForConfirmation(conn, sig);
    rec.signature = sig;
    recordResolution(rec);
    log(`resolve: "${m.name}" -> ${outcome.toUpperCase()} sig=${sig} (${conf.status}); evidence -> resolutions.jsonl`);
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  const cmd = process.argv[2] || "all";
  const valid = ["seed", "mm", "keeper", "resolve", "all"];
  if (!valid.includes(cmd)) throw new Error(`unknown command "${cmd}" (want one of: ${valid.join(", ")})`);

  log(`Odds agent starting — mode=${MODE}, expiry=${EXPIRY_ISO}, rpc=${RPC_URL}`);
  const conn = new Connection(RPC_URL, "confirmed");
  // VM workaround (1 Dec 2026): devnet WebSocket is dead, and the SDK's send
  // methods confirm internally via connection.confirmTransaction (WS) — patch
  // it to HTTP polling so sends return only on real confirmation.
  patchConnection(conn);
  const kp = loadKeypair();
  if (kp.publicKey.toBase58() !== ADMIN_PUBKEY) {
    throw new Error(`keypair mismatch: file pubkey ${kp.publicKey.toBase58()} != expected admin ${ADMIN_PUBKEY}`);
  }
  log(`admin wallet ${ADMIN_PUBKEY}`);
  const balances = await walletBalances(conn, kp.publicKey);
  log(`balances: ${balances.sol} SOL, ${balances.usdc} mUSDC`);
  assertLiveFunded(balances);
  if (DRY_RUN && balances.sol < MIN_SOL_LIVE) {
    log(`NOTE: ${balances.sol} SOL — LIVE mode is currently BLOCKED (needs >= ${MIN_SOL_LIVE} SOL). DRY_RUN proceeds; nothing will be sent.`);
  }
  const client = buildClient(conn, kp);

  // Feed first (real prices drive everything downstream).
  const feed = await fetchSpotPrices();
  for (const s of ["SOL", "BTC"]) {
    const q = feed[s];
    log(`feed: ${s} ${q.error ? `ERROR ${q.error}` : `$${q.price} via ${q.source} @ ${q.at} (tried: ${q.attempts.map((a) => a.source + (a.ok ? "" : ":fail")).join(", ")})`}`);
  }
  const plan = buildSeedPlan(feed);
  log(`seed plan: ${plan.length} markets`);
  plan.forEach((p) => log(`  - ${p.name} spot $${p.spot} strike $${p.strike} P=${(p.prob * 100).toFixed(1)}% seed=${p.initialPriceBps}bps deposit=${p.depositUsdc}`));

  const seeded = [];
  if (cmd === "seed" || cmd === "all") {
    for (const entry of plan) seeded.push(await seedMarket(client, conn, entry));
    // Top up liquidity right after seeding (same pass in dry-run = a plan line).
    for (const s of seeded) {
      if (s.marketPda) await provideLiquidity(client, conn, s.marketPda, LP_DEPOSIT_USDC);
      else log(`liquidity: [dry-run] WOULD depositLiquidity ${LP_DEPOSIT_USDC} mUSDC into the (not yet created) ${s.symbol} market after seeding`);
    }
  }
  if (cmd === "mm" || cmd === "all") await mmLoop(client, conn, plan);
  if (cmd === "keeper" || cmd === "all") {
    const pdas = fs.existsSync(MARKETS_FILE)
      ? JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8")).map((m) => m.marketPda)
      : [];
    if (pdas.length) await keeper(client, conn, pdas);
    else log("keeper: no markets in markets.json yet — [dry-run] WOULD call accrue(<marketPda>) per seeded market once created");
  }
  if (cmd === "resolve" || cmd === "all") {
    // DRY_RUN demo: the same plan markets with a SIMULATED past expiry, so
    // the resolve decision + evidence logging can be exercised end-to-end
    // without waiting for 5 Dec. Clearly labelled; LIVE uses real markets.json.
    let targets;
    if (DRY_RUN) {
      targets = plan.map((p) => ({ ...p, endTs: Math.floor(Date.now() / 1000) - 3600, marketPda: "(simulated — not yet created)" }));
      log("resolve: DRY_RUN uses simulated expired copies of the plan markets (endTs = now-1h) to exercise the decision + evidence log");
    } else {
      targets = fs.existsSync(MARKETS_FILE) ? JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8")) : [];
      if (!targets.length) log("resolve: no markets in markets.json — nothing to resolve");
    }
    await autoResolve(client, conn, targets);
  }
  log(`done (${MODE}). ${DRY_RUN ? "No transaction was sent." : "Live transactions above are real devnet txs."}`);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[FATAL] ${e.message}`);
    process.exit(1);
  });
}

module.exports = {
  buildSeedPlan,
  decideTrade,
  quoteCorrection,
  decideOutcome,
  reservesForPrice,
  lEffForSeed,
  waitForConfirmation,
  minOutFromQuote,
  DRY_RUN,
};
