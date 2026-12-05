// 06. Weekly rewards run: checked tasks → MO payouts from the rewards pool, plus the weekly
//     reconciliation record. ZEC opt-ins are queued here and paid monthly by scripts/08.
//
//     npm run payouts -- <week.json>            dry run: writes the batch and reconciliation, sends nothing
//     npm run payouts -- <week.json> --send     pays MO on devnet and saves the ledger
//
//     week.json: {
//       "week": "2026-W49",
//       "events":   [{ "accountId": "a1", "action": "verdict_review_confirmed", "checked": true }],
//       "accounts": { "a1": { "subscribed": true, "paidWeeks": 10, "payoutAsset": "MO",
//                             "solanaAddress": "...", "zecAddress": "utest1..." } }
//     }
//     The pool, carried amounts and bonds come from out/rewards-ledger.json (scripts/04 adds to the pool).
//
//     MO payouts are transfers, so the 2% fee applies: each one is grossed up so the worker
//     receives the full amount. The gross-up comes out of the rewards pool and is recorded.

import fs from "node:fs";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotent, transferCheckedWithFee } from "@solana/spl-token";
import { MO, connect, ensureSol, keypair, readLedger, readState, writeLedger, writeOut } from "../lib/config.mjs";
import { fromUnits, grossForNet, transferFee } from "../lib/fees.mjs";
import { RULES, runWeek, weeklyIssuanceCap } from "../lib/rewards.mjs";

const file = process.argv[2];
if (!file) {
  console.error("usage: npm run payouts -- <week.json> [--send]");
  process.exit(1);
}
const send = process.argv.includes("--send");
const week = JSON.parse(fs.readFileSync(file, "utf8"));
const ledger = readLedger();
const weekNo = ledger.weekNo + 1;
const accounts = new Map(Object.entries(week.accounts ?? {}));

const result = runWeek({
  events: week.events,
  accounts,
  ledger: ledger.accounts,
  // Leave room for the transfer fee on MO payouts so the pool can't be overdrawn.
  pool: (BigInt(ledger.pool) * BigInt(10_000 - MO.feeBps)) / 10_000n,
  weekNo,
  paused: ledger.paused,
});

// Gross-up cost of paying MO through a fee-bearing transfer.
const moLines = result.lines.filter((l) => l.asset === "MO" && l.paid > 0n);
const feeCost = moLines.reduce((s, l) => s + transferFee(grossForNet(l.paid, MO.feeBps, MO.maxFee), MO.feeBps, MO.maxFee), 0n);

const txids = [];
if (send && moLines.length) {
  const conn = connect();
  const treasury = keypair("treasury"); // devnet: the treasury is the rewards vault
  await ensureSol(conn, treasury.publicKey);
  const mint = new PublicKey(readState().moMint);
  const from = await createAssociatedTokenAccountIdempotent(conn, treasury, mint, treasury.publicKey, {}, TOKEN_2022_PROGRAM_ID);
  for (const l of moLines) {
    const to = await createAssociatedTokenAccountIdempotent(conn, treasury, mint, new PublicKey(l.address), {}, TOKEN_2022_PROGRAM_ID);
    const gross = grossForNet(l.paid, MO.feeBps, MO.maxFee);
    const fee = transferFee(gross, MO.feeBps, MO.maxFee);
    const sig = await transferCheckedWithFee(conn, treasury, from, mint, to, treasury, gross, MO.decimals, fee, [], {}, TOKEN_2022_PROGRAM_ID);
    txids.push({ accountId: l.accountId, tx: sig });
  }
}

const mo = (v) => fromUnits(v, MO.decimals);
const t = result.totals;
const reconciliation = {
  kind: "mo-rewards-week",
  week: week.week,
  weekNo,
  at: new Date().toISOString(),
  dryRun: !send,
  rules: { moPerPoint: mo(RULES.moPerPoint), weeklyPointsTotal: RULES.weeklyPointsTotal, feeBps: MO.feeBps },
  intakePausedThisWeek: ledger.paused,
  pool: { before: mo(BigInt(ledger.pool)), after: mo(BigInt(ledger.pool) - (t.poolBefore - t.poolAfter) - feeCost) },
  earned: mo(t.earned),
  budget: mo(t.budget),
  paidMo: mo(t.paidMo),
  // Payout transfers: the gross-up is withheld as fee; the rewards share of it comes back at the
  // next harvest. Net cost to rewards ≈ 1.02% of MO paid at a 2% fee.
  transferFeeGrossUp: mo(feeCost),
  transferFeeRecycledToRewards: mo((feeCost * BigInt(MO.split.rewards)) / 10_000n),
  transferFeeNetCost: mo(feeCost - (feeCost * BigInt(MO.split.rewards)) / 10_000n),
  queuedForZec: mo(t.queuedZec),
  bonded: mo(t.bonded),
  carriedForward: mo(t.carried),
  bondsReleased: result.released.map((r) => ({ accountId: r.accountId, mo: mo(r.amount) })),
  // Published: account, points and amounts. Payout addresses are kept in the private copy only.
  lines: result.lines.map((l) => ({ accountId: l.accountId, asset: l.asset, points: l.points, paid: mo(l.paid), toBond: mo(l.toBond), carried: mo(l.carried) })),
  held: result.held,
  txids,
  pauseNextWeek: result.pauseNext,
};
// Hot-key limit alert: mainnet pays from a Squads spending limit sized to the weekly cap.
const used = t.paidMo + feeCost;
reconciliation.limitUsedBps = Number((used * 10_000n) / weeklyIssuanceCap());
if (reconciliation.limitUsedBps >= 9_000) console.warn(`ALERT: this run uses ${reconciliation.limitUsedBps / 100}% of the weekly limit.`);

const out = writeOut(`rewards-${week.week ?? `week-${weekNo}`}.json`, reconciliation);

if (send) {
  const poolAfter = BigInt(ledger.pool) - (t.poolBefore - t.poolAfter) - feeCost;
  writeLedger({ weekNo, paused: result.pauseNext, pool: poolAfter.toString(), accounts: result.ledger });
}
console.log(
  `Week ${weekNo}: ${moLines.length} paid in MO (${reconciliation.paidMo}), ${reconciliation.queuedForZec} MO queued for ZEC, ` +
    `${result.held.length} held, ${reconciliation.carriedForward} MO carried.` +
    (result.pauseNext ? "\nPool is below the runway floor: new points pause next week. Announce it on the site." : "") +
    `\n${send ? "Sent; ledger saved." : "Dry run: nothing sent, ledger unchanged. Add --send to pay."}\n${out}`,
);
