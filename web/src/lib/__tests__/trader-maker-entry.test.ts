import { beforeEach, describe, expect, it, vi } from "vitest";
import { abortEntries } from "../trading/account-lock";
import { newAgentCloid, parseAgentCloid } from "../trading/agent-cloid";
import type { TraderAlert } from "../trading/alerts";
import { DEFAULT_GUARDS, readGuards, type TraderGuards } from "../trading/guards";
import type { TraderExecutionConfig } from "../trading/types";
import { FakeExchange } from "./helpers/fake-exchange";

const h = vi.hoisted(() => ({
  hl: null as unknown as import("./helpers/fake-exchange").FakeExchange,
  taker: [] as Array<{ notionalUsd?: number; cloid?: string }>,
  takerFault: null as null | { applied: boolean },
}));

vi.mock("../trading/hyperliquid", async (original) => ({
  ...(await original<typeof import("../trading/hyperliquid")>()),
  executeHyperliquidOrderLive: async (args: { market: { symbol: string }; side: string; notionalUsd: number; cloid: string; leverage: number }) => {
    h.taker.push({ notionalUsd: args.notionalUsd, cloid: args.cloid });
    const px = h.hl.markets.get(args.market.symbol)!.priceUsd!;
    const size = Number((args.notionalUsd / px).toFixed(4));
    if (h.takerFault && !h.takerFault.applied) throw new Error("no liquidity");
    h.hl.applyFill({ symbol: args.market.symbol, isBuy: args.side === "buy", size, px, taker: true, cloid: args.cloid });
    if (h.takerFault) throw new Error("timeout");
    return { size, fillPriceUsd: px, notionalUsd: size * px, leverage: args.leverage, orderId: 999, sizeRaw: String(Math.round(size * 1e4)) };
  },
}));

const { openLivePosition } = await import("../trading/live-orders");
const { EntrySkipped } = await import("../trading/maker-entry");

let hl: FakeExchange;
let alerts: TraderAlert[];
let halted: boolean;
/** Runs at each wait, in order; the last one repeats. */
let script: Array<() => void>;

function open(guards: Partial<TraderGuards> = {}, args: { side?: "buy" | "sell"; notionalUsd?: number } = {}) {
  const config = {
    dryRun: false,
    executionVenue: "hyperliquid-perp",
    privateKey: `0x${"11".repeat(32)}`,
    hyperliquid: { isTestnet: false },
    guards: { ...DEFAULT_GUARDS, entryMode: "maker", exchangeStops: "on", ...guards },
  } as unknown as TraderExecutionConfig;
  return openLivePosition(
    {
      config,
      market: hl.markets.get("ETH")!,
      side: args.side ?? "buy",
      leverage: 5,
      slippageBps: 100,
      notionalUsd: args.notionalUsd ?? 64,
      cloid: newAgentCloid("engine", "entry"),
      owner: "engine",
      stopPricePct: 0.04,
    },
    {
      port: hl,
      alert: async (a) => void alerts.push(a),
      sleep: async (ms) => {
        hl.now += ms;
        script.shift()?.();
      },
      now: () => hl.now,
      entryGate: async () => (halted ? { allowed: false, reason: "halted (manual)" } : { allowed: true }),
    },
  );
}

