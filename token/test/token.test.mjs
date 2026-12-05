import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { fromUnits, grossForNet, netOfFee, splitAmount, toUnits, transferFee } from "../lib/fees.mjs";
import { buildClaimTree, verifyClaim } from "../lib/merkle.mjs";
import { MIN_ENTRY_MARGIN_BPS, RULES, applyAuditFailure, runWeek, scoreWeek, stakeInvariant, weeklyIssuanceCap, zecAddressKind, zecBatch } from "../lib/rewards.mjs";
import { assertTestChain, chunk, sendBatch, toSendManyAmounts } from "../lib/zcash-rpc.mjs";
import { checkSubscriptionPayment } from "../lib/subscription.mjs";
import { cluster } from "../lib/config.mjs";

const MAX = 1_000_000n * 10n ** 9n;

test("transfer fee rounds up and is capped, like Token-2022", () => {
  assert.equal(transferFee(100n, 300, MAX), 3n);
  assert.equal(transferFee(100n, 200, MAX), 2n);
  assert.equal(transferFee(1n, 300, MAX), 1n); // ceil
  assert.equal(transferFee(0n, 300, MAX), 0n);
  assert.equal(transferFee(10n ** 30n, 300, MAX), MAX);
  assert.equal(netOfFee(1000n, 300, MAX), 970n);
});

test("grossForNet sends just enough for the treasury to receive the price", () => {
  for (const net of [1n, 97n, 100n, 123_456_789n, 10n ** 18n]) {
    const g = grossForNet(net, 300, MAX);
    assert.ok(netOfFee(g, 300, MAX) >= net);
    assert.ok(netOfFee(g - 1n, 300, MAX) < net);
  }
});

test("split adds up exactly; remainder goes to treasury", () => {
  const parts = splitAmount(1_000_001n, { rewards: 5_000, treasury: 4_000, liquidity: 1_000 });
  assert.deepEqual(parts, { rewards: 500_000n, treasury: 400_001n, liquidity: 100_000n });
  assert.throws(() => splitAmount(1n, { rewards: 5_000, treasury: 4_000 }));
});

test("decimal conversion is exact", () => {
  assert.equal(toUnits("1.5", 8), 150_000_000n);
  assert.equal(fromUnits(150_000_000n, 8), "1.5");
  assert.equal(fromUnits(0n, 8), "0");
  assert.throws(() => toUnits("0.123456789", 8));
  assert.throws(() => toUnits("-1", 8));
});

test("claim tree: every proof verifies, tampering fails, epochs don't cross", () => {
  const wallets = Array.from({ length: 13 }, () => Keypair.generate().publicKey.toBase58());
  const entries = wallets.map((w, i) => ({ wallet: w, amount: BigInt(i + 1) * 10n ** 9n }));
  entries.push({ wallet: wallets[0], amount: 5n }); // duplicate wallet merges
  entries.push({ wallet: Keypair.generate().publicKey.toBase58(), amount: 0n }); // dropped
  const tree = buildClaimTree(entries, 1);
  assert.equal(tree.claims.length, 13);
  assert.equal(tree.claims.find((c) => c.wallet === wallets[0]).amount, 10n ** 9n + 5n);
  for (const c of tree.claims) assert.ok(verifyClaim(tree.root, { epoch: 1, ...c }));
  const c = tree.claims[4];
  assert.ok(!verifyClaim(tree.root, { epoch: 1, ...c, amount: c.amount + 1n }));
  assert.ok(!verifyClaim(tree.root, { epoch: 2, ...c }));
  assert.throws(() => buildClaimTree([{ wallet: "not-a-wallet", amount: 1n }], 1));
});

const U = (n) => "utest1" + "q".repeat(100 + n); // format-valid testnet unified address

test("ZEC address format check", () => {
  assert.equal(zecAddressKind(U(0)), "unified");
  assert.equal(zecAddressKind("ztestsapling1" + "q".repeat(75)), "sapling");
  assert.equal(zecAddressKind("tm" + "1".repeat(33)), "transparent");
  assert.equal(zecAddressKind(U(0), "mainnet"), null); // testnet address on mainnet
  assert.equal(zecAddressKind("0xabc"), null);
});

const MOU = 10n ** 9n;
const sol = () => Keypair.generate().publicKey.toBase58();
const acct = (o = {}) => ({ subscribed: true, paidWeeks: 20, payoutAsset: "MO", solanaAddress: sol(), ...o });
const reviews = (id, n) => Array.from({ length: n }, () => ({ accountId: id, action: "verdict_review_confirmed", checked: true }));

