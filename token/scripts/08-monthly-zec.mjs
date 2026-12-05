// 08. Monthly ZEC opt-in batch. People who chose ZEC have MO queued in the ledger each week;
//     once a month it is converted at ONE rate fixed for the whole batch and sent as shielded ZEC.
//
//     npm run zec-batch -- <zatPerMo> <accounts.json>            dry run
//     npm run zec-batch -- <zatPerMo> <accounts.json> --send     sends via the Zcash wallet (testnet)
//
//     zatPerMo: the batch rate, from the day's TWAP of the MO→ZEC sale (mainnet: the sale is split
//     into randomly timed pieces over a day, so it is not a predictable monthly sell).
//     accounts.json: { "<id>": { "zecAddress": "utest1..." } }
//     Sending needs ZCASH_RPC_URL, ZCASH_RPC_USER, ZCASH_RPC_PASSWORD, ZCASH_FROM (a shielded address).

import fs from "node:fs";
import { MO, readLedger, writeLedger, writeOut } from "../lib/config.mjs";
import { fromUnits } from "../lib/fees.mjs";
import { zecBatch } from "../lib/rewards.mjs";
import { assertTestChain, rpcClient, sendBatch } from "../lib/zcash-rpc.mjs";

const [rate, file] = process.argv.slice(2);
if (!rate || !file) {
  console.error("usage: npm run zec-batch -- <zatPerMo> <accounts.json> [--send]");
  process.exit(1);
}
const send = process.argv.includes("--send");
const ledger = readLedger();
const accounts = new Map(Object.entries(JSON.parse(fs.readFileSync(file, "utf8"))));
const pay = zecBatch(ledger.accounts, accounts, BigInt(rate));

const record = {
  kind: "zec-opt-in-batch",
  at: new Date().toISOString(),
  rateZatPerMo: rate,
  dryRun: !send,
  totalMo: fromUnits(pay.reduce((s, p) => s + p.mo, 0n), MO.decimals),
  totalZec: fromUnits(pay.reduce((s, p) => s + p.zat, 0n), 8),
  lines: pay.map((p) => ({ accountId: p.accountId, mo: fromUnits(p.mo, MO.decimals), zec: fromUnits(p.zat, 8), kind: p.kind })),
  sent: null,
};

if (send && pay.length) {
  const call = rpcClient({ url: process.env.ZCASH_RPC_URL, user: process.env.ZCASH_RPC_USER, password: process.env.ZCASH_RPC_PASSWORD });
  record.chain = await assertTestChain(call);
  record.sent = await sendBatch(call, { from: process.env.ZCASH_FROM, pay });
  for (const p of pay) ledger.accounts[p.accountId].zecQueued = "0";
  writeLedger(ledger);
}
const out = writeOut(`zec-batch-${record.at.slice(0, 10)}.json`, record);
console.log(`${pay.length} opt-ins, ${record.totalMo} MO → ${record.totalZec} ZEC at ${rate} zat/MO. ${send ? "Sent." : "Dry run."}\n${out}`);
