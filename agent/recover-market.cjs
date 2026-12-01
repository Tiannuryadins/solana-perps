// recover-market.cjs — find our just-created SOL market on-chain and record it.
// The LIVE seed's createMarket tx finalized, but the SDK's internal WS
// confirmation timed out before agent.cjs could write markets.json.
// Read-only except for writing markets.json (no tx sent, no secret logged).
const fs = require("fs");
const path = require("path");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const { PmAmmClient, decodeName } = require("@pm-amm/sdk");

const RPC_URL = "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const ADMIN_PUBKEY = "9RXfFVjd55PZnm4SEeNbswk7fmswEN39AuX634oYAVMx";
const WALLET_FILE = path.join(__dirname, "..", "keys", "devnet-admin.json");
const MARKETS_FILE = path.join(__dirname, "markets.json");
const CREATE_SIG = "284z9guHCVugjk5yxbCVNseRstLnHbcUsJWTgsgHtvckEdKLHgbzY2SQDQBfZY2MX54WhKSFQaEjafbdQiW46bLU";

async function main() {
  const conn = new Connection(RPC_URL, "confirmed");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const all = await client.fetchAllMarkets();
  console.log(`devnet markets on-chain: ${all.length}`);
  const mine = all.filter((m) => {
    const name = decodeName(m.account.name) || "";
    return m.account.authority && m.account.authority.toBase58() === ADMIN_PUBKEY && name.includes("SOL closes above $75");
  });
  console.log(`matching SOL markets by admin: ${mine.length}`);
  for (const m of mine) {
    const a = m.account;
    console.log(JSON.stringify({
      marketId: a.marketId.toString(),
      marketPda: m.publicKey.toBase58(),
      name: decodeName(a.name),
      authority: a.authority.toBase58(),
      endTs: a.endTs.toNumber(),
      resolved: a.resolved,
      winningSide: a.winningSide,
    }, null, 2));
  }
  if (mine.length !== 1) {
    console.log("RECOVERY: expected exactly 1 matching market, aborting write.");
    process.exit(1);
  }
  const a = mine[0].account;
  const rec = {
    marketId: Number(a.marketId.toString()),
    marketPda: mine[0].publicKey.toBase58(),
    symbol: "SOL",
    spot: 72.07,
    spotSource: "coingecko",
    spotAt: "2026-12-01T01:22:48.426Z",
    strike: 75,
    prob: 0.316,
    initialPriceBps: 3157,
    name: "SOL closes above $75 on 2026-12-05?",
    durationSecs: Math.floor(new Date("2026-12-05T21:00:00Z").getTime() / 1000) - Math.floor(Date.now() / 1000),
    endTs: a.endTs.toNumber(),
    depositUsdc: 50,
    createSig: CREATE_SIG,
    recovered: true,
    recoveredAt: new Date().toISOString(),
  };
  const prev = fs.existsSync(MARKETS_FILE) ? JSON.parse(fs.readFileSync(MARKETS_FILE, "utf8")) : [];
  prev.push(rec);
  fs.writeFileSync(MARKETS_FILE, JSON.stringify(prev, null, 2));
  console.log("RECOVERY: wrote markets.json with the SOL market.");
}

main().catch((e) => { console.error("[FATAL]", e.message); process.exit(1); });