test("stake invariant (CI gate): entry loses ≥10%, steady state pays", () => {
  const inv = stakeInvariant();
  assert.ok(inv.entryMarginBps >= MIN_ENTRY_MARGIN_BPS, `entry margin ${inv.entryMarginBps} bps < ${MIN_ENTRY_MARGIN_BPS}`);
  assert.ok(inv.steadyMax > RULES.subscriptionPerMonth, "an established worker must out-earn the subscription");
  assert.equal(inv.entryMarginBps, 1_538); // 250 vs 216.67 MO
  // and it catches a bad change
  const bad = stakeInvariant({ ...RULES, subscriptionPerMonth: 230n * MOU });
  assert.ok(bad.entryMarginBps < MIN_ENTRY_MARGIN_BPS);
});

test("scoring: published checked tasks only; rating cap; tenure caps", () => {
  const accounts = new Map([["old", { paidWeeks: 20 }], ["new", { paidWeeks: 1 }]]);
  const ev = [
    { accountId: "a", action: "verdict_review_confirmed", checked: false },
    { accountId: "a", action: "made_up", checked: true },
    ...Array.from({ length: 50 }, () => ({ accountId: "b", action: "source_rating", checked: true })),
    ...reviews("old", 30),
    ...reviews("new", 30),
  ];
  const s = scoreWeek(ev, accounts);
  assert.equal(s.get("a")?.points ?? 0, 0);
  assert.equal(s.get("b").points, RULES.sourceRatingWeeklyCap);
  assert.equal(s.get("old").points, RULES.weeklyPointCap.established);
  assert.equal(s.get("new").points, RULES.weeklyPointCap.new);
});

test("runWeek: fixed rate, subscribers only, MO balance ignored, ZEC queued", () => {
  const accounts = new Map([
    ["a", acct({ moBalance: 1e15 })],
    ["b", acct({ moBalance: 0 })],
    ["z", acct({ payoutAsset: "ZEC", zecAddress: U(1) })],
    ["free", acct({ subscribed: false })],
  ]);
  const events = [...reviews("a", 5), ...reviews("b", 5), ...reviews("z", 5), ...reviews("free", 5)];
  const r = runWeek({ events, accounts, pool: 1_000_000n * MOU, weekNo: 1 });
  const by = Object.fromEntries(r.lines.map((l) => [l.accountId, l]));
  // 50 points × 1 MO; 25% to bond → 37.5 paid, 12.5 bonded.
  assert.equal(by.a.paid, 375n * MOU / 10n);
  assert.equal(by.a.toBond, 125n * MOU / 10n);
  assert.equal(by.a.paid, by.b.paid);
  assert.equal(by.z.asset, "ZEC");
  assert.equal(r.ledger.z.zecQueued, 375n * MOU / 10n);
  assert.equal(by.free, undefined);
  assert.ok(r.held.some((h) => h.accountId === "free"));
});

test("runWeek: over budget → same fraction for everyone, rest carried, nothing forfeited", () => {
  const accounts = new Map(Array.from({ length: 4 }, (_, i) => [`p${i}`, acct()]));
  const events = [0, 1, 2, 3].flatMap((i) => reviews(`p${i}`, 20)); // 200 pts each = 800 MO owed
  const pool = 400n * MOU;
  const r = runWeek({ events, accounts, pool, weekNo: 1 });
  for (const l of r.lines) {
    assert.equal(l.paid + l.toBond, 100n * MOU);
    assert.equal(l.carried, 100n * MOU);
  }
  assert.equal(r.totals.poolAfter, 0n);
  assert.equal(r.pauseNext, true);
  // Next week, paused: no new points, carried debt still paid when the pool refills.
  const r2 = runWeek({ events, accounts, ledger: r.ledger, pool: 10_000n * MOU, weekNo: 2, paused: true });
  assert.equal(r2.totals.earned, 0n);
  assert.equal(r2.totals.carried, 0n);
});

test("runWeek: weekly issuance cap binds", () => {
  const accounts = new Map(Array.from({ length: 200 }, (_, i) => [`p${i}`, acct()]));
  const events = [...accounts.keys()].flatMap((id) => reviews(id, 20)); // 200 × 200 MO = 40k owed
  const r = runWeek({ events, accounts, pool: 10n ** 9n * MOU, weekNo: 1 });
  assert.equal(r.totals.poolBefore - r.totals.poolAfter, weeklyIssuanceCap());
});

