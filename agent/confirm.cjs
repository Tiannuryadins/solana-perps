// confirm.cjs — HTTP-poll confirmation for Solana signatures.
//
// The VM's WebSocket to api.devnet.solana.com is DEAD (wss fails with
// EPROTO "wrong version number"), so @solana/web3.js confirmTransaction
// (which subscribes over WS) times out after 30s even when the transaction
// actually landed and finalized. Poll getSignatureStatuses over plain HTTPS
// instead — never call confirmTransaction / onSignature from this VM.

/**
 * Wait until `sig` is confirmed or finalized, or `timeoutMs` elapses.
 * @param {Connection} connection
 * @param {string} sig base58 signature
 * @param {number} timeoutMs default 60_000
 * @param {number} intervalMs default 2_000
 * @returns {{status: string, slot: number|null, err: object|null, confirmations: number|null}}
 * @throws on timeout
 */
async function waitForConfirmation(connection, sig, timeoutMs = 60000, intervalMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    const res = await connection.getSignatureStatuses([sig]);
    const st = res?.value?.[0] || null;
    if (st) {
      last = st;
      if (st.err) return { status: "failed", slot: st.slot ?? null, err: st.err, confirmations: st.confirmations ?? null };
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
        return { status: st.confirmationStatus, slot: st.slot ?? null, err: null, confirmations: st.confirmations ?? null };
      }
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `confirmation timeout after ${timeoutMs}ms for ${sig} (last: ${JSON.stringify(last)})`,
      );
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/**
 * Patch a web3.js Connection so its confirmTransaction() polls
 * getSignatureStatuses over HTTPS instead of subscribing over WebSocket.
 *
 * Why: on this VM the devnet WebSocket is dead (wss EPROTO), and the
 * pm-AMM SDK's send methods confirm internally via
 * connection.confirmTransaction — which times out after 30s ("Transaction
 * was not confirmed in 30.00 seconds") even when the tx actually landed
 * and finalized. Verified 1 Dec 2026: a createMarket tx finalized on-chain
 * while the SDK threw that timeout. After patching, every SDK send returns
 * only once the tx is confirmed/finalized (or errors honestly).
 *
 * Handles both call shapes: confirmTransaction(signature, commitment) and
 * confirmTransaction({signature, blockhash, lastValidBlockHeight}, commitment).
 * Return shape matches web3.js: { context: { slot }, value: { err } }.
 */
function patchConnection(connection) {
  connection.confirmTransaction = async (sigOrStrategy, _commitment) => {
    const signature = typeof sigOrStrategy === "string" ? sigOrStrategy : sigOrStrategy.signature;
    const r = await waitForConfirmation(connection, signature);
    if (r.err) return { context: { slot: r.slot ?? 0 }, value: { err: r.err } };
    return { context: { slot: r.slot ?? 0 }, value: { err: null } };
  };
  return connection;
}

module.exports = { waitForConfirmation, patchConnection };
