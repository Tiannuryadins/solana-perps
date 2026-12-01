// agent.test.cjs — unit tests (no network, no wallet, no transactions).
//   node agent.test.cjs
const assert = require("assert");
const { impliedProbAbove, pickStrike, probToBps, minOutFromQuote } = require("./price.cjs");
const { decideTrade, quoteCorrection, decideOutcome, buildSeedPlan, reservesForPrice } = require("./agent.cjs");
const { waitForConfirmation } = require("./confirm.cjs");

let passed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { console.error(`FAIL ${name}: ${e.message}`); process.exitCode = 1; }
}

const YEAR = 365.25 * 24 * 3600;

check("impliedProb: at-the-money ~0.48-0.50 (driftless lognormal, 4d left)", () => {
  const p = impliedProbAbove(100, 100, 4 * 24 * 3600, "SOL");
  assert.ok(p > 0.45 && p < 0.51, `got ${p}`);
});
check("impliedProb: deep ITM ~1, deep OTM ~0", () => {
  assert.ok(impliedProbAbove(200, 100, 4 * 24 * 3600, "SOL") > 0.99);
  assert.ok(impliedProbAbove(50, 100, 4 * 24 * 3600, "SOL") < 0.01);
});
check("impliedProb: higher vol flattens OTM prob upward", () => {
  const low = impliedProbAbove(90, 100, 4 * 24 * 3600, "BTC"); // vol .6
  const high = impliedProbAbove(90, 100, 4 * 24 * 3600, "SOL"); // vol .8
  assert.ok(high > low, `SOL ${high} should exceed BTC ${low}`);
});
check("impliedProb: expired market is decided by spot vs strike", () => {
  assert.strictEqual(impliedProbAbove(101, 100, 0, "SOL"), 1);
  assert.strictEqual(impliedProbAbove(99, 100, 0, "SOL"), 0);
});
check("impliedProb: rejects bad inputs", () => {
  assert.throws(() => impliedProbAbove(0, 100, 1000, "SOL"));
  assert.throws(() => impliedProbAbove(100, -5, 1000, "SOL"));
});

check("pickStrike: rounds UP to nearest step", () => {
  assert.strictEqual(pickStrike(72.07, "SOL"), 75);
  assert.strictEqual(pickStrike(75, "SOL"), 75);
  assert.strictEqual(pickStrike(59337, "BTC"), 60000);
  assert.strictEqual(pickStrike(60000, "BTC"), 60000);
});

check("probToBps: clamps to [100, 9900]", () => {
  assert.strictEqual(probToBps(0.5), 5000);
  assert.strictEqual(probToBps(0), 100);
  assert.strictEqual(probToBps(1), 9900);
  assert.strictEqual(probToBps(0.9999), 9900);
});

check("minOut: exactly 0.98x quote, floored", () => {
  assert.strictEqual(minOutFromQuote(1_000_000), 980_000);
  assert.strictEqual(minOutFromQuote(101), 98); // floor(98.98)
});

check("decideTrade: buys YES when feed >> AMM, NO when feed << AMM, holds inside band", () => {
  assert.strictEqual(decideTrade(0.5, 0.6).action, "buyYes");
  assert.strictEqual(decideTrade(0.5, 0.4).action, "buyNo");
  assert.strictEqual(decideTrade(0.5, 0.51).action, "hold");
  assert.strictEqual(decideTrade(0.5, 0.49).action, "hold");
  assert.strictEqual(decideTrade(0.5, 0.52).action, "hold"); // 2pp < 3% threshold
  assert.strictEqual(decideTrade(0.5, 0.54).action, "buyYes");
});

check("reservesForPrice: round-trips through priceFromReserves (invariant)", () => {
  const { priceFromReserves } = require("@pm-amm/sdk/math");
  for (const p of [0.2, 0.42, 0.5, 0.65, 0.8]) {
    const { x, y } = reservesForPrice(p, 125_000_000);
    const back = priceFromReserves(x, y, 125_000_000);
    assert.ok(Math.abs(back - p) < 1e-6, `price ${p} -> ${back}`);
  }
});