beforeEach(() => {
  h.hl = hl = new FakeExchange();
  h.taker = [];
  h.takerFault = null;
  alerts = [];
  halted = false;
  script = [];
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

const stops = () => hl.stopsFor("ETH").map((s) => [s.size, s.triggerPx]);

describe("flags", () => {
  it("default to a market order and refuse typos", () => {
    expect(readGuards({})).toMatchObject({ entryMode: "taker", makerTimeoutMs: 45_000, makerFallback: "skip", recordFills: false });
    expect(readGuards({ TRADER_ENTRY_MODE: "makr", TRADER_MAKER_TIMEOUT_MS: "900000" })).toMatchObject({ entryMode: "taker", makerTimeoutMs: 45_000 });
    expect(readGuards({ TRADER_ENTRY_MODE: "Maker", TRADER_MAKER_FALLBACK: "market" })).toMatchObject({ entryMode: "maker", makerFallback: "market" });
  });
});

describe("maker entry", () => {
  it("fills at the bid as maker, with one stop and no market order", async () => {
    script = [() => hl.fillEntry(1)];
    const order = await open();
    expect(order).toMatchObject({ size: 0.016, fillPriceUsd: 3999.6, execution: { makerSize: 0.016, takerSize: 0 } });
    expect(hl.fills.map((f) => f.taker)).toEqual([false]);
    expect(parseAgentCloid(order.cloid!)).toMatchObject({ owner: "engine", role: "entry" });
    expect(h.taker).toEqual([]);
    expect(stops()).toEqual([[0.016, 3839.6]]);
  });

  it("sells at the ask", async () => {
    script = [() => hl.fillEntry(1)];
    expect((await open({}, { side: "sell" })).fillPriceUsd).toBe(4000.4);
    expect(hl.positions.get("ETH")!.isShort).toBe(true);
  });

  it("covers each partial fill with a stop before waiting for more", async () => {
    const seen: number[] = [];
    const watch = (size: number) => () => {
      const held = hl.positions.get("ETH")?.size ?? 0;
      if (held) seen.push(Math.max(0, ...hl.stopsFor("ETH").map((s) => s.size)) - held);
      if (size) hl.fillEntry(size);
    };
    script = [watch(0.004), watch(0), watch(0.004), watch(0), watch(0.008)];
    await open();
    expect(seen).toEqual([0, 0, 0, 0]);
    expect(stops()).toEqual([[0.016, 3839.6]]);
  });

  it("does not try to protect a partial below the minimum order until the wait ends", async () => {
    script = [() => hl.fillEntry(0.001)];
    await open();
    expect(hl.calls.filter((c) => c === "placeStop")).toHaveLength(1);
    expect(stops()).toEqual([[0.001, 3839.6]]);
  });

  it("places again when the price moved through the order", async () => {
    let moved = false;
    hl.onCall = (method) => {
      if (method === "placePostOnly" && !moved) {
        moved = true;
        hl.setPrice("ETH", 3_990);
      }
    };
    script = [() => {}, () => hl.fillEntry(1)];
    expect((await open()).fillPriceUsd).toBe(3989.6);
  });
});

describe("timeout", () => {
  it("skip: nothing filled is not an error and leaves nothing behind", async () => {
    await expect(open()).rejects.toBeInstanceOf(EntrySkipped);
    expect(hl.orders).toEqual([]);
    expect(h.taker).toEqual([]);
    expect(alerts).toEqual([]);
  });

  it("skip: keeps a partial fill with its stop", async () => {
    script = [() => hl.fillEntry(0.005)];
    expect(await open()).toMatchObject({ size: 0.005 });
    expect(hl.entryOrder).toBeUndefined();
    expect(stops()).toEqual([[0.005, 3839.6]]);
  });

  it("market: buys only the rest, once, and the stop covers both", async () => {
    script = [() => hl.fillEntry(0.006)];
    const order = await open({ makerFallback: "market" });
    expect(h.taker).toHaveLength(1);
    expect(h.taker[0].notionalUsd).toBeCloseTo(40);
    expect(order).toMatchObject({ size: 0.016, execution: { makerSize: 0.006, takerSize: 0.01 } });
    expect(hl.positions.get("ETH")!.size).toBe(0.016);
    expect(stops().map(([size]) => size)).toEqual([0.016]);
  });

  it("market: leaves a rest below the minimum order alone", async () => {
    script = [() => hl.fillEntry(0.015)];
    expect((await open({ makerFallback: "market" })).size).toBe(0.015);
    expect(h.taker).toEqual([]);
  });

  it("market: uses the fallback's cloid when nothing filled as maker", async () => {
    const order = await open({ makerFallback: "market" });
    expect(order.cloid).toBe(h.taker[0].cloid);
    expect(order.orderId).toBe(999);
  });

  it("keeps the partial when the fallback fails", async () => {
    h.takerFault = { applied: false };
    script = [() => hl.fillEntry(0.006)];
    expect(await open({ makerFallback: "market" })).toMatchObject({ size: 0.006 });
    expect(stops().map(([size]) => size)).toEqual([0.006]);
  });

  it("counts a fallback that filled although its answer was lost", async () => {
    h.takerFault = { applied: true };
    script = [() => hl.fillEntry(0.006)];
    expect(await open({ makerFallback: "market" })).toMatchObject({ size: 0.016 });
    expect(stops().map(([size]) => size)).toEqual([0.016]);
  });
});

describe("races and lost answers", () => {
  it("a fill that beats the cancel is counted, and no second order goes out", async () => {
    hl.onCall = (method) => {
      if (method === "cancel" && hl.entryOrder) hl.fillEntry(1);
    };
    expect(await open({ makerFallback: "market" })).toMatchObject({ size: 0.016 });
    expect(h.taker).toEqual([]);
  });

  it("finds an order whose placement answer was lost", async () => {
    hl.failNext("placePostOnly", 1, { applied: true, message: "timeout" });
    script = [() => {}, () => hl.fillEntry(1)];
    expect(await open()).toMatchObject({ size: 0.016 });
    expect(hl.calls.filter((c) => c === "placePostOnly")).toHaveLength(1);
  });

  it("sends no second order when it cannot tell whether the first exists", async () => {
    hl.failNext("placePostOnly", 1, { message: "timeout" });
    await expect(open({ makerFallback: "market" })).rejects.not.toBeInstanceOf(EntrySkipped);
    expect(h.taker).toEqual([]);
    expect(alerts).toMatchObject([{ kind: "entry-uncertain", severity: "critical" }]);
  });

  it("sends no second order while the cancel is unconfirmed", async () => {
    hl.failNext("cancel", 10);
    script = [() => hl.fillEntry(0.005)];
    expect(await open({ makerFallback: "market" })).toMatchObject({ size: 0.005 });
    expect(h.taker).toEqual([]);
    expect(alerts.map((a) => a.kind)).toEqual(["entry-uncertain"]);
    expect(stops().map(([size]) => size)).toEqual([0.005]);
  });

  it("trusts the position when the fill list lags behind", async () => {
    hl.hiddenFills = 1;
    script = [() => hl.fillEntry(0.005)];
    expect(await open({ makerFallback: "market" })).toMatchObject({ size: 0.005 });
    expect(h.taker).toEqual([]);
  });
});

describe("safeguards during the wait", () => {
  it("a stop that cannot be placed ends the wait and closes the position", async () => {
    hl.failNext("placeStop", 3);
    script = [() => hl.fillEntry(0.005)];
    const order = await open({ makerFallback: "market" });
    expect(order.unwound).toMatchObject({ flat: true });
    expect(hl.positions.size).toBe(0);
    expect(hl.orders).toEqual([]);
    expect(h.taker).toEqual([]);
    expect(alerts).toMatchObject([{ kind: "stop-failed" }]);
  });

  it("close-all stops the wait at once, without a fallback", async () => {
    script = [() => {}, () => abortEntries()];
    const started = hl.now;
    await expect(open({ makerFallback: "market" })).rejects.toBeInstanceOf(EntrySkipped);
    expect(hl.now - started).toBeLessThan(10_000);
    expect(h.taker).toEqual([]);
    expect(hl.orders).toEqual([]);
  });

  it("a halt during the wait blocks the fallback", async () => {
    script = [() => void (halted = true)];
    await expect(open({ makerFallback: "market", killSwitch: true })).rejects.toBeInstanceOf(EntrySkipped);
    expect(h.taker).toEqual([]);
  });

  it("works with exchange stops off", async () => {
    script = [() => hl.fillEntry(1)];
    expect(await open({ exchangeStops: "off" })).toMatchObject({ size: 0.016 });
    expect(stops()).toEqual([]);
  });
});
