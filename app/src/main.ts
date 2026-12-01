/**
 * Odds — Solana devnet prediction markets on pm-AMM.
 *
 * Vanilla TypeScript SPA (no framework): market list, market detail with
 * buy/sell + claim, create-market form, burner wallet + Phantom/Solflare.
 *
 * DEVNET ONLY — mock USDC (mUSDC), no real money. Nothing here touches
 * mainnet, and the app never holds or asks for any private key except the
 * devnet burner keypair it creates itself in the visitor's own browser
 * (localStorage), which is only ever used on devnet.
 */
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient, type MarketAccount } from "@pm-amm/sdk";
import { CONFIG, explorerTxUrl, explorerAccountUrl } from "./config";
import {
  createBurnerClient,
  ensureFunded,
  exportBurner,
  fundBurner,
  getBalances,
  importBurner,
  loadOrCreateBurner,
  resetBurner,
  type Balances,
} from "./burner";
import {
  formatCountdown,
  formatPct,
  formatUsdc,
  fromRaw,
  marketName,
  marketPosition,
  marketState,
  quoteBuy,
  quoteSell,
  toRaw,
  winningSideLabel,
  type MarketState,
  type Position,
} from "./pmamm";
import { connectAdapter, isAdapterInstalled, type ConnectedWallet } from "./wallet";
import "./styles.css";

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const connection = new Connection(CONFIG.rpc, "confirmed");
const readOnly = PmAmmClient.readOnly(connection, CONFIG.programId, CONFIG.usdcMint);

interface Signer {
  kind: "burner" | "wallet";
  label: string;
  publicKey: PublicKey;
  client: PmAmmClient;
  disconnect?: () => Promise<void>;
}

interface ListedMarket {
  pda: PublicKey;
  account: MarketAccount;
}

let signer: Signer | null = null;
let balances: Balances | null = null;
let markets: ListedMarket[] = [];
let marketsLoading = false;
let marketsError: string | null = null;
let selectedPda: string | null = null;
let selected: { pda: PublicKey; account: MarketAccount; state: MarketState } | null = null;
let position: Position | null = null;
let tradeAmount = "10";
let tradeMode: "buy" | "sell" = "buy";
let status: { kind: "info" | "ok" | "error"; text: string; tx?: string } | null = null;
let busy = false;

const app = document.getElementById("app")!;

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

async function loadMarkets(): Promise<void> {
  marketsLoading = true;
  marketsError = null;
  render();
  try {
    const all = await readOnly.fetchAllMarkets();
    const now = Math.floor(Date.now() / 1000);
    markets = all
      .filter((m) => m.account.collateralMint.equals(CONFIG.usdcMint))
      .map((m) => ({ pda: m.publicKey, account: m.account }))
      .sort((a, b) => {
        const liveA = !a.account.resolved && a.account.endTs.toNumber() > now;
        const liveB = !b.account.resolved && b.account.endTs.toNumber() > now;
        if (liveA !== liveB) return liveA ? -1 : 1;
        return a.account.endTs.toNumber() - b.account.endTs.toNumber();
      });
  } catch (e) {
    marketsError = e instanceof Error ? e.message : String(e);
  } finally {
    marketsLoading = false;
    render();
  }
}

async function refreshSelected(): Promise<void> {
  if (!selectedPda) return;
  const pda = new PublicKey(selectedPda);
  const account = await readOnly.fetchMarket(pda);
  if (!account) {
    selected = null;
    render();
    return;
  }
  selected = { pda, account, state: marketState(account) };
  if (signer) {
    position = await marketPosition(connection, account, signer.publicKey);
    balances = await getBalances(connection, signer.publicKey);
  } else {
    position = null;
  }
  render();
}

async function refreshBalances(): Promise<void> {
  if (!signer) return;
  balances = await getBalances(connection, signer.publicKey);
  render();
}

function setStatus(kind: "info" | "ok" | "error", text: string, tx?: string): void {
  status = { kind, text, tx };
  render();
}

// ---------------------------------------------------------------------------
// Signer setup
// ---------------------------------------------------------------------------

