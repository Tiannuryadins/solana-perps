import { PublicKey } from "@solana/web3.js";

/**
 * Central config for Odds. DEVNET ONLY — everything here is testnet/mock.
 * No mainnet addresses, no secrets, no private keys anywhere in this app.
 */
export const CONFIG = {
  rpc: "https://api.devnet.solana.com",
  programId: new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
  /** mock USDC (mUSDC), 6 decimals */
  usdcMint: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  usdcDecimals: 6,
  faucetUrl: "https://pm-amm-devnet.vercel.app/api/faucet",
  /** Reference pm-AMM app (for cross-checking markets). */
  referenceApp: "https://pm-amm-devnet.vercel.app",
  /** Swap fee charged by the pm-AMM program on the USDC leg (2%). */
  swapFeeBps: 200,
  /** Extra slippage tolerance applied on top of the fee-adjusted quote (1%). */
  slippageBps: 100,
  /** localStorage key for the burner wallet (per-app, so it never collides). */
  burnerStorageKey: "odds-burner-v1",
  /** Solana explorer cluster for tx links. */
  explorerCluster: "devnet",
} as const;

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=${CONFIG.explorerCluster}`;
}

export function explorerAccountUrl(address: string): string {
  return `https://explorer.solana.com/address/${address}?cluster=${CONFIG.explorerCluster}`;
}
