// 05. Legacy credits → claim tree for one epoch. Offline: no chain access.
//
//     npm run claims -- <balances.json> [epoch=1]
//
//     balances.json: [{ "wallet": "<solana address>", "credits": "1234.5" }, ...]
//     Built from the reconciled morality.network snapshot (pooter.accounts) once people link a
//     Solana wallet. `credits` are whole-MO decimals; 1 credit = 1 MO [PLACEHOLDER ratio].
//
//     Writes out/claims-epoch-<n>.json: root, total and one proof per wallet. The root goes to
//     the distributor program; the file is published so anyone can check their own line.

import fs from "node:fs";
import { MO, writeOut } from "../lib/config.mjs";
import { fromUnits, toUnits } from "../lib/fees.mjs";
import { buildClaimTree, verifyClaim } from "../lib/merkle.mjs";

const [file, epochArg] = process.argv.slice(2);
if (!file) {
  console.error("usage: npm run claims -- <balances.json> [epoch]");
  process.exit(1);
}
const epoch = Number(epochArg ?? 1);
const rows = JSON.parse(fs.readFileSync(file, "utf8"));
const tree = buildClaimTree(
  rows.map((r) => ({ wallet: r.wallet, amount: toUnits(r.credits, MO.decimals) })),
  epoch,
);

for (const c of tree.claims) if (!verifyClaim(tree.root, { epoch, ...c })) throw new Error(`proof failed for ${c.wallet}`);

const out = writeOut(`claims-epoch-${epoch}.json`, {
  epoch,
  root: tree.root,
  total: fromUnits(tree.total, MO.decimals),
  wallets: tree.claims.length,
  claims: tree.claims.map((c) => ({ ...c, amountMo: fromUnits(c.amount, MO.decimals) })),
});
console.log(`Epoch ${epoch}: ${tree.claims.length} wallets, ${fromUnits(tree.total, MO.decimals)} MO\nroot ${tree.root}\n${out}`);
