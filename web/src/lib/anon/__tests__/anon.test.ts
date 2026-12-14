import { describe, expect, it } from "vitest";
import { hashTypedData, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { payloadBody, signAnonPost } from "../compose";
import { getRelayerConfig } from "../config";
import { deriveHandleAddress, deriveThreadKey, handleDisplay, handleFromPseudonym, pseudonymOf } from "../handle";
import { mergeByTime } from "../merge";
import { leadingZeroBits, minePow, requiredPowBits, verifyPow } from "../pow";
import {
  CAP_REACHED_MESSAGE,
  checkLimits,
  effectiveHandleDayLimit,
  estimatePostCostWei,
  fitsUnderCap,
  ipShareLimitWei,
  reservationWei,
  utcDay,
  utcMinute,
  type CounterState,
  type RateLimits,
} from "../rate-limit";
import { anonPostTypedData, hashAnonPost, type RelayPayload } from "../typed-data";
import { checkPayloadShape, validateRelayPayload } from "../validate";
import { seedFromSignature, parseBackup, backupFileContents } from "../seed";

const SEED = "0x5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed5eed" as Hex;
const ENTITY_A = `0x${"aa".repeat(32)}` as Hex;
const ENTITY_B = `0x${"bb".repeat(32)}` as Hex;
const CONTRACT = "0x1111111111111111111111111111111111111111" as Address;
const CHAIN = 84532;
const NOW_MS = 1_765_400_000_000;
const NOW_S = NOW_MS / 1000;

describe("handle derivation", () => {
  it("is deterministic for a seed and entity", () => {
    expect(deriveThreadKey(SEED, ENTITY_A)).toBe(deriveThreadKey(SEED, ENTITY_A));
    const a1 = deriveHandleAddress(SEED, ENTITY_A);
    const a2 = deriveHandleAddress(SEED, ENTITY_A);
    expect(a1).toBe(a2);
    expect(handleDisplay(a1)).toEqual(handleDisplay(a2));
  });

  it("gives a different handle per thread and per seed", () => {
    const other = `0x${"01".repeat(32)}` as Hex;
    expect(deriveHandleAddress(SEED, ENTITY_A)).not.toBe(deriveHandleAddress(SEED, ENTITY_B));
    expect(deriveHandleAddress(SEED, ENTITY_A)).not.toBe(deriveHandleAddress(other, ENTITY_A));
  });

  it("handle address is the thread key's address", () => {
    const account = privateKeyToAccount(deriveThreadKey(SEED, ENTITY_A));
    expect(account.address).toBe(deriveHandleAddress(SEED, ENTITY_A));
  });

  it("display is word-word-number with a colour", () => {
    const d = handleDisplay(deriveHandleAddress(SEED, ENTITY_A));
    expect(d.name).toMatch(/^[a-z]+-[a-z]+-\d{1,2}$/);
    expect(d.colour).toMatch(/^hsl\(\d+ 65% 45%\)$/);
  });

  it("pseudonym round-trips bytes32(uint160(handle))", () => {
    const h = deriveHandleAddress(SEED, ENTITY_A);
    const p = pseudonymOf(h);
    expect(p).toHaveLength(66);
    expect(p.startsWith(`0x${"0".repeat(24)}`)).toBe(true);
    expect(handleFromPseudonym(p)).toBe(h);
  });

  it("seed is keccak256 of the signature", () => {
    expect(seedFromSignature("0x1234")).toBe(
      "0x56570de287d73cd1cb6092bb8fdee6173974955fdef345ae579ee9f475ea7432",
    );
  });

  it("backup file round-trips", () => {
    expect(parseBackup(backupFileContents(SEED))).toBe(SEED);
    expect(parseBackup('{"seed":"0x00"}')).toBeNull();
  });
});

describe("typed data", () => {
  const fields = {
    entityHash: ENTITY_A,
    content: "héllo — wörld ✓",
    parentId: BigInt(7),
    nonce: BigInt(`0x${"cd".repeat(32)}`),
    deadline: BigInt(NOW_S + 3600),
  };

  it("hand-built EIP-712 digest matches viem's hashTypedData", () => {
    expect(hashAnonPost(CHAIN, CONTRACT, fields)).toBe(hashTypedData(anonPostTypedData(CHAIN, CONTRACT, fields)));
    expect(hashAnonPost(8453, CONTRACT, fields)).toBe(hashTypedData(anonPostTypedData(8453, CONTRACT, fields)));
  });

  it("digest changes with chain, contract and every field", () => {
    const base = hashAnonPost(CHAIN, CONTRACT, fields);
    expect(hashAnonPost(8453, CONTRACT, fields)).not.toBe(base);
    expect(hashAnonPost(CHAIN, "0x2222222222222222222222222222222222222222", fields)).not.toBe(base);
    expect(hashAnonPost(CHAIN, CONTRACT, { ...fields, content: "hello" })).not.toBe(base);
    expect(hashAnonPost(CHAIN, CONTRACT, { ...fields, parentId: BigInt(0) })).not.toBe(base);
    expect(hashAnonPost(CHAIN, CONTRACT, { ...fields, nonce: BigInt(1) })).not.toBe(base);
    expect(hashAnonPost(CHAIN, CONTRACT, { ...fields, deadline: BigInt(1) })).not.toBe(base);
  });
});

describe("proof of work", () => {
  const handle = deriveHandleAddress(SEED, ENTITY_A);

  it("counts leading zero bits", () => {
    expect(leadingZeroBits(new Uint8Array([0, 0, 0xff]))).toBe(16);
    expect(leadingZeroBits(new Uint8Array([0x01]))).toBe(7);
    expect(leadingZeroBits(new Uint8Array([0x80]))).toBe(0);
    expect(leadingZeroBits(new Uint8Array([0, 0x10]))).toBe(11);
  });

  it("a mined nonce verifies, and is bound to content, entity and handle", () => {
    const pow = minePow(ENTITY_A, "hello", handle, 10);
    expect(pow).toMatch(/^0x[0-9a-f]{16}$/);
    expect(verifyPow(ENTITY_A, "hello", handle, pow, 10)).toBe(true);
    // Nearly always fails at a much higher difficulty or on other inputs.
    expect(verifyPow(ENTITY_A, "hello", handle, pow, 40)).toBe(false);
    const others = [
      verifyPow(ENTITY_A, "hello!", handle, pow, 10),
      verifyPow(ENTITY_B, "hello", handle, pow, 10),
      verifyPow(ENTITY_A, "hello", deriveHandleAddress(SEED, ENTITY_B), pow, 10),
    ];
    expect(others.filter(Boolean).length).toBeLessThan(2);
  });

  it("rejects a malformed nonce", () => {
    expect(verifyPow(ENTITY_A, "hello", handle, "0x00", 0)).toBe(false);
  });

  it("bits = base + floor(4 × spent / cap) + slow mode, capped", () => {
    const cap = BigInt(1000);
    expect(requiredPowBits(18, BigInt(0), cap)).toBe(18);
    expect(requiredPowBits(18, BigInt(249), cap)).toBe(18);
    expect(requiredPowBits(18, BigInt(250), cap)).toBe(19);
    expect(requiredPowBits(18, BigInt(999), cap)).toBe(21);
    expect(requiredPowBits(18, BigInt(5000), cap)).toBe(22);
    expect(requiredPowBits(18, BigInt(500), cap, 3)).toBe(23);
    expect(requiredPowBits(28, BigInt(999), cap, 8, 30)).toBe(30);
  });
});

describe("payload validation", () => {
  async function makePayload(overrides: Partial<{ content: string; nowMs: number }> = {}, bits = 4) {
    const signed = await signAnonPost({
      seed: SEED,
      entityHash: ENTITY_A,
      content: overrides.content ?? "a fair point",
      parentId: BigInt(0),
      chainId: CHAIN,
      contract: CONTRACT,
      nowMs: overrides.nowMs ?? NOW_MS,
    });
    const pow = minePow(signed.entityHash, signed.content, signed.handle, bits);
    return { ...signed, pow } as RelayPayload;
  }
  const opts = { nowSeconds: NOW_S, batchIntervalMs: 30_000, chainId: CHAIN, verifyingContract: CONTRACT, powBits: 4 };

  it("accepts a well-formed signed payload, and the body string round-trips", async () => {
    const p = await makePayload();
    const r = await validateRelayPayload(JSON.parse(payloadBody(p)), opts);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.payload.handle).toBe(deriveHandleAddress(SEED, ENTITY_A));
  });

  it("rejects a payload whose handle was swapped (§2f item 3)", async () => {
    const p = await makePayload();
    const forged = { ...p, handle: deriveHandleAddress(SEED, ENTITY_B) };
    forged.pow = minePow(forged.entityHash, forged.content, forged.handle, 4);
    const r = await validateRelayPayload(forged, opts);
    expect(r).toEqual({ ok: false, error: "signature does not match handle" });
  });

  it("rejects edited content (signature no longer matches)", async () => {
    const p = await makePayload();
    const edited = { ...p, content: "a different point" };
    edited.pow = minePow(edited.entityHash, edited.content, edited.handle, 4);
    expect((await validateRelayPayload(edited, opts)).ok).toBe(false);
  });

  it("rejects weak proof of work", async () => {
    const p = await makePayload();
    const r = await validateRelayPayload(p, { ...opts, powBits: 40 });
    expect(r).toEqual({ ok: false, error: "proof of work is missing or too weak" });
  });

  it("enforces 1..2000 bytes, counted in UTF-8", async () => {
    const p = await makePayload();
    expect(checkPayloadShape({ ...p, content: "" }, opts).ok).toBe(false);
    expect(checkPayloadShape({ ...p, content: "x".repeat(2000) }, opts).ok).toBe(true);
    expect(checkPayloadShape({ ...p, content: "x".repeat(2001) }, opts).ok).toBe(false);
    // 667 × 3-byte chars = 2001 bytes, though only 667 characters.
    expect(checkPayloadShape({ ...p, content: "€".repeat(667) }, opts).ok).toBe(false);
  });

  it("requires deadline ≥ now + 2 batch intervals and not too far out", async () => {
    const p = await makePayload();
    expect(checkPayloadShape({ ...p, deadline: NOW_S + 59 }, opts).ok).toBe(false);
    expect(checkPayloadShape({ ...p, deadline: NOW_S + 60 }, opts).ok).toBe(true);
    expect(checkPayloadShape({ ...p, deadline: NOW_S + 3 * 3600 }, opts).ok).toBe(false);
  });

  it("rejects malformed fields", async () => {
    const p = await makePayload();
    for (const bad of [
      { entityHash: "0x12" },
      { parentId: "-1" },
      { parentId: 5 },
      { handle: "0xnope" },
      { nonce: "0x01" },
      { deadline: "soon" },
      { sig: "0x1234" },
      { pow: "0x1234" },
    ]) {
      expect(checkPayloadShape({ ...p, ...bad }, opts).ok).toBe(false);
    }
    expect(checkPayloadShape(null, opts).ok).toBe(false);
  });
});

