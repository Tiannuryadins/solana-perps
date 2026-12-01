/**
 * pm-AMM helpers: market state from on-chain reserves, buy/sell quotes.
 *
 * Pricing follows the pm-AMM invariant — EXCEPT for one correction to the
 * official quickstart formula, verified live against devnet on 1 Dec 2026:
 *
 *   Official docs say:  L_eff = lZero * sqrt(endTs - now)
 *   Reality: the stored reserves only satisfy the dynamic invariant
 *   `(y-x)*Phi((y-x)/L) + L*phi((y-x)/L) - y = 0` when
 *   L = lZero * sqrt(endTs - lastAccrualTs).
 *
 *   The program accrues lazily (permissionless `accrue` ix); between accrues
 *   the stored reserves still correspond to the L of the last accrual, and
 *   accrual itself is price-preserving (it releases reserves to LPs at the
 *   same price). So the executable price is Phi((y-x)/L_accrual), NOT the
 *   now-based figure — which overstates moves by up to ~7 points on stale
 *   markets (verified: market #211420126205125 shows 67.27% now-based vs
 *   63.76% accrual-based, invariant residual -10,752,095 vs -3; market
 *   #34670044014448: 21.37% vs 28.05%, residual -4,569,735 vs 0).
 *   For freshly-created/accrued markets both formulas agree.
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { MarketAccount } from "@pm-amm/sdk";
import { decodeName } from "@pm-amm/sdk";
import {
  estimateSwapOutput,
  formatTimeRemaining,
  i80f48ToNumber,
  priceFromReserves,
} from "@pm-amm/sdk/math";
import { CONFIG } from "./config";

export interface MarketState {
  /** YES price, 0..1 */
  priceYes: number;
  /** NO price, 0..1 (= 1 - priceYes) */
  priceNo: number;
  /** Effective liquidity (raw µUSDC units, float) */
  lEff: number;
  /** Reserves in raw µUSDC units (float, from Q64.64 on-chain values) */
  reserveYes: number;
  reserveNo: number;
  endTs: number;
  secondsLeft: number;
  expired: boolean;
}

export function marketState(m: MarketAccount, nowSecs = Math.floor(Date.now() / 1000)): MarketState {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  // L at the last accrual — see the header note: this is the L the stored
  // reserves are actually consistent with. (endTs - now would only be right
  // for a market accrued in the last few seconds.)
  const lastAccrualTs = m.lastAccrualTs.toNumber();
  const lEff = lZero * Math.sqrt(Math.max(endTs - lastAccrualTs, 1));
  const x = i80f48ToNumber(m.reserveYes);
  const y = i80f48ToNumber(m.reserveNo);
  const priceYes = priceFromReserves(x, y, lEff);
  return {
    priceYes,
    priceNo: 1 - priceYes,
    lEff,
    reserveYes: x,
    reserveNo: y,
    endTs,
    secondsLeft: endTs - nowSecs,
    expired: endTs <= nowSecs,
  };
}

export function marketName(m: MarketAccount): string {
  return decodeName(m.name) || `Market #${m.marketId.toString()}`;
}

/** 1 = YES, 2 = NO (program convention, also used by BetVault); 0/255 = unset. */
export function winningSideLabel(m: MarketAccount): "YES" | "NO" | null {
  if (!m.resolved) return null;
  if (m.winningSide === 1) return "YES";
  if (m.winningSide === 2) return "NO";
  return null;
}

export function formatCountdown(endTs: number): string {
  return formatTimeRemaining(endTs);
}

export function formatPct(price: number): string {
  return `${(price * 100).toFixed(1)}%`;
}

export function formatUsdc(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 0 });
}

export const toRaw = (human: number): number => Math.round(human * 10 ** CONFIG.usdcDecimals);
export const fromRaw = (raw: number): number => raw / 10 ** CONFIG.usdcDecimals;

export interface BuyQuote {
  /** Tokens the buyer is expected to receive (raw µ units). */
  outputRaw: number;
  /** Minimum output to pass on-chain (fee + slippage applied). */
  minOutRaw: number;
  priceAfter: number;
  priceImpactPct: number;
}

/** Quote buying YES or NO with `amountUsdc` mUSDC. */
export function quoteBuy(
  st: MarketState,
  side: "yes" | "no",
  amountUsdc: number,
): BuyQuote {
  const amountInRaw = toRaw(amountUsdc);
  const feeAdjusted = amountInRaw * (1 - CONFIG.swapFeeBps / 10_000);
  const { output, priceAfter, priceImpact } = estimateSwapOutput(
    st.reserveYes,
    st.reserveNo,
    st.lEff,
    feeAdjusted,
    side,
  );
  const minOutRaw = Math.floor(output * (1 - CONFIG.slippageBps / 10_000));
  return { outputRaw: output, minOutRaw, priceAfter, priceImpactPct: priceImpact * 100 };
}

export interface SellQuote {
  /** mUSDC the seller is expected to receive (human units, after the 2% fee). */
  usdcOut: number;
  /** Minimum USDC out to pass on-chain (raw µ units, fee + slippage applied). */
  minOutRaw: number;
  priceAfter: number;
}

/**
 * Quote selling `tokens` YES/NO tokens for mUSDC by inverting the buy curve:
 * find the USDC input whose buy output equals `tokens`, then charge the 2%
 * sell fee on that. Bisection, ~40 cheap iterations.
 */
export function quoteSell(
  st: MarketState,
  side: "yes" | "no",
  tokens: number,
): SellQuote | null {
  const tokensRaw = toRaw(tokens);
  if (tokensRaw <= 0 || st.lEff <= 0) return null;
  // Upper bound: buying `tokensRaw` tokens can never cost more than the
  // tokens themselves at price 1 (plus curve effects); start generous and
  // grow until the buy output covers the sell size.
  let lo = 0;
  let hi = tokensRaw;
  const buyOut = (usdcRaw: number) =>
    estimateSwapOutput(st.reserveYes, st.reserveNo, st.lEff, usdcRaw, side).output;
  let guard = 0;
  while (buyOut(hi) < tokensRaw && guard < 12) {
    hi *= 2;
    guard++;
  }
  if (buyOut(hi) < tokensRaw) return null; // sell size exceeds what the curve can absorb
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2;
    if (buyOut(mid) < tokensRaw) lo = mid;
    else hi = mid;
  }
  const usdcPreFee = (lo + hi) / 2;
  const usdcAfterFee = usdcPreFee * (1 - CONFIG.swapFeeBps / 10_000);
  const minOutRaw = Math.floor(usdcAfterFee * (1 - CONFIG.slippageBps / 10_000));
  const { priceAfter } = estimateSwapOutput(
    st.reserveYes,
    st.reserveNo,
    st.lEff,
    usdcPreFee,
    side,
  );
  return { usdcOut: fromRaw(usdcAfterFee), minOutRaw, priceAfter };
}

/** YES/NO token balance (human units) of `owner` for a market. */
export async function tokenBalance(
  connection: Connection,
  mint: PublicKey,
  owner: PublicKey,
): Promise<number> {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  try {
    const b = await connection.getTokenAccountBalance(ata);
    return Number(b.value.uiAmount ?? 0);
  } catch {
    return 0; // no token account yet
  }
}

export interface Position {
  yes: number;
  no: number;
}

/** Both outcome-token balances for one market. */
export async function marketPosition(
  connection: Connection,
  market: MarketAccount,
  owner: PublicKey,
): Promise<Position> {
  const [yes, no] = await Promise.all([
    tokenBalance(connection, market.yesMint, owner),
    tokenBalance(connection, market.noMint, owner),
  ]);
  return { yes, no };
}