check("quoteCorrection: minOut = 0.98x quote and price moves toward the trade", () => {
  // Pool state MUST satisfy the pm-AMM invariant (x=y=L/2 does NOT — it
  // makes estimateSwapOutput clamp output to 0; see reservesForPrice).
  const { x, y } = reservesForPrice(0.5, 125_000_000);
  const q = quoteCorrection({ x, y, lEff: 125_000_000 }, "yes", 5);
  assert.strictEqual(q.minOut, Math.floor(q.quoteOutput * 0.98));
  assert.ok(q.quoteOutput > 0, `quote output should be > 0, got ${q.quoteOutput}`);
  assert.ok(q.priceAfter > 0.5, `buying YES must raise YES price, got ${q.priceAfter}`);
  const qNo = quoteCorrection({ x, y, lEff: 125_000_000 }, "no", 5);
  assert.ok(qNo.quoteOutput > 0);
  assert.ok(qNo.priceAfter < 0.5, `buying NO must lower YES price, got ${qNo.priceAfter}`);
});

check("decideOutcome: close above strike = yes", () => {
  assert.strictEqual(decideOutcome(75.01, 75), "yes");
  assert.strictEqual(decideOutcome(75, 75), "no"); // ties resolve NO ("above" is strict)
  assert.strictEqual(decideOutcome(74.99, 75), "no");
});

check("buildSeedPlan: strikes/probs/bps from a fake feed", () => {
  const feed = {
    SOL: { price: 72.07, source: "test", at: "2026-12-01T00:00:00.000Z" },
    BTC: { price: 59337, source: "test", at: "2026-12-01T00:00:00.000Z" },
  };
  const plan = buildSeedPlan(feed, "2026-12-05T21:00:00Z");
  assert.strictEqual(plan.length, 2);
  assert.strictEqual(plan[0].symbol, "SOL");
  assert.strictEqual(plan[0].strike, 75);
  assert.strictEqual(plan[1].strike, 60000);
  assert.ok(plan[0].initialPriceBps >= 100 && plan[0].initialPriceBps <= 9900);
  assert.ok(plan[0].durationSecs >= 300);
});

// --- waitForConfirmation with a mocked connection (no network) ---
function mockConn(statuses) {
  let i = 0;
  return {
    async getSignatureStatuses() {
      const s = statuses[Math.min(i++, statuses.length - 1)];
      return { value: [s] };
    },
  };
}

(async () => {
  try {
    const r1 = await waitForConfirmation(mockConn([{ confirmationStatus: "confirmed", slot: 42, err: null }]), "sig1", 5000, 10);
    assert.strictEqual(r1.status, "confirmed");
    assert.strictEqual(r1.slot, 42);
    console.log("ok   waitForConfirmation: immediate confirmed");

    const r2 = await waitForConfirmation(
      mockConn([null, { confirmationStatus: "processed", slot: 1, err: null }, { confirmationStatus: "finalized", slot: 3, err: null }]),
      "sig2", 5000, 10);
    assert.strictEqual(r2.status, "finalized");
    console.log("ok   waitForConfirmation: polls processed -> finalized");

    const r3 = await waitForConfirmation(mockConn([{ confirmationStatus: "confirmed", slot: 9, err: { InstructionError: [0, "x"] } }]), "sig3", 5000, 10);
    assert.strictEqual(r3.status, "failed");
    console.log("ok   waitForConfirmation: surfaces on-chain error instead of hanging");

    let timedOut = false;
    try {
      await waitForConfirmation(mockConn([null]), "sig4", 50, 10);
    } catch (e) { timedOut = /timeout/.test(e.message); }
    assert.ok(timedOut, "expected timeout");
    console.log("ok   waitForConfirmation: times out with a clear error");

    passed += 4;
    console.log(`\n${passed} checks passed${process.exitCode ? " (with FAILURES above)" : ""}`);
  } catch (e) {
    console.error(`FAIL waitForConfirmation suite: ${e.message}`);
    process.exitCode = 1;
  }
})();
