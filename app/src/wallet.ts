/**
 * Wallet-adapter support (Phantom / Solflare) without React.
 *
 * Uses the standard wallet-adapter adapters directly: each adapter is
 * connected, and the resulting signer is wrapped into an AnchorProvider so
 * the same PmAmmClient code serves both the burner wallet and real wallets.
 * Devnet only.
 */
import { Connection } from "@solana/web3.js";
import { AnchorProvider, type Wallet } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { CONFIG } from "./config";

export type AdapterName = "phantom" | "solflare";

export interface ConnectedWallet {
  name: AdapterName;
  label: string;
  client: PmAmmClient;
  publicKeyBase58: string;
  disconnect: () => Promise<void>;
}

function makeAdapter(name: AdapterName) {
  if (name === "phantom") return new PhantomWalletAdapter();
  return new SolflareWalletAdapter();
}

function adapterLabel(name: AdapterName): string {
  return name === "phantom" ? "Phantom" : "Solflare";
}

export function isAdapterInstalled(name: AdapterName): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as Record<string, unknown>;
  if (name === "phantom") {
    const sol = w.solana as { isPhantom?: boolean } | undefined;
    return Boolean(sol?.isPhantom);
  }
  const sf = w.solflare as unknown | undefined;
  return Boolean(sf);
}

export async function connectAdapter(
  connection: Connection,
  name: AdapterName,
): Promise<ConnectedWallet> {
  const adapter = makeAdapter(name);
  await adapter.connect();
  if (!adapter.publicKey) throw new Error(`${adapterLabel(name)} connected but gave no public key`);
  // AnchorProvider accepts any wallet with publicKey + signTransaction /
  // signAllTransactions; the adapter satisfies that interface.
  const provider = new AnchorProvider(
    connection,
    adapter as unknown as Wallet,
    { commitment: "confirmed" },
  );
  const client = PmAmmClient.fromProvider(provider, CONFIG.programId, CONFIG.usdcMint);
  return {
    name,
    label: adapterLabel(name),
    client,
    publicKeyBase58: adapter.publicKey.toBase58(),
    disconnect: async () => {
      await adapter.disconnect();
    },
  };
}
