// Rewards for taking part on pooter.world. Pure functions: the week's checked actions and the
// running ledger come in; a payout batch, the new ledger and a reconciliation record go out.
// Sending happens elsewhere (scripts/06 for MO on Solana, scripts/08 for the monthly ZEC opt-in).
//
// The published rules are docs/MO_REWARDS_FORMULA.md and docs/MO_ABUSE_POLICY.md. Every number
// below is the one those documents print. Change them here and there together.
//
// What this module never sees: how much MO anyone holds. Pay is points × a fixed rate.

const MO_UNIT = 10n ** 9n;

/** Points per checked task. [PLACEHOLDER] until the site's reviewers agree them. */
export const POINTS = {
  verdict_review_confirmed: 10, // Claim Ledger verdict review that an unlinked second reviewer confirmed
  correction_flag_matched: 25, // flagged ministerial correction matched to the record
  source_rating: 1, // source rating
};

export const RULES = {
  moPerPoint: 1n * MO_UNIT, // fixed rate: 1 MO per point; changeable on 30 days' notice
  weeklyPointCap: { new: 50, established: 200 }, // per person
  newAccountWeeks: 8, // consecutive paid weeks from the first; a lapse over 7 days restarts the count
  sourceRatingWeeklyCap: 30, // source ratings count at most this many points a week
  weeklyPointsTotal: 20_000, // all workers together, per week, in POINTS (transfer fees budgeted separately)
  runwayFloorWeeks: 4, // pool below 4 weeks of the issuance cap → new points paused
  minPayout: 1n * MO_UNIT, // smaller amounts carry forward
  // 25% of ALL pay until 100 MO is held: at the entry cap (50 MO/week) that fills in 8 weeks,
  // i.e. before the profitable phase starts. 20% would take 10.
  bond: { bps: 2_500, target: 100n * MO_UNIT, releaseWeeks: 12 },
  subscriptionPerMonth: 250n * MO_UNIT, // the stake: must exceed a new account's max month (≈217 MO)
};

/** MO the weekly points total costs at the current rate. */
export const weeklyIssuanceCap = (rules = RULES) => BigInt(rules.weeklyPointsTotal) * rules.moPerPoint;

/**
 * The two-stage stake invariant (asserted in CI: test/token.test.mjs). Months are 52/12 weeks.
 *  entry:  subscription > max a new account can earn in a month, by at least `minEntryMarginBps`
 *  steady: max an established account can earn in a month > subscription
 * Changing the rate, the subscription or either cap must keep both true, or the build fails.
 */
export function stakeInvariant(rules = RULES) {
  const month = (cap) => (BigInt(cap) * rules.moPerPoint * 52n) / 12n;
  const entryMax = month(rules.weeklyPointCap.new);
  const steadyMax = month(rules.weeklyPointCap.established);
  const entryMarginBps = Number(((rules.subscriptionPerMonth - entryMax) * 10_000n) / entryMax);
  return { entryMax, steadyMax, entryMarginBps, steadyMultiple: Number((steadyMax * 100n) / rules.subscriptionPerMonth) / 100 };
}
export const MIN_ENTRY_MARGIN_BPS = 1_000; // 10%

const ZEC_ADDRESS = {
  mainnet: /^(u1[02-9ac-hj-np-z]{100,}|zs1[02-9ac-hj-np-z]{75}|t1[1-9A-HJ-NP-Za-km-z]{33}|t3[1-9A-HJ-NP-Za-km-z]{33})$/,
  testnet: /^(utest1[02-9ac-hj-np-z]{100,}|ztestsapling1[02-9ac-hj-np-z]{75}|tm[1-9A-HJ-NP-Za-km-z]{33}|t2[1-9A-HJ-NP-Za-km-z]{33})$/,
};
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Format check only; the wallet does the real check when it sends. */
export function zecAddressKind(address, network = "testnet") {
  const a = String(address ?? "").trim();
  if (!ZEC_ADDRESS[network]?.test(a)) return null;
  if (a.startsWith("u")) return "unified";
  if (a.startsWith("z")) return "sapling";
  return "transparent";
}

