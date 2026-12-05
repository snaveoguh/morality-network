// 07. Check a /markets subscription payment by its Solana transaction signature.
//
//     npm run subscription -- <signature> [priceMo=100] [memo]
//
//     The site will run the same check (lib/subscription.mjs) before switching a subscription on,
//     and keep each signature it has accepted so one payment cannot be used twice.

import { PublicKey } from "@solana/web3.js";
import { MO, connect, keypair, readState } from "../lib/config.mjs";
import { toUnits } from "../lib/fees.mjs";
import { checkSubscriptionPayment } from "../lib/subscription.mjs";

const [sig, priceArg = "100", memo = null] = process.argv.slice(2); // price [PLACEHOLDER]
if (!sig) {
  console.error("usage: npm run subscription -- <signature> [priceMo] [memo]");
  process.exit(1);
}
const state = readState();
if (!state.moMint) throw new Error("Run `npm run mint` first.");

const tx = await connect().getParsedTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
const result = checkSubscriptionPayment(tx, {
  mint: new PublicKey(state.moMint).toBase58(),
  treasury: keypair("treasury").publicKey.toBase58(),
  price: toUnits(priceArg, MO.decimals),
  feeBps: MO.feeBps,
  maxFee: MO.maxFee,
  memo,
});
console.log(result.ok ? "Paid." : `Not paid: ${result.reason}`, { received: result.received.toString() });
process.exit(result.ok ? 0 : 2);