async function startBurner(): Promise<void> {
  if (busy) return;
  busy = true;
  setStatus("info", "Creating your burner wallet…");
  try {
    const kp = loadOrCreateBurner();
    const client = createBurnerClient(connection, kp);
    signer = { kind: "burner", label: "Burner wallet", publicKey: kp.publicKey, client };
    const { balances: b, fund } = await ensureFunded(connection, kp.publicKey);
    balances = b;
    if (fund && fund.funded) {
      setStatus(
        "ok",
        `Burner wallet funded with ${formatUsdc(fund.usdc)} mUSDC + ${fund.sol} devnet SOL. Trade away — one tap, no popups.`,
        fund.signature || undefined,
      );
    } else if (fund && !fund.funded) {
      setStatus(
        "error",
        `Burner wallet created but the faucet said: ${fund.reason}. You can still browse markets; tap "Top up" to retry.`,
      );
    } else {
      setStatus("ok", `Burner wallet ready — ${formatUsdc(b.usdc)} mUSDC · ${b.sol.toFixed(4)} SOL.`);
    }
    if (selectedPda) await refreshSelected();
    render();
  } catch (e) {
    setStatus("error", `Burner wallet failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy = false;
    render();
  }
}

async function connectWallet(kind: "phantom" | "solflare"): Promise<void> {
  if (busy) return;
  busy = true;
  setStatus("info", `Connecting ${kind === "phantom" ? "Phantom" : "Solflare"}…`);
  try {
    const w: ConnectedWallet = await connectAdapter(connection, kind);
    signer = {
      kind: "wallet",
      label: w.label,
      publicKey: new PublicKey(w.publicKeyBase58),
      client: w.client,
      disconnect: w.disconnect,
    };
    balances = await getBalances(connection, signer.publicKey);
    setStatus("ok", `Connected ${w.label} (${w.publicKeyBase58.slice(0, 4)}…${w.publicKeyBase58.slice(-4)}). Devnet only.`);
    if (selectedPda) await refreshSelected();
  } catch (e) {
    setStatus("error", `Wallet connect failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy = false;
    render();
  }
}

async function disconnectSigner(): Promise<void> {
  if (signer?.disconnect) {
    try {
      await signer.disconnect();
    } catch {
      /* ignore */
    }
  }
  signer = null;
  balances = null;
  position = null;
  setStatus("info", "Disconnected.");
}

async function topUpBurner(): Promise<void> {
  if (!signer || signer.kind !== "burner") return;
  if (busy) return;
  busy = true;
  render();
  try {
    const fund = await fundBurner(connection, signer.publicKey);
    if (fund.funded) {
      balances = await getBalances(connection, signer.publicKey);
      setStatus("ok", `Faucet topped you up: +${formatUsdc(fund.usdc)} mUSDC + ${fund.sol} SOL.`, fund.signature);
    } else {
      setStatus("error", `Faucet refused: ${fund.reason}${fund.retryAfterSecs ? ` (retry in ~${fund.retryAfterSecs}s)` : ""}`);
    }
  } finally {
    busy = false;
    render();
  }
}

// ---------------------------------------------------------------------------
// Trading
// ---------------------------------------------------------------------------

function selectedQuote():
  | { label: string; minOutRaw: number; disabledReason?: string }
  | null {
  if (!selected) return null;
  const amt = Number(tradeAmount);
  if (!Number.isFinite(amt) || amt <= 0) return { label: "Enter an amount first.", minOutRaw: 0 };
  if (tradeMode === "buy") {
    const qYes = quoteBuy(selected.state, "yes", amt);
    const qNo = quoteBuy(selected.state, "no", amt);
    return {
      label: `${formatUsdc(amt)} mUSDC buys ≈ ${formatUsdc(fromRaw(qYes.outputRaw))} YES (${formatPct(qYes.priceAfter)} after) or ≈ ${formatUsdc(fromRaw(qNo.outputRaw))} NO (${formatPct(1 - qNo.priceAfter)} NO after). Fee 2% already in the quote; 1% slippage allowed.`,
      minOutRaw: 0,
    };
  }
  const qYes = quoteSell(selected.state, "yes", amt);
  const qNo = quoteSell(selected.state, "no", amt);
  if (!qYes || !qNo) return { label: "Amount too large for the pool to absorb.", minOutRaw: 0 };
  return {
    label: `Selling ${formatUsdc(amt)} YES returns ≈ ${formatUsdc(qYes.usdcOut)} mUSDC, or ${formatUsdc(amt)} NO returns ≈ ${formatUsdc(qNo.usdcOut)} mUSDC (after 2% fee; 1% slippage allowed).`,
    minOutRaw: 0,
  };
}

async function doSwap(direction: "usdcToYes" | "usdcToNo" | "yesToUsdc" | "noToUsdc"): Promise<void> {
  if (!signer || !selected || busy) return;
  const amt = Number(tradeAmount);
  if (!Number.isFinite(amt) || amt <= 0) {
    setStatus("error", "Enter a valid amount first.");
    return;
  }
  busy = true;
  render();
  try {
    const isBuy = direction.startsWith("usdcTo");
    let amountInRaw: number;
    let minOutRaw: number;
    if (isBuy) {
      const side = direction === "usdcToYes" ? "yes" : "no";
      const q = quoteBuy(selected.state, side, amt);
      amountInRaw = toRaw(amt);
      minOutRaw = q.minOutRaw;
    } else {
      const side = direction === "yesToUsdc" ? "yes" : "no";
      const q = quoteSell(selected.state, side, amt);
      if (!q) throw new Error("Amount too large for the pool to absorb.");
      amountInRaw = toRaw(amt);
      minOutRaw = q.minOutRaw;
    }
    setStatus("info", "Sending swap — confirm in your wallet if it asks…");
    const sig = await signer.client.send.swap(selected.pda, direction, amountInRaw, minOutRaw);
    setStatus("ok", `Swap confirmed.`, sig);
    await refreshSelected();
  } catch (e) {
    setStatus("error", `Swap failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy = false;
    render();
  }
}

async function doClaim(): Promise<void> {
  if (!signer || !selected || busy) return;
  busy = true;
  render();
  try {
    const sig = await signer.client.send.claimWinnings(selected.pda);
    setStatus("ok", "Winnings claimed — 1 mUSDC per winning token.", sig);
    await refreshSelected();
  } catch (e) {
    setStatus("error", `Claim failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy = false;
    render();
  }
}

async function doResolve(side: "yes" | "no"): Promise<void> {
  if (!signer || !selected || busy) return;
  busy = true;
  render();
  try {
    const sig = await signer.client.send.resolveMarket(selected.pda, side);
    setStatus("ok", `Market resolved as ${side.toUpperCase()}. Winners can now claim.`, sig);
    await refreshSelected();
    await loadMarkets();
  } catch (e) {
    setStatus("error", `Resolve failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy = false;
    render();
  }
}

async function doCreateMarket(form: HTMLFormElement): Promise<void> {
  if (!signer || busy) return;
  const data = new FormData(form);
  const name = String(data.get("name") ?? "").trim();
  const durationSecs = Number(data.get("durationSecs"));
  const initialPriceBps = Number(data.get("initialPriceBps"));
  const depositUsdc = Number(data.get("depositUsdc"));
  if (!name || name.length > 64) return setStatus("error", "Question must be 1–64 characters.");
  if (!Number.isFinite(durationSecs) || durationSecs < 300) {
    return setStatus("error", "Duration must be at least 300 seconds (5 minutes).");
  }
  if (!Number.isFinite(initialPriceBps) || initialPriceBps < 100 || initialPriceBps > 9900) {
    return setStatus("error", "Initial YES price must be between 1% and 99%.");
  }
  if (!Number.isFinite(depositUsdc) || depositUsdc <= 0) {
    return setStatus("error", "Liquidity deposit must be more than 0 mUSDC.");
  }
  busy = true;
  render();
  try {
    const { marketId, marketPda, signature } = await signer.client.send.createMarket({
      name,
      durationSecs,
      initialPriceBps,
      depositUsdc,
    });
    setStatus(
      "ok",
      `Market #${marketId} created: "${name}" — you are its resolution authority. Resolve it after it ends.`,
      signature,
    );
    await loadMarkets();
    selectedPda = marketPda;
    await refreshSelected();
  } catch (e) {
    setStatus("error", `Create market failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy = false;
    render();
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

function walletBar(): string {
  if (!signer) {
    return `<div class="wallet-bar">
      <button data-action="start-burner" ${busy ? "disabled" : ""}>⚡ Start trading instantly</button>
      <span class="muted">no wallet needed — burner wallet, auto-funded with 1,000 mUSDC</span>
      <span class="spacer"></span>
      <button data-action="connect-phantom" ${busy ? "disabled" : ""}>Connect Phantom</button>
      <button data-action="connect-solflare" ${busy ? "disabled" : ""}>Connect Solflare</button>
    </div>
    <p class="hint">Burner wallet: a devnet-only keypair is created in <em>your</em> browser and funded from the pm-AMM faucet. Or connect Phantom / Solflare (devnet). Nothing here ever touches mainnet.</p>`;
  }
  const b = balances ? `${formatUsdc(balances.usdc)} mUSDC · ${balances.sol.toFixed(4)} SOL` : "loading balances…";
  return `<div class="wallet-bar">
    <span class="wallet-chip">${esc(signer.label)} · ${esc(signer.publicKey.toBase58().slice(0, 4))}…${esc(signer.publicKey.toBase58().slice(-4))}</span>
    <span class="balances">${esc(b)}</span>
    ${signer.kind === "burner" ? `<button data-action="top-up" ${busy ? "disabled" : ""}>Top up faucet</button>` : ""}
    <button data-action="disconnect">Disconnect</button>
    ${signer.kind === "burner" ? `<details class="burner-tools"><summary>Burner tools</summary>
      <button data-action="export-burner">Copy secret key (devnet only)</button>
      <button data-action="import-burner">Import secret key…</button>
      <button data-action="reset-burner">Forget burner</button>
    </details>` : ""}
  </div>`;
}

function marketRow(m: ListedMarket): string {
  const now = Math.floor(Date.now() / 1000);
  const st = marketState(m.account, now);
  const live = !m.account.resolved && !st.expired;
  const ended = !m.account.resolved && st.expired;
  const winner = winningSideLabel(m.account);
  const statusLabel = m.account.resolved
    ? `Resolved: ${winner ?? "?"} won`
    : live
      ? "Live"
      : "Ended — awaiting resolution";
  return `<button class="market-row" data-action="select-market" data-pda="${m.pda.toBase58()}">
    <span class="m-name">${esc(marketName(m.account))}</span>
    <span class="m-price yes">${formatPct(st.priceYes)} YES</span>
    <span class="m-price no">${formatPct(st.priceNo)} NO</span>
    <span class="m-time">${m.account.resolved ? "resolved" : ended ? "ended" : `ends in ${formatCountdown(st.endTs)}`}</span>
    <span class="m-status ${m.account.resolved ? "resolved" : live ? "live" : "ended"}">${statusLabel}</span>
  </button>`;
}

function listView(): string {
  const live = markets.filter((m) => !m.account.resolved && m.account.endTs.toNumber() > Math.floor(Date.now() / 1000));
  return `<section>
    <div class="section-head">
      <h2>Markets <span class="count">${live.length} live · ${markets.length} total</span></h2>
      <button data-action="refresh" ${marketsLoading ? "disabled" : ""}>${marketsLoading ? "Loading…" : "↻ Refresh"}</button>
    </div>
    ${marketsError ? `<p class="error">Could not load markets: ${esc(marketsError)}</p>` : ""}
    ${marketsLoading && markets.length === 0 ? `<p class="muted">Loading markets from devnet…</p>` : ""}
    ${markets.length === 0 && !marketsLoading ? `<p class="muted">No markets found on devnet yet. Create the first one below.</p>` : ""}
    <div class="market-list">${markets.map(marketRow).join("")}</div>
  </section>
  ${createForm()}`;
}

function createForm(): string {
  return `<section>
    <h2>Create a market</h2>
    <p class="hint">You become the market's resolution authority — you resolve it YES/NO after it ends. Markets need ≥ 5 minutes duration. Liquidity is deposited from your wallet (mUSDC).</p>
    <form id="create-form" class="create-form">
      <label>Question
        <input name="name" type="text" maxlength="64" required placeholder="e.g. SOL > $200 on 5 Dec 21:00 UTC?" />
      </label>
      <label>Duration
        <select name="durationSecs">
          <option value="3600">1 hour</option>
          <option value="21600">6 hours</option>
          <option value="86400" selected>24 hours</option>
          <option value="259200">3 days</option>
          <option value="604800">7 days</option>
        </select>
      </label>
      <label>Initial YES price (%)
        <input name="initialPriceBps" type="number" min="1" max="99" value="50" required />
      </label>
      <label>Liquidity deposit (mUSDC)
        <input name="depositUsdc" type="number" min="1" step="any" value="50" required />
      </label>
      <button type="submit" ${!signer || busy ? "disabled" : ""}>${signer ? "Create market" : "Connect a wallet to create a market"}</button>
    </form>
  </section>`;
}

function detailView(): string {
  if (!selected) return `<p class="muted">Market not found.</p><button data-action="back">← All markets</button>`;
  const { account, state } = selected;
  const now = Math.floor(Date.now() / 1000);
  const live = !account.resolved && !state.expired;
  const winner = winningSideLabel(account);
  const isAuthority = signer?.publicKey.equals(account.authority) ?? false;
  const quote = selectedQuote();
  const canClaim =
    account.resolved &&
    position &&
    ((winner === "YES" && position.yes > 0) || (winner === "NO" && position.no > 0));

  return `<section>
    <button data-action="back">← All markets</button>
    <h2>${esc(marketName(account))}</h2>
    <p class="muted">Market #${account.marketId.toString()} ·
      <a href="${explorerAccountUrl(selected.pda.toBase58())}" target="_blank" rel="noreferrer">view on explorer</a> ·
      creator ${esc(account.authority.toBase58().slice(0, 4))}…${esc(account.authority.toBase58().slice(-4))}</p>
    <div class="prices">
      <div class="price-card yes"><div class="big">${formatPct(state.priceYes)}</div><div>YES</div></div>
      <div class="price-card no"><div class="big">${formatPct(state.priceNo)}</div><div>NO</div></div>
      <div class="price-card"><div class="big">${account.resolved ? "Resolved" : live ? formatCountdown(state.endTs) : "Ended"}</div><div>${account.resolved ? `${winner ?? "?"} won` : live ? "until expiry" : "awaiting resolution"}</div></div>
    </div>
    ${account.resolved ? `<p class="resolved-banner">Resolved: <strong>${winner ?? "?"}</strong> won. 1 winning token = 1 mUSDC.</p>` : ""}
    ${position && (position.yes > 0 || position.no > 0) ? `<p>Your position: <strong>${formatUsdc(position.yes)} YES</strong> · <strong>${formatUsdc(position.no)} NO</strong>${balances ? ` · balance ${formatUsdc(balances.usdc)} mUSDC` : ""}</p>` : signer ? `<p class="muted">You hold no YES/NO in this market yet.${balances ? ` Balance: ${formatUsdc(balances.usdc)} mUSDC.` : ""}</p>` : `<p class="muted">Connect a wallet (or start the burner wallet) to trade.</p>`}
    ${canClaim ? `<div class="claim-box"><p>🎉 You hold winning tokens!</p><button data-action="claim" ${busy ? "disabled" : ""}>Claim winnings</button></div>` : ""}
    ${!account.resolved && state.expired && isAuthority ? `<div class="resolve-box"><p>You created this market — resolve it now:</p>
      <button data-action="resolve-yes" ${busy ? "disabled" : ""}>Resolve YES</button>
      <button data-action="resolve-no" ${busy ? "disabled" : ""}>Resolve NO</button></div>` : ""}
    ${!account.resolved && state.expired && !isAuthority ? `<p class="muted">Market ended — waiting for its creator to resolve it.</p>` : ""}
    ${live ? `<div class="trade-box">
      <div class="trade-tabs">
        <button data-action="mode-buy" class="${tradeMode === "buy" ? "active" : ""}">Buy</button>
        <button data-action="mode-sell" class="${tradeMode === "sell" ? "active" : ""}">Sell</button>
      </div>
      <label>Amount (${tradeMode === "buy" ? "mUSDC to spend" : "YES/NO tokens to sell"})
        <input id="trade-amount" type="number" min="0" step="any" value="${esc(tradeAmount)}" />
      </label>
      ${quote ? `<p class="quote">${esc(quote.label)}</p>` : ""}
      <div class="trade-buttons">
        <button data-action="buy-yes" ${!signer || busy ? "disabled" : ""}>Buy YES</button>
        <button data-action="buy-no" ${!signer || busy ? "disabled" : ""}>Buy NO</button>
        ${tradeMode === "sell" ? `<button data-action="sell-yes" ${!signer || busy || !position || position.yes <= 0 ? "disabled" : ""}>Sell YES</button>
        <button data-action="sell-no" ${!signer || busy || !position || position.no <= 0 ? "disabled" : ""}>Sell NO</button>` : ""}
      </div>
      ${!signer ? `<p class="hint">Start the burner wallet or connect Phantom/Solflare to trade.</p>` : ""}
      <p class="hint">Quotes include the 2% pm-AMM swap fee + 1% slippage tolerance. Prices move with the pm-AMM curve — buying YES pushes YES up.</p>
    </div>` : ""}
  </section>`;
}

function render(): void {
  const statusHtml = status
    ? `<div class="status ${status.kind}">${esc(status.text)} ${status.tx ? `<a href="${explorerTxUrl(status.tx)}" target="_blank" rel="noreferrer">view tx ↗</a>` : ""} <button data-action="dismiss-status" aria-label="dismiss">×</button></div>`
    : "";
  app.innerHTML = `
    <header>
      <h1>Odds <span class="tag">Solana devnet · pm-AMM</span></h1>
      <p class="subtitle">Prediction markets on crypto prices — trade YES/NO shares, settle on-chain. Powered by PREDICT's pm-AMM.</p>
    </header>
    <div class="devnet-banner">⚠ Devnet only — mock USDC (mUSDC), no real money. Markets resolve manually by their creator (or the Odds auto-resolver); there is no oracle yet.</div>
    ${walletBar()}
    ${statusHtml}
    <main>${selectedPda ? detailView() : listView()}</main>
    <footer>
      <p class="muted">Built for the Solana “Perps &amp; Prediction Markets” hackathon (1–5 Dec 2026). Program <code>GV1FMG…TwN16y</code> · mUSDC <code>3WQ8hC…UMEWZ</code> · RPC devnet. <a href="${CONFIG.referenceApp}" target="_blank" rel="noreferrer">Reference pm-AMM app ↗</a></p>
    </footer>`;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

app.addEventListener("click", async (ev) => {
  const el = (ev.target as HTMLElement).closest("[data-action]") as HTMLElement | null;
  if (!el) return;
  const action = el.dataset.action!;
  const pda = el.dataset.pda;
  switch (action) {
    case "start-burner":
      await startBurner();
      break;
    case "connect-phantom":
      await connectWallet("phantom");
      break;
    case "connect-solflare":
      await connectWallet("solflare");
      break;
    case "disconnect":
      await disconnectSigner();
      break;
    case "top-up":
      await topUpBurner();
      break;
    case "refresh":
      await loadMarkets();
      if (selectedPda) await refreshSelected();
      break;
    case "select-market":
      if (pda) {
        selectedPda = pda;
        position = null;
        render();
        await refreshSelected();
      }
      break;
    case "back":
      selectedPda = null;
      selected = null;
      position = null;
      render();
      break;
    case "mode-buy":
      tradeMode = "buy";
      render();
      break;
    case "mode-sell":
      tradeMode = "sell";
      render();
      break;
    case "buy-yes":
      await doSwap("usdcToYes");
      break;
    case "buy-no":
      await doSwap("usdcToNo");
      break;
    case "sell-yes":
      await doSwap("yesToUsdc");
      break;
    case "sell-no":
      await doSwap("noToUsdc");
      break;
    case "claim":
      await doClaim();
      break;
    case "resolve-yes":
      await doResolve("yes");
      break;
    case "resolve-no":
      await doResolve("no");
      break;
    case "dismiss-status":
      status = null;
      render();
      break;
    case "export-burner": {
      const secret = exportBurner();
      if (secret) {
        await navigator.clipboard.writeText(secret).catch(() => undefined);
        setStatus("info", "Burner secret key copied to clipboard. Devnet only — never use it with real funds.");
      }
      break;
    }
    case "import-burner": {
      const secret = window.prompt("Paste a burner secret key (base58, devnet only):");
      if (secret) {
        try {
          importBurner(secret);
          setStatus("info", "Burner imported. Tap “Start trading instantly” to use it.");
        } catch {
          setStatus("error", "That secret key is not valid base58 for a Solana keypair.");
        }
      }
      break;
    }
    case "reset-burner":
      resetBurner();
      if (signer?.kind === "burner") {
        signer = null;
        balances = null;
        position = null;
      }
      setStatus("info", "Burner wallet forgotten. A fresh one will be created next time.");
      break;
    default:
      break;
  }
});

app.addEventListener("input", (ev) => {
  const el = ev.target as HTMLElement;
  if (el.id === "trade-amount") {
    tradeAmount = (el as HTMLInputElement).value;
    // Re-render only the quote line to avoid losing input focus: simplest is
    // a full re-render, then restore focus + caret.
    const input = document.getElementById("trade-amount") as HTMLInputElement | null;
    const caret = input?.selectionStart ?? null;
    render();
    const next = document.getElementById("trade-amount") as HTMLInputElement | null;
    if (next) {
      next.focus();
      if (caret !== null) next.setSelectionRange(caret, caret);
    }
  }
});

app.addEventListener("submit", async (ev) => {
  const form = ev.target as HTMLFormElement;
  if (form.id === "create-form") {
    ev.preventDefault();
    await doCreateMarket(form);
  }
});

// Auto-refresh the market list every 60s; the selected market every 30s.
setInterval(() => {
  if (!document.hidden) void loadMarkets();
}, 60_000);
setInterval(() => {
  if (!document.hidden && selectedPda) void refreshSelected();
}, 30_000);

// Init
render();
void loadMarkets();
