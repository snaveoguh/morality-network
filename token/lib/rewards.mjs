// ZEC rewards for taking part on pooter.world. Pure functions: the points ledger comes in,
// a payout batch goes out. Sending happens in zcash-rpc.mjs.
//
// Rules (docs/MO_TOKEN_SPEC.md, "ZEC rewards"):
// - points come only from checked actions in the published table below;
// - each person is capped per week;
// - the payout does NOT depend on how much MO someone holds (this module never sees balances);
// - one linked identity per person: the ledger is keyed by account id, and two accounts giving
//   the same payout address are held back for review rather than paid.

/** Published points table. [PLACEHOLDER] values until the site's reviewers agree them. */
export const POINTS = {
  verdict_review_confirmed: 10, // Claim Ledger verdict review that a second reviewer confirmed
  correction_flag_matched: 25, // flagged ministerial correction matched to the record
  source_rating: 1, // source rating (weighted on the site, capped below)
};

export const RULES = {
  weeklyPointCap: 200, // per person
  sourceRatingWeeklyCap: 30, // source ratings count at most this many points a week
  minPayoutZat: 10_000n, // 0.0001 ZEC; smaller amounts roll to next week
  maxShareBps: 1_000, // no one takes more than 10% of a week's pool
};

const ZEC_ADDRESS = {
  mainnet: /^(u1[02-9ac-hj-np-z]{100,}|zs1[02-9ac-hj-np-z]{75}|t1[1-9A-HJ-NP-Za-km-z]{33}|t3[1-9A-HJ-NP-Za-km-z]{33})$/,
  testnet: /^(utest1[02-9ac-hj-np-z]{100,}|ztestsapling1[02-9ac-hj-np-z]{75}|tm[1-9A-HJ-NP-Za-km-z]{33}|t2[1-9A-HJ-NP-Za-km-z]{33})$/,
};

/**
 * Format check only (prefix, charset, length). The wallet does the real check when it
 * builds the transaction; this just keeps obvious junk out of a batch.
 */
export function zecAddressKind(address, network = "testnet") {
  const a = String(address ?? "").trim();
  if (!ZEC_ADDRESS[network]?.test(a)) return null;
  if (a.startsWith("u")) return "unified";
  if (a.startsWith("z")) return "sapling";
  return "transparent";
}

/** Points per person for one week, after the per-action and weekly caps. */
export function scoreWeek(events) {
  const people = new Map();
  for (const e of events) {
    const pts = POINTS[e.action];
    if (!pts) continue; // unknown or unpublished actions earn nothing
    if (e.checked !== true) continue; // only actions that passed their check
    const p = people.get(e.accountId) ?? { accountId: e.accountId, points: 0, ratingPoints: 0 };
    if (e.action === "source_rating") {
      const room = RULES.sourceRatingWeeklyCap - p.ratingPoints;
      const add = Math.max(0, Math.min(pts, room));
      p.ratingPoints += add;
      p.points += add;
    } else {
      p.points += pts;
    }
    people.set(e.accountId, p);
  }
  for (const p of people.values()) p.points = Math.min(p.points, RULES.weeklyPointCap);
  return people;
}

/**
 * Turn a week of events into a payout batch.
 * @param events   [{ accountId, action, checked }]
 * @param accounts Map accountId → { zecAddress }
 * @param poolZat  ZEC available for this week's rewards, in zatoshi (bigint)
 * @returns { pay: [{accountId, address, kind, points, zat}], held: [{accountId, reason}], paidZat, leftoverZat }
 */
export function buildPayoutBatch({ events, accounts, poolZat, network = "testnet" }) {
  const scored = scoreWeek(events);
  const held = [];
  const eligible = [];
  const byAddress = new Map();

  for (const p of scored.values()) {
    if (p.points <= 0) continue;
    const address = accounts.get(p.accountId)?.zecAddress?.trim();
    const kind = zecAddressKind(address, network);
    if (!kind) {
      held.push({ accountId: p.accountId, reason: address ? "invalid ZEC address" : "no ZEC address" });
      continue;
    }
    const list = byAddress.get(address) ?? [];
    list.push(p.accountId);
    byAddress.set(address, list);
    eligible.push({ ...p, address, kind });
  }

  // Sybil check: an address shared by several accounts is held, all of them.
  const shared = new Set([...byAddress.entries()].filter(([, ids]) => ids.length > 1).map(([a]) => a));
  const ok = eligible.filter((p) => {
    if (!shared.has(p.address)) return true;
    held.push({ accountId: p.accountId, reason: "payout address shared with another account" });
    return false;
  });

  const totalPoints = ok.reduce((s, p) => s + p.points, 0);
  const capZat = (poolZat * BigInt(RULES.maxShareBps)) / 10_000n;
  const pay = [];
  for (const p of ok) {
    let zat = totalPoints ? (poolZat * BigInt(p.points)) / BigInt(totalPoints) : 0n;
    if (zat > capZat) zat = capZat;
    if (zat < RULES.minPayoutZat) {
      held.push({ accountId: p.accountId, reason: "below minimum payout; rolls over" });
      continue;
    }
    pay.push({ accountId: p.accountId, address: p.address, kind: p.kind, points: p.points, zat });
  }
  pay.sort((a, b) => (a.accountId < b.accountId ? -1 : 1));
  const paidZat = pay.reduce((s, p) => s + p.zat, 0n);
  return { pay, held, paidZat, leftoverZat: poolZat - paidZat };
}
