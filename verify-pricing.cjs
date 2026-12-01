// Independent check of the app's price-formula correction (coordinator verification).
// Invariant (pm-AMM): (y-x)*Phi(u) + L*phi(u) - y = 0, where u = (y-x)/L.
// Compare residual with L from `now` vs from `lastAccrualTs`.
const { Connection, Keypair, PublicKey } = require("/home/hatch/workspace/solana-perps/app/node_modules/@solana/web3.js");
const { AnchorProvider } = require("/home/hatch/workspace/solana-perps/app/node_modules/@anchor-lang/core");
const { PmAmmClient, capitalPhi, phi, i80f48ToNumber, priceFromReserves } = require("/home/hatch/workspace/solana-perps/app/node_modules/@pm-amm/sdk");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

function residual(x, y, L) {
  const u = (y - x) / L;
  return (y - x) * capitalPhi(u) + L * phi(u) - y;
}

async function main() {
  const connection = new Connection("https://api.devnet.solana.com", "confirmed");
  const dummy = Keypair.generate();
  const wallet = { publicKey: dummy.publicKey, signTransaction: async (tx) => tx, signAllTransactions: async (txs) => txs };
  const provider = new AnchorProvider(connection, wallet, { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const all = await client.fetchAllMarkets();
  const now = Math.floor(Date.now() / 1000);
  const live = all.map((w) => w.account).filter((m) => !m.resolved && m.endTs.toNumber() > now);
  console.log(`total=${all.length} live=${live.length} now=${now}`);
  let maxNow = 0, maxAcc = 0, sumNow = 0, sumAcc = 0, worstNow = null, worstAcc = null;
  let target = null;
  for (const m of live) {
    const x = i80f48ToNumber(m.reserveYes);
    const y = i80f48ToNumber(m.reserveNo);
    const lZero = i80f48ToNumber(m.lZero);
    const endTs = m.endTs.toNumber();
    const lastAcc = m.lastAccrualTs.toNumber();
    const lNow = lZero * Math.sqrt(Math.max(endTs - now, 1));
    const lAcc = lZero * Math.sqrt(Math.max(endTs - lastAcc, 1));
    const rNow = Math.abs(residual(x, y, lNow));
    const rAcc = Math.abs(residual(x, y, lAcc));
    sumNow += rNow; sumAcc += rAcc;
    if (rNow > maxNow) { maxNow = rNow; worstNow = m.marketId.toString(); }
    if (rAcc > maxAcc) { maxAcc = rAcc; worstAcc = m.marketId.toString(); }
    if (m.marketId.toString() === "211420126205125") {
      target = { id: "211420126205125", rNow, rAcc, pNow: priceFromReserves(x, y, lNow), pAcc: priceFromReserves(x, y, lAcc), lastAcc, endTs };
    }
  }
  console.log(`mean|residual| now-based=${(sumNow / live.length).toFixed(1)} accrual-based=${(sumAcc / live.length).toFixed(1)}`);
  console.log(`max|residual| now-based=${maxNow.toFixed(1)} (market ${worstNow}) accrual-based=${maxAcc.toFixed(1)} (market ${worstAcc})`);
  if (target) console.log(`target 211420126205125: rNow=${target.rNow.toFixed(1)} rAcc=${target.rAcc.toFixed(1)} priceNow=${(target.pNow * 100).toFixed(2)}% priceAcc=${(target.pAcc * 100).toFixed(2)}% lastAccrualTs=${target.lastAcc} endTs=${target.endTs}`);
  else console.log("target market 211420126205125 not in live set (expired/resolved?)");
}
main().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