/** Points per person for one week, after the per-task and weekly caps. */
export function scoreWeek(events, accounts = new Map(), rules = RULES) {
  const people = new Map();
  for (const e of events) {
    const pts = POINTS[e.action];
    if (!pts || e.checked !== true) continue; // only published tasks that passed their check
    const p = people.get(e.accountId) ?? { accountId: e.accountId, points: 0, ratingPoints: 0 };
    let add = pts;
    if (e.action === "source_rating") {
      add = Math.max(0, Math.min(pts, rules.sourceRatingWeeklyCap - p.ratingPoints));
      p.ratingPoints += add;
    }
    p.points += add;
    people.set(e.accountId, p);
  }
  for (const p of people.values()) {
    const tenure = accounts.get(p.accountId)?.paidWeeks ?? 0;
    const cap = tenure >= rules.newAccountWeeks ? rules.weeklyPointCap.established : rules.weeklyPointCap.new;
    if (p.points > cap) p.points = cap;
  }
  return people;
}

/**
 * Run one week.
 * @param events   [{ accountId, action, checked }]
 * @param accounts Map id → { subscribed, paidWeeks, payoutAsset: "MO"|"ZEC", solanaAddress, zecAddress }
 * @param ledger   { [id]: { carried, bond, bondSinceWeek, zecQueued } } in MO base units (strings or bigints)
 * @param pool     MO in the rewards pool before this week's payouts (bigint, base units)
 * @param weekNo   week counter, for bond release
 * @param paused   true if intake was paused last week (no new points earned this week)
 */
