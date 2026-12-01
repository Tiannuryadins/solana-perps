// price.cjs — public price feeds + implied probability for "closes above $K" markets.
//
// Feed chain (tested live from this VM, 1 Dec 2026):
//   1. CoinGecko /simple/price — DIRECT fetch works (no key, no proxy needed)
//   2. Coinbase Exchange /products/<SYM>-USD/ticker — DIRECT fetch works
//   3. Kraken /0/public/Ticker — DIRECT fetch works
//   4. Binance /api/v3/ticker/price — BLOCKED both direct and via proxy
//      (HTTP 451 "restricted location" — the egress IP is geo-blocked).
//      Kept in code as a last resort, but it is NOT expected to work here.
//   CoinGecko via ProxyAgent (undici, process.env.HTTPS_PROXY) also works
//   and is tried when the direct fetch fails (e.g. DNS/proxy-only envs).
//
// No API keys anywhere. Every quote returned carries { price, source, at }
// so resolutions can be audited later (see resolutions.jsonl).

const { ProxyAgent } = require("undici");

const CG_IDS = { SOL: "solana", BTC: "bitcoin" };
const CB_SYMBOLS = { SOL: "SOL-USD", BTC: "BTC-USD" };
const KRAKEN_PAIRS = { SOL: "SOLUSD", BTC: "XBTUSD" };

const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy || "";
let proxyAgent = null;
function getProxyAgent() {
  if (!PROXY) return null;
  if (!proxyAgent) proxyAgent = new ProxyAgent(PROXY);
  return proxyAgent;
}

async function fetchJson(url, { viaProxy = false } = {}) {
  const opts = { signal: AbortSignal.timeout(15000) };
  if (viaProxy) {
    const agent = getProxyAgent();
    if (!agent) throw new Error("no proxy configured");
    opts.dispatcher = agent;
  }
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** One attempt against one source for one symbol. Returns {price, source, at} or throws. */
async function trySource(source, symbol) {
  const at = new Date().toISOString();
  if (source === "coingecko") {
    const j = await fetchJson(
      `https://api.coingecko.com/api/v3/simple/price?ids=${CG_IDS[symbol]}&vs_currencies=usd`,
    );
    const p = j?.[CG_IDS[symbol]]?.usd;
    if (typeof p !== "number" || p <= 0) throw new Error("bad coingecko payload");
    return { price: p, source: "coingecko", at };
  }
  if (source === "coingecko-proxy") {
    const j = await fetchJson(
      `https://api.coingecko.com/api/v3/simple/price?ids=${CG_IDS[symbol]}&vs_currencies=usd`,
      { viaProxy: true },
    );
    const p = j?.[CG_IDS[symbol]]?.usd;
    if (typeof p !== "number" || p <= 0) throw new Error("bad coingecko payload");
    return { price: p, source: "coingecko-via-proxy", at };
  }
  if (source === "coinbase") {
    const j = await fetchJson(`https://api.exchange.coinbase.com/products/${CB_SYMBOLS[symbol]}/ticker`);
    const p = Number(j?.price);
    if (!Number.isFinite(p) || p <= 0) throw new Error("bad coinbase payload");
    return { price: p, source: "coinbase", at };
  }
  if (source === "kraken") {
    const j = await fetchJson(`https://api.kraken.com/0/public/Ticker?pair=${KRAKEN_PAIRS[symbol]}`);
    const pair = j?.result?.[KRAKEN_PAIRS[symbol]];
    const p = Number(pair?.c?.[0]);
    if (!Number.isFinite(p) || p <= 0) throw new Error("bad kraken payload");
    return { price: p, source: "kraken", at };
  }
  if (source === "binance") {
    const j = await fetchJson(
      `https://api.binance.com/api/v3/ticker/price?symbol=${symbol}USDT`,
    );
    const p = Number(j?.price);
    if (!Number.isFinite(p) || p <= 0) throw new Error("bad binance payload");
    return { price: p, source: "binance", at };
  }
  throw new Error(`unknown source ${source}`);
}

const SOURCE_CHAIN = ["coingecko", "coinbase", "kraken", "coingecko-proxy", "binance"];

/**
 * Spot price for SOL or BTC, trying sources in order.
 * Returns { price, source, at, attempts: [{source, ok, error?}] }.
 */
async function fetchSpotPrice(symbol) {
  const attempts = [];
  for (const source of SOURCE_CHAIN) {
    try {
      const q = await trySource(source, symbol);
      attempts.push({ source, ok: true });
      return { ...q, attempts };
    } catch (e) {
      attempts.push({ source, ok: false, error: String(e.message).slice(0, 120) });
    }
  }
  throw new Error(`all price sources failed for ${symbol}: ${JSON.stringify(attempts)}`);
}

/** Spot prices for both symbols (independent — one failing does not kill the other). */
async function fetchSpotPrices() {
  const out = {};
  for (const symbol of ["SOL", "BTC"]) {
    try {
      out[symbol] = await fetchSpotPrice(symbol);
    } catch (e) {
      out[symbol] = { error: String(e.message).slice(0, 200) };
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Implied probability: P(S_T > K) under lognormal spot, risk-neutral drift 0.
//   d2 = (ln(S/K) - 0.5 * sigma^2 * T) / (sigma * sqrt(T))
//   P  = Phi(d2)
// Annualised vols are assumptions, documented in README (SOL 80%, BTC 60%).
// capitalPhi comes from the pm-AMM SDK's own math module (same approx the
// program's pricing is built on), so the agent and the AMM speak one language.
// ---------------------------------------------------------------------------
const { capitalPhi } = require("@pm-amm/sdk/math");

const ANNUAL_VOL = { SOL: 0.8, BTC: 0.6 };

function impliedProbAbove(spot, strike, secsLeft, symbol) {
  if (!(spot > 0 && strike > 0)) throw new Error("spot and strike must be > 0");
  const sigma = ANNUAL_VOL[symbol] || 0.7;
  const T = Math.max(secsLeft, 0) / (365.25 * 24 * 3600); // years
  if (T <= 0) return spot > strike ? 1 : 0; // expired: the close is already known
  const d2 = (Math.log(spot / strike) - 0.5 * sigma * sigma * T) / (sigma * Math.sqrt(T));
  return Math.min(Math.max(capitalPhi(d2), 0.001), 0.999);
}

/** Round a strike up to the nearest round step above spot (SOL $5, BTC $1000). */
function pickStrike(spot, symbol) {
  const step = symbol === "BTC" ? 1000 : 5;
  return Math.ceil(spot / step) * step;
}

/** Probability (0..1) -> seed price in bps, clamped to the on-chain range [100, 9900]. */
function probToBps(p) {
  return Math.min(9900, Math.max(100, Math.round(p * 10000)));
}

/** minOut for a swap: quote is fee-unaware, fee is 2% on the USDC leg. */
function minOutFromQuote(quoteOutput) {
  return Math.floor(quoteOutput * 0.98);
}

module.exports = {
  fetchSpotPrice,
  fetchSpotPrices,
  impliedProbAbove,
  pickStrike,
  probToBps,
  minOutFromQuote,
  SOURCE_CHAIN,
  ANNUAL_VOL,
};
