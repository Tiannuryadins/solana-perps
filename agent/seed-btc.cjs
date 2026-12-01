// seed-btc.cjs — seed ONLY the BTC curated market (the SOL market from the
// first LIVE run already exists on-chain and was recovered into markets.json).
// Mirrors agent.cjs seedMarket/provideLiquidity exactly (same SDK calls,
// same markets.json schema). No secret is logged.
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { fetchSpotPrices } = require("./price.cjs");
const { buildSeedPlan } = require("./agent.cjs");
const { waitForConfirmation, patchConnection } = require("./confirm.cjs");

const RPC_URL = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const ADMIN_PUBKEY = "9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx";
const WALLET_FILE = path.join(__dirname, "..", "keys", "devnet-admin.json");
const MARKETS_FILE = path.join(__dirname, "markets.json");
const LP_DEPOSIT_USDC = 50;

async function main() {
  const conn = new Connection(RPC_URL, "confirmed");
  patchConnection(conn);
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  if (kp.publicKey.toBase58() !== ADMIN_PUBKEY) throw new Error("keypair mismatch");
  const sol = (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
  console.log(`[seed-btc] admin ${ADMIN_PUBKEY} balance ${sol} SOL`);
  if (sol < 0.05) throw new Error("LIVE ABORTED: < 0.05 SOL");
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  const feed = await fetchSpotPrices();
  const plan = buildSeedPlan(feed);
  const entry = plan.find((p) => p.symbol === "BTC");
  if (!entry) throw new Error("no BTC entry in seed plan (feed missing?)");
  console.log(`[seed-btc] "${entry.name}" spot $${entry.spot} strike $${entry.strike} P=${(entry.prob * 100).toFixed(1)}% seed=${entry.initialPriceBps}bps deposit=${entry.depositUsdc}`);

  const { marketId, marketPda, signature } = await client.send.createMarket({
    name: entry.name,
    durationSecs: entry.durationSecs,
    initialPriceBps: entry.initialPriceBps,
    depositUsdc: entry.depositUsdc,
  });
  const conf = await waitForConfirmation(conn, signature);
  console.log(`[seed-btc] created marketId=${marketId} pda=${marketPda} sig=${signature} (${conf.status})`);

  const sig2 = await client.send.depositLiquidity(new PublicKey(marketPda), LP_DEPOSIT_USDC);
  const conf2 = await waitForConfirmation(conn, sig2);
  console.log(`[seed-btc] deposited ${LP_DEPOSIT_USDC} mUSDC, sig=${sig2} (${conf2.status})`);

  const rec = { marketId, marketPda, ...entry, createSig: signature, lpSig: sig2 };
  const prev = fs.existsSync(MARKETS_FILE) ? JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8")) : [];
  prev.push(rec);
  fs.writeFileSync(MARKETS_FILE, JSON.stringify(prev, null, 2));
  console.log("[seed-btc] wrote markets.json (now " + prev.length + " markets).");
}

main().catch((e) => { console.error("[FATAL]", e.message); process.exit(1); });
