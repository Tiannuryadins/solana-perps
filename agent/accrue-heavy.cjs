// accrue-heavy.cjs — accrue our markets with the SDK's HEAVY compute budget.
// Finding (1 Dec 2026): client.send.accrue uses CU.DEFAULT (400k) and the
// program exceeds it ("consumed 399850 of 399850 compute units") on our
// long-duration markets. The SDK exposes CU.HEAVY (1.4M) + client.ix +
// client.sendIxs, so we build the same ix with the heavy budget instead.
// If 1.4M still fails, accrue is un-runnable within Solana's per-tx cap —
// a program-level finding to report to PREDICT.
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey, ComputeBudgetProgram } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient, CU } = require("@pm-amm/sdk");
const { waitForConfirmation, patchConnection } = require("./confirm.cjs");

const RPC_URL = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = path.join(__dirname, "..", "keys", "devnet-admin.json");
const MARKETS_FILE = path.join(__dirname, "markets.json");

async function main() {
  const conn = new Connection(RPC_URL, "confirmed");
  patchConnection(conn);
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const markets = JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8"));
  console.log(`[accrue-heavy] CU.HEAVY=${CU.HEAVY}, markets=${markets.length}`);
  for (const m of markets) {
    const pda = new PublicKey(m.marketPda);
    console.log(`[accrue-heavy] accrue ${m.symbol} ${m.marketPda} with ${CU.HEAVY} CU...`);
    try {
      const ix = await client.ix.accrue({ market: pda });
      const sig = await client.sendIxs([ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }), ix]);
      const conf = await waitForConfirmation(conn, sig);
      console.log(`[accrue-heavy] OK ${m.symbol} sig=${sig} (${conf.status})`);
    } catch (e) {
      console.log(`[accrue-heavy] FAILED ${m.symbol}: ${String(e.message).slice(0, 300)}`);
    }
  }
}

main().catch((e) => { console.error("[FATAL]", e.message); process.exit(1); });
