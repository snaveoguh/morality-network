// Checks that a Solana transaction paid the /markets subscription in MO.
// Pure: takes the parsed transaction (getParsedTransaction) so it can be tested offline.

import { netOfFee } from "./fees.mjs";

/**
 * @param tx       result of connection.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0 })
 * @param mint     MO mint (base58)
 * @param treasury treasury wallet (base58), the owner of the receiving token account
 * @param price    subscription price the payer must SEND, in base units (bigint)
 * @param memo     expected memo (e.g. "pooter-sub:<accountId>"), or null to skip
 * @returns { ok, received, reason? }
 */
export function checkSubscriptionPayment(tx, { mint, treasury, price, feeBps, maxFee, memo = null }) {
  if (!tx) return { ok: false, received: 0n, reason: "transaction not found" };
  if (tx.meta?.err) return { ok: false, received: 0n, reason: "transaction failed" };

  const balances = (list) =>
    (list ?? [])
      .filter((b) => b.mint === mint && b.owner === treasury)
      .reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  const received = balances(tx.meta?.postTokenBalances) - balances(tx.meta?.preTokenBalances);

  // The treasury receives the price minus the transfer fee, which is withheld in its account.
  const needed = netOfFee(price, feeBps, maxFee);
  if (received < needed) return { ok: false, received, reason: `treasury received ${received}, needs ${needed}` };

  if (memo !== null) {
    const memos = (tx.transaction?.message?.instructions ?? [])
      .filter((ix) => ix.program === "spl-memo")
      .map((ix) => (typeof ix.parsed === "string" ? ix.parsed : ""));
    if (!memos.includes(memo)) return { ok: false, received, reason: "memo missing or wrong" };
  }
  return { ok: true, received };
}
