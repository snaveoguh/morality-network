import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import { fromUnits, grossForNet, netOfFee, splitAmount, toUnits, transferFee } from "../lib/fees.mjs";
import { buildClaimTree, verifyClaim } from "../lib/merkle.mjs";
import { RULES, buildPayoutBatch, scoreWeek, zecAddressKind } from "../lib/rewards.mjs";
import { assertTestChain, chunk, sendBatch, toSendManyAmounts } from "../lib/zcash-rpc.mjs";
import { checkSubscriptionPayment } from "../lib/subscription.mjs";
import { cluster } from "../lib/config.mjs";

const MAX = 1_000_000n * 10n ** 9n;

test("transfer fee rounds up and is capped, like Token-2022", () => {
  assert.equal(transferFee(100n, 300, MAX), 3n);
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

test("scoring: only checked, published actions; rating and weekly caps", () => {
  const ev = [
    { accountId: "a", action: "verdict_review_confirmed", checked: true },
    { accountId: "a", action: "verdict_review_confirmed", checked: false },
    { accountId: "a", action: "made_up_action", checked: true },
    ...Array.from({ length: 50 }, () => ({ accountId: "b", action: "source_rating", checked: true })),
    ...Array.from({ length: 30 }, () => ({ accountId: "c", action: "correction_flag_matched", checked: true })),
  ];
  const s = scoreWeek(ev);
  assert.equal(s.get("a").points, 10);
  assert.equal(s.get("b").points, RULES.sourceRatingWeeklyCap);
  assert.equal(s.get("c").points, RULES.weeklyPointCap);
});

test("payout batch: pro-rata by points, never by MO, sybils held, per-person cap", () => {
  const events = [];
  const accounts = new Map();
  for (let i = 0; i < 20; i++) {
    events.push({ accountId: `p${i}`, action: "verdict_review_confirmed", checked: true });
    accounts.set(`p${i}`, { zecAddress: U(i), moBalance: i * 1e9 }); // moBalance must be ignored
  }
  accounts.set("p18", { zecAddress: U(0) }); // shares p0's address
  accounts.set("p19", { zecAddress: "" });
  const pool = 100_000_000n; // 1 ZEC
  const b = buildPayoutBatch({ events, accounts, poolZat: pool });
  assert.equal(b.pay.length, 17);
  assert.deepEqual(new Set(b.held.map((h) => h.accountId)), new Set(["p0", "p18", "p19"]));
  // Equal points → equal pay, regardless of moBalance.
  assert.equal(new Set(b.pay.map((p) => p.zat)).size, 1);
  assert.equal(b.paidZat + b.leftoverZat, pool);
  // Capped at 10% of the pool when few people take part.
  const solo = buildPayoutBatch({ events: events.slice(1, 2), accounts, poolZat: pool });
  assert.equal(solo.pay[0].zat, pool / 10n);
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