export function runWeek({ events, accounts, ledger = {}, pool, weekNo, paused = false, network = "testnet", rules = RULES }) {
  const L = Object.fromEntries(
    Object.entries(ledger).map(([id, v]) => [
      id,
      { carried: BigInt(v.carried ?? 0), bond: BigInt(v.bond ?? 0), bondSinceWeek: v.bondSinceWeek ?? weekNo, zecQueued: BigInt(v.zecQueued ?? 0) },
    ]),
  );
  const entry = (id) => (L[id] ??= { carried: 0n, bond: 0n, bondSinceWeek: weekNo, zecQueued: 0n });
  const held = [];
  const earnedById = new Map();

  // 1. Earn: subscribers only, and nothing while intake is paused.
  const scored = paused ? new Map() : scoreWeek(events, accounts, rules);
  for (const p of scored.values()) {
    const acc = accounts.get(p.accountId);
    if (!acc?.subscribed) {
      held.push({ accountId: p.accountId, reason: "no active subscription; points not earned" });
      continue;
    }
    earnedById.set(p.accountId, { points: p.points, earned: BigInt(p.points) * rules.moPerPoint });
    entry(p.accountId).carried += BigInt(p.points) * rules.moPerPoint;
  }

  // 2. Payable: valid payout details, and no shared payout address (a cheap flag, not the sybil defence).
  const addrOf = (id) => {
    const a = accounts.get(id);
    return a?.payoutAsset === "ZEC" ? a.zecAddress?.trim() : a?.solanaAddress?.trim();
  };
  const owners = new Map();
  for (const id of Object.keys(L)) {
    const a = addrOf(id);
    if (a) owners.set(a, [...(owners.get(a) ?? []), id]);
  }
  const payable = [];
  for (const [id, e] of Object.entries(L)) {
    if (e.carried === 0n) continue;
    const acc = accounts.get(id);
    const asset = acc?.payoutAsset === "ZEC" ? "ZEC" : "MO";
    const address = addrOf(id);
    const valid = asset === "ZEC" ? zecAddressKind(address, network) : address && SOLANA_ADDRESS.test(address);
    if (!valid) held.push({ accountId: id, reason: `no valid ${asset} payout address; carried forward` });
    else if (owners.get(address).length > 1) held.push({ accountId: id, reason: "payout address shared with another account; held for review" });
    else if (e.carried < rules.minPayout) held.push({ accountId: id, reason: "below minimum payout; carried forward" });
    else payable.push({ id, asset, address });
  }

  // 3. Budget: never more than the weekly cap or the pool. If owed > budget, everyone gets the
  //    same fraction of what they are owed and the rest carries forward (nothing is forfeited).
  const cap = weeklyIssuanceCap(rules);
  const budget = pool < cap ? pool : cap;
  const owed = payable.reduce((s, p) => s + L[p.id].carried, 0n);
  const lines = [];
  for (const p of payable) {
    const e = L[p.id];
    const amount = owed <= budget ? e.carried : (e.carried * budget) / owed;
    if (amount === 0n) continue;
    // Bond: a share of this week's pay is held until the bond reaches its target.
    let toBond = (amount * BigInt(rules.bond.bps)) / 10_000n;
    if (e.bond + toBond > rules.bond.target) toBond = rules.bond.target - e.bond;
    if (toBond < 0n || toBond > amount) toBond = 0n;
    e.carried -= amount;
    e.bond += toBond;
    const net = amount - toBond;
    if (p.asset === "ZEC") e.zecQueued += net; // converted in the monthly ZEC batch
    lines.push({ accountId: p.id, asset: p.asset, address: p.address, points: earnedById.get(p.id)?.points ?? 0, paid: net, toBond, carried: e.carried });
  }

  // 4. Bond release after a clean run of weeks (failed audits reset bondSinceWeek; see applyAuditFailure).
  const released = [];
  for (const [id, e] of Object.entries(L)) {
    if (e.bond > 0n && weekNo - e.bondSinceWeek >= rules.bond.releaseWeeks) {
      released.push({ accountId: id, amount: e.bond });
      e.carried += e.bond; // paid with next week's run
      e.bond = 0n;
      e.bondSinceWeek = weekNo;
    }
  }

  const spent = lines.reduce((s, l) => s + l.paid + l.toBond, 0n);
  const poolAfter = pool - spent;
  const pauseNext = poolAfter < cap * BigInt(rules.runwayFloorWeeks);
  lines.sort((a, b) => (a.accountId < b.accountId ? -1 : 1));
  return {
    lines,
    held,
    released,
    ledger: L,
    totals: {
      earned: [...earnedById.values()].reduce((s, x) => s + x.earned, 0n),
      budget,
      paidMo: lines.filter((l) => l.asset === "MO").reduce((s, l) => s + l.paid, 0n),
      queuedZec: lines.filter((l) => l.asset === "ZEC").reduce((s, l) => s + l.paid, 0n),
      bonded: lines.reduce((s, l) => s + l.toBond, 0n),
      carried: Object.values(L).reduce((s, e) => s + e.carried, 0n),
      poolBefore: pool,
      poolAfter,
    },
    pauseNext,
  };
}

/**
 * A failed audit: the bad pay is recovered from the bond first, then from future pay (offset).
 * There is no other recovery: MO in someone's wallet cannot be taken back.
 */
export function applyAuditFailure(entry, amount, weekNo) {
  const e = { ...entry, carried: BigInt(entry.carried ?? 0), bond: BigInt(entry.bond ?? 0) };
  const fromBond = e.bond < amount ? e.bond : amount;
  e.bond -= fromBond;
  e.carried -= amount - fromBond; // may go negative: a debt offset against future pay
  e.bondSinceWeek = weekNo;
  return { entry: e, fromBond, offset: amount - fromBond };
}

/** Monthly ZEC opt-in batch: queued MO converted at one rate fixed for the batch. */
export function zecBatch(ledger, accounts, zatPerMo, network = "testnet") {
  const pay = [];
  for (const [id, e] of Object.entries(ledger)) {
    const q = BigInt(e.zecQueued ?? 0);
    if (q === 0n) continue;
    const address = accounts.get(id)?.zecAddress?.trim();
    const kind = zecAddressKind(address, network);
    if (!kind) continue;
    const zat = (q * BigInt(zatPerMo)) / MO_UNIT;
    if (zat > 0n) pay.push({ accountId: id, address, kind, mo: q, zat });
  }
  return pay;
}