test("bond: grows to target, released after a clean run; audit failure takes bond then offsets", () => {
  const accounts = new Map([["a", acct()]]);
  let ledger = {};
  for (let w = 1; w <= 3; w++) {
    ledger = runWeek({ events: reviews("a", 20), accounts, ledger, pool: 10n ** 6n * MOU, weekNo: w }).ledger;
  }
  assert.equal(ledger.a.bond, RULES.bond.target); // 50 + 50 (capped)
  // entry cap fills the bond within the entry period
  assert.ok(BigInt(RULES.weeklyPointCap.new) * RULES.moPerPoint * BigInt(RULES.bond.bps) * BigInt(RULES.newAccountWeeks) / 10_000n >= RULES.bond.target);
  const fail = applyAuditFailure(ledger.a, 150n * MOU, 3);
  assert.equal(fail.fromBond, 100n * MOU);
  assert.equal(fail.offset, 50n * MOU);
  assert.equal(fail.entry.carried, -50n * MOU); // debt against future pay
  const clean = { a: { carried: 0n, bond: 100n * MOU, bondSinceWeek: 1, zecQueued: 0n } };
  const r = runWeek({ events: [], accounts, ledger: clean, pool: 10n ** 6n * MOU, weekNo: 1 + RULES.bond.releaseWeeks });
  assert.deepEqual(r.released, [{ accountId: "a", amount: 100n * MOU }]);
  assert.equal(r.ledger.a.carried, 100n * MOU);
});

test("shared payout address is held, invalid address carries forward", () => {
  const shared = sol();
  const accounts = new Map([
    ["a", acct({ solanaAddress: shared })],
    ["b", acct({ solanaAddress: shared })],
    ["c", acct({ solanaAddress: "nope" })],
  ]);
  const r = runWeek({ events: [...reviews("a", 1), ...reviews("b", 1), ...reviews("c", 1)], accounts, pool: 10n ** 6n * MOU, weekNo: 1 });
  assert.equal(r.lines.length, 0);
  assert.equal(r.ledger.c.carried, 10n * MOU);
});

test("monthly ZEC batch converts the queue at one rate", () => {
  const accounts = new Map([["z", { zecAddress: U(1) }], ["bad", { zecAddress: "x" }]]);
  const pay = zecBatch({ z: { zecQueued: "40000000000" }, bad: { zecQueued: "5" } }, accounts, 2_500n); // 2500 zat per MO
  assert.deepEqual(pay.map((p) => [p.accountId, p.zat]), [["z", 100_000n]]);
});

test("zcash rpc: refuses mainnet, sends in chunks, reports txids", async () => {
  const calls = [];
  const fake = (chain) => async (method, params) => {
    calls.push(method);
    if (method === "getblockchaininfo") return { chain };
    if (method === "z_sendmany") return `op-${params[1].length}`;
    if (method === "z_getoperationstatus") return [{ status: "success", result: { txid: `tx-${params[0][0]}` } }];
  };
  await assert.rejects(assertTestChain(fake("main")), /Refusing/);
  assert.equal(await assertTestChain(fake("test")), "test");

  const pay = Array.from({ length: 120 }, (_, i) => ({ accountId: `p${i}`, address: U(i), zat: 12_345_678n }));
  assert.deepEqual(chunk(pay).map((c) => c.length), [50, 50, 20]);
  assert.equal(toSendManyAmounts(pay.slice(0, 1))[0].amount, 0.12345678);
  const sent = await sendBatch(fake("test"), { from: "ztestsapling1source", pay, pollMs: 1 });
  assert.deepEqual(sent.map((s) => s.txid), ["tx-op-50", "tx-op-50", "tx-op-20"]);
  await assert.rejects(sendBatch(fake("test"), { from: "", pay }), /ZCASH_FROM/);
});

test("subscription check: net of fee, right mint and owner, memo, failed tx", () => {
  const mint = "MoMint";
  const treasury = "Treasury";
  const bal = (owner, amount, m = mint) => ({ mint: m, owner, uiTokenAmount: { amount: String(amount) } });
  const tx = (received, { err = null, memo = "pooter-sub:a1", otherMint = false } = {}) => ({
    meta: {
      err,
      preTokenBalances: [bal(treasury, 1000, otherMint ? "X" : mint)],
      postTokenBalances: [bal(treasury, 1000 + received, otherMint ? "X" : mint)],
    },
    transaction: { message: { instructions: [{ program: "spl-memo", parsed: memo }] } },
  });
  const opts = { mint, treasury, price: 100n, feeBps: 300, maxFee: MAX, memo: "pooter-sub:a1" };
  assert.equal(checkSubscriptionPayment(tx(97), opts).ok, true);
  assert.equal(checkSubscriptionPayment(tx(96), opts).ok, false);
  assert.equal(checkSubscriptionPayment(tx(97, { otherMint: true }), opts).ok, false);
  assert.equal(checkSubscriptionPayment(tx(97, { memo: "pooter-sub:zz" }), opts).ok, false);
  assert.equal(checkSubscriptionPayment(tx(97, { err: { x: 1 } }), opts).ok, false);
  assert.equal(checkSubscriptionPayment(null, opts).ok, false);
});

test("config refuses mainnet", () => {
  const prev = process.env.MO_CLUSTER;
  process.env.MO_CLUSTER = "mainnet-beta";
  assert.throws(() => cluster(), /Refusing/);
  process.env.MO_CLUSTER = prev ?? "";
  if (prev === undefined) delete process.env.MO_CLUSTER;
});
