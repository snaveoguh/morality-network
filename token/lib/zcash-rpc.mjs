// Sends ZEC rewards through a Zcash wallet's JSON-RPC (zcashd-compatible: zallet or zcashd).
//
// The wallet runs on a machine Hugo controls; this code never holds a Zcash key. It asks the
// wallet to send from one of its own shielded addresses with `z_sendmany`, then polls the
// operation. Testnet and regtest only until legal sign-off: it checks the chain first.
//
// Env: ZCASH_RPC_URL (e.g. http://127.0.0.1:18232), ZCASH_RPC_USER, ZCASH_RPC_PASSWORD,
//      ZCASH_FROM (the wallet's shielded source address).

import { fromUnits } from "./fees.mjs";

const ALLOWED_CHAINS = new Set(["test", "regtest"]);
const MAX_RECIPIENTS = 50; // keep each transaction small; z_sendmany batches are split

export function rpcClient({ url, user, password, fetchImpl = fetch }) {
  if (!url) throw new Error("ZCASH_RPC_URL is not set");
  let id = 0;
  return async function call(method, params = []) {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(user ? { authorization: `Basic ${Buffer.from(`${user}:${password ?? ""}`).toString("base64")}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "1.0", id: ++id, method, params }),
    });
    const body = await res.json().catch(() => null);
    if (!body) throw new Error(`${method}: HTTP ${res.status}`);
    if (body.error) throw new Error(`${method}: ${body.error.message ?? JSON.stringify(body.error)}`);
    return body.result;
  };
}

/** Refuse mainnet. Returns the chain name. */
export async function assertTestChain(call) {
  const info = await call("getblockchaininfo");
  if (!ALLOWED_CHAINS.has(info.chain)) {
    throw new Error(`Refusing to send on chain "${info.chain}": testnet/regtest only until legal sign-off.`);
  }
  return info.chain;
}

/** z_sendmany amounts are decimal ZEC numbers; build them from zatoshi exactly. */
export function toSendManyAmounts(pay) {
  return pay.map((p) => ({ address: p.address, amount: Number(fromUnits(p.zat, 8)) }));
}

export function chunk(list, size = MAX_RECIPIENTS) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Send a payout batch. Each chunk is one z_sendmany operation.
 * privacyPolicy "AllowRevealedRecipients" lets transparent addresses be paid; shielded
 * recipients stay shielded either way. The source is always the wallet's shielded address.
 */
export async function sendBatch(call, { from, pay, pollMs = 2_000, timeoutMs = 300_000 }) {
  if (!from) throw new Error("ZCASH_FROM (the wallet's shielded source address) is not set");
  const results = [];
  for (const part of chunk(pay)) {
    const opid = await call("z_sendmany", [from, toSendManyAmounts(part), 1, null, "AllowRevealedRecipients"]);
    const started = Date.now();
    for (;;) {
      const [status] = await call("z_getoperationstatus", [[opid]]);
      if (status?.status === "success") {
        results.push({ opid, txid: status.result?.txid, recipients: part.map((p) => p.accountId) });
        break;
      }
      if (status?.status === "failed") throw new Error(`z_sendmany ${opid} failed: ${status.error?.message}`);
      if (Date.now() - started > timeoutMs) throw new Error(`z_sendmany ${opid} still ${status?.status} after ${timeoutMs}ms`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
  }
  return results;
}
