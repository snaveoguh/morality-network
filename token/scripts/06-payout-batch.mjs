// 06. Weekly ZEC rewards ("the faucet"): points ledger → payout batch → shielded ZEC.
//
//     npm run payouts -- <week.json> <poolZec>             dry run: writes the batch, sends nothing
//     npm run payouts -- <week.json> <poolZec> --send      sends via the Zcash wallet RPC (testnet)
//
//     week.json: {
//       "week": "2026-W49",
//       "events":   [{ "accountId": "a1", "action": "verdict_review_confirmed", "checked": true }],
//       "accounts": { "a1": { "zecAddress": "utest1..." } }
//     }
//     poolZec: the rewards share from `npm run harvest`, in ZEC (e.g. 0.5).
//
//     --send needs a zcashd-compatible wallet (zallet or zcashd) on testnet that holds the pool
//     in a shielded address: ZCASH_RPC_URL, ZCASH_RPC_USER, ZCASH_RPC_PASSWORD, ZCASH_FROM.

import fs from "node:fs";
import { writeOut } from "../lib/config.mjs";
import { fromUnits, toUnits } from "../lib/fees.mjs";
import { buildPayoutBatch } from "../lib/rewards.mjs";
import { assertTestChain, rpcClient, sendBatch } from "../lib/zcash-rpc.mjs";

const [file, poolArg] = process.argv.slice(2);
if (!file || !poolArg) {
  console.error("usage: npm run payouts -- <week.json> <poolZec> [--send]");
  process.exit(1);
}
const send = process.argv.includes("--send");
const week = JSON.parse(fs.readFileSync(file, "utf8"));
const poolZat = toUnits(poolArg, 8);

const batch = buildPayoutBatch({
  events: week.events,
  accounts: new Map(Object.entries(week.accounts ?? {})),
  poolZat,
  network: "testnet",
});

const record = {
  kind: "zec-rewards-batch",
  week: week.week,
  at: new Date().toISOString(),
  poolZec: fromUnits(poolZat, 8),
  paidZec: fromUnits(batch.paidZat, 8),
  leftoverZec: fromUnits(batch.leftoverZat, 8),
  // Published record shows accounts, points and amounts. Shielded addresses are not published.
  pay: batch.pay.map((p) => ({ accountId: p.accountId, points: p.points, zec: fromUnits(p.zat, 8), kind: p.kind })),
  held: batch.held,
  sent: null,
};

if (send && batch.pay.length) {
  const call = rpcClient({
    url: process.env.ZCASH_RPC_URL,
    user: process.env.ZCASH_RPC_USER,
    password: process.env.ZCASH_RPC_PASSWORD,
  });
  record.chain = await assertTestChain(call);
  record.sent = await sendBatch(call, { from: process.env.ZCASH_FROM, pay: batch.pay });
}

const out = writeOut(`rewards-${week.week ?? "week"}.json`, record);
console.log(
  `${batch.pay.length} paid (${record.paidZec} ZEC), ${batch.held.length} held, ${record.leftoverZec} ZEC rolls over.` +
    `\n${send ? "Sent." : "Dry run: nothing sent. Add --send to pay."}\n${out}`,
);