describe("rate-limit maths", () => {
  const limits: RateLimits = {
    perHandlePerMin: 10,
    perHandlePerDay: 50,
    perIpPerDay: 100,
    ipShareBps: 500,
    dailyCapWei: BigInt("5000000000000000"),
  };
  const ok: CounterState = {
    handleMinute: 1,
    handleDay: 1,
    ipDay: 1,
    ipSpendWei: BigInt(1),
    spentTodayWei: BigInt(0),
  };

  it("passes under every limit and at the limit exactly", () => {
    expect(checkLimits(limits, ok)).toEqual({ ok: true });
    expect(
      checkLimits(limits, { ...ok, handleMinute: 10, handleDay: 50, ipDay: 100, ipSpendWei: BigInt("250000000000000") }),
    ).toEqual({ ok: true });
  });

  it("refuses one over each limit, with the cap first", () => {
    expect(checkLimits(limits, { ...ok, handleMinute: 11 })).toMatchObject({ ok: false, reason: "handle-minute" });
    expect(checkLimits(limits, { ...ok, handleDay: 51 })).toMatchObject({ ok: false, reason: "handle-day" });
    expect(checkLimits(limits, { ...ok, ipDay: 101 })).toMatchObject({ ok: false, reason: "ip-day" });
    expect(checkLimits(limits, { ...ok, ipSpendWei: BigInt("250000000000001") })).toMatchObject({
      ok: false,
      reason: "ip-share",
    });
    expect(checkLimits(limits, { ...ok, handleMinute: 99, spentTodayWei: limits.dailyCapWei })).toEqual({
      ok: false,
      reason: "cap",
      message: CAP_REACHED_MESSAGE,
    });
  });

  it("5% of the cap per IP-hash means draining needs 20 IPs", () => {
    expect(ipShareLimitWei(limits.dailyCapWei, 500) * BigInt(20)).toBe(limits.dailyCapWei);
  });

  it("slow mode only ever lowers the per-handle limit", () => {
    expect(effectiveHandleDayLimit(50, null)).toBe(50);
    expect(effectiveHandleDayLimit(50, 5)).toBe(5);
    expect(effectiveHandleDayLimit(50, 500)).toBe(50);
  });

  it("estimates post cost from today's average, else the fallback", () => {
    expect(estimatePostCostWei(BigInt(0), 0, BigInt(7))).toBe(BigInt(7));
    expect(estimatePostCostWei(BigInt(100), 4, BigInt(7))).toBe(BigInt(25));
  });

  it("reservation is gas × 1.2 × maxFee + L1 fee and respects the cap", () => {
    expect(reservationWei(BigInt(100_000), BigInt(10), BigInt(5))).toBe(BigInt(1_200_005));
    expect(fitsUnderCap(BigInt(90), BigInt(10), BigInt(100))).toBe(true);
    expect(fitsUnderCap(BigInt(91), BigInt(10), BigInt(100))).toBe(false);
  });

  it("windows are UTC", () => {
    expect(utcDay(Date.UTC(2026, 11, 14, 23, 59, 59))).toBe("2026-12-14");
    expect(utcMinute(Date.UTC(2026, 11, 14, 10, 5, 42, 9))).toBe("2026-12-14T10:05:00.000Z");
  });

  it("config defaults match §6", () => {
    const cfg = getRelayerConfig({} as NodeJS.ProcessEnv);
    expect(cfg).toMatchObject({
      dailySpendCapWei: BigInt("5000000000000000"),
      batchIntervalMs: 30_000,
      ratePerHandlePerMin: 10,
      ratePerHandlePerDay: 50,
      ratePerIpPerDay: 100,
      ipShareBps: 500,
      powBits: 18,
    });
  });
});

describe("merge in time order", () => {
  it("interleaves by timestamp, wallet first on ties", () => {
    const merged = mergeByTime(
      [
        { item: "w1", time: 10 },
        { item: "w2", time: 30 },
      ],
      [
        { item: "a1", time: 20 },
        { item: "a2", time: 30 },
        { item: "a3", time: 40 },
      ],
    );
    expect(merged.map((m) => m.item)).toEqual(["w1", "a1", "w2", "a2", "a3"]);
  });
});
