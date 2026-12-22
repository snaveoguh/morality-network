import { beforeEach, describe, expect, it, vi } from "vitest";
import { newAgentCloid, parseAgentCloid } from "../trading/agent-cloid";
import type { TraderAlert } from "../trading/alerts";
import { summarizeCloseFills } from "../trading/close-fills";
import { protectFill, reconcileStops, stopTriggerPx, type StopDeps } from "../trading/exchange-stops";
import { DEFAULT_GUARDS, readGuards } from "../trading/guards";
import { FakeExchange } from "./helpers/fake-exchange";

let hl: FakeExchange;
let alerts: TraderAlert[];
let deps: StopDeps;

beforeEach(() => {
  hl = new FakeExchange();
  alerts = [];
  deps = {
    port: hl,
    alert: async (a) => void alerts.push(a),
    slippageBps: 1_000,
    sleep: async () => {},
    now: () => hl.now,
  };
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const reconcile = (mode: "on" | "observe" = "on", extra = {}) =>
  reconcileStops(deps, { mode, stopPricePctFor: () => 0.04, ...extra });

describe("guards", () => {
  it("defaults to today's behaviour when env vars are absent or lost", () => {
    expect(readGuards({})).toEqual(DEFAULT_GUARDS);
    expect(DEFAULT_GUARDS.exchangeStops).toBe("off");
  });
  it("reads each stop mode and keeps the default for a typo", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readGuards({ TRADER_EXCHANGE_STOPS: "observe" }).exchangeStops).toBe("observe");
    expect(readGuards({ TRADER_EXCHANGE_STOPS: "ON" }).exchangeStops).toBe("on");
    expect(readGuards({ TRADER_EXCHANGE_STOPS: "true" }).exchangeStops).toBe("on");
    expect(readGuards({ TRADER_EXCHANGE_STOPS: "onn" }).exchangeStops).toBe("off");
    expect(warn).toHaveBeenCalled();
  });
});

describe("agent order IDs", () => {
  it("round-trips owner and role in a valid 16-byte cloid", () => {
    const cloid = newAgentCloid("scalper", "stop");
    expect(cloid).toMatch(/^0x[0-9a-f]{32}$/);
    expect(parseAgentCloid(cloid)).toEqual({ owner: "scalper", role: "stop" });
    expect(newAgentCloid("engine", "stop")).not.toBe(newAgentCloid("engine", "stop"));
  });
  it("does not claim foreign orders", () => {
    expect(parseAgentCloid(null)).toBeNull();
    expect(parseAgentCloid(`0x${"ab".repeat(16)}`)).toBeNull();
  });
});

describe("stop for a fresh fill", () => {
  const fill = () => ({
    market: hl.markets.get("ETH")!,
    isShort: false,
    size: 0.0123,
    entryPx: 4_000,
    stopPricePct: 0.04,
    owner: "engine" as const,
  });

  it("covers exactly the filled size, reduce-only, at the stop price", async () => {
    hl.setPosition("ETH", 0.0123, 4_000);
    expect(await protectFill(deps, fill())).toEqual({ protected: true });
    expect(hl.stopsFor("ETH")).toMatchObject([{ size: 0.0123, triggerPx: 3_840, isBuy: false, reduceOnly: true }]);
  });

  it("puts a short's stop above the entry as a buy", async () => {
    hl.setPosition("ETH", -0.0123, 4_000);
    await protectFill(deps, { ...fill(), isShort: true });
    expect(hl.stopsFor("ETH")).toMatchObject([{ triggerPx: 4_160, isBuy: true }]);
  });

  it("does not place a second stop when the first answer was lost", async () => {
    hl.setPosition("ETH", 0.0123, 4_000);
    hl.failNext("placeStop", 1, { applied: true, message: "timeout" });
    expect(await protectFill(deps, fill())).toEqual({ protected: true });
    expect(hl.stopsFor("ETH")).toHaveLength(1);
  });

  it("closes the position and alerts when the stop is refused every time", async () => {
    hl.setPosition("ETH", 0.0123, 4_000);
    hl.failNext("placeStop", 3);
    const result = await protectFill(deps, fill());
    expect(result).toMatchObject({ protected: false, flat: true, exitPx: 4_000 });
    expect(hl.calls.filter((c) => c === "placeStop")).toHaveLength(3);
    expect(hl.positions.size).toBe(0);
    expect(alerts).toMatchObject([{ kind: "stop-failed", severity: "critical" }]);
  });

  it("says so loudly when the position cannot be closed either", async () => {
    hl.setPosition("ETH", 0.0123, 4_000);
    hl.failNext("placeStop", 3);
    hl.failNext("marketClose", 10);
    expect(await protectFill(deps, fill())).toMatchObject({ protected: false, flat: false });
    expect(alerts[0].title).toContain("could NOT be closed");
  });
});

describe("stop reconciliation", () => {
  it("protects positions that were open before the flag was switched on", async () => {
    hl.setPosition("BTC", 0.00065, 99_000);
    hl.setPosition("ETH", -0.0162, 4_050);
    const report = await reconcile();
    expect(report.ok).toBe(true);
    expect(hl.stopsFor("BTC")).toHaveLength(1);
    expect(hl.stopsFor("ETH")).toHaveLength(1);
    expect(hl.stopsFor("BTC")[0].triggerPx).toBeCloseTo(95_040, 0);
  });

  it("is idempotent: a second pass sends nothing", async () => {
    hl.setPosition("BTC", 0.00065, 99_000);
    hl.setPosition("DOGE", 260, 0.24987);
    await reconcile();
    hl.calls = [];
    expect((await reconcile()).actions).toEqual([]);
    expect(hl.calls).not.toContain("placeStop");
    expect(hl.calls).not.toContain("cancel");
  });

  it("observe mode reports but sends nothing", async () => {
    hl.setPosition("BTC", 0.00065, 99_000);
    hl.setPosition("ETH", 0.0162, 4_400); // already past its stop
    const report = await reconcile("observe");
    expect(report.actions).toHaveLength(2);
    expect(hl.orders).toEqual([]);
    expect(hl.positions.size).toBe(2);
  });

  it("removes duplicates and keeps one", async () => {
    hl.setPosition("ETH", 0.0162, 4_000);
    for (let i = 0; i < 3; i += 1) {
      hl.addOrder({ symbol: "ETH", cloid: newAgentCloid("engine", "stop"), size: 0.0162, isTrigger: true, isStop: true, reduceOnly: true, triggerPx: 3_840 });
    }
    await reconcile();
    expect(hl.stopsFor("ETH")).toHaveLength(1);
    expect(hl.calls).not.toContain("placeStop");
  });

  it("resizes after a partial close without a moment unprotected", async () => {
    hl.setPosition("ETH", 0.02, 4_000);
    await reconcile();
    hl.setPosition("ETH", 0.015, 4_000);
    let fewest = Infinity;
    hl.onCall = () => { fewest = Math.min(fewest, hl.stopsFor("ETH").length); };
    await reconcile();
    expect(fewest).toBeGreaterThanOrEqual(1);
    expect(hl.stopsFor("ETH")).toMatchObject([{ size: 0.015 }]);
  });

  it("keeps the old stop when a replacement fails but it still covers the position", async () => {
    hl.setPosition("ETH", 0.02, 4_000);
    await reconcile();
    hl.setPosition("ETH", 0.015, 4_000);
    hl.failNext("placeStop", 3);
    const report = await reconcile();
    expect(report.ok).toBe(false);
    expect(hl.positions.has("ETH")).toBe(true);
    expect(hl.stopsFor("ETH")).toMatchObject([{ size: 0.02 }]);
    expect(alerts).toMatchObject([{ severity: "warning" }]);
  });

  it("closes the position when the old stop no longer covers it and a new one fails", async () => {
    hl.setPosition("ETH", 0.02, 4_000);
    await reconcile();
    hl.setPosition("ETH", 0.03, 4_000);
    hl.failNext("placeStop", 3);
    const report = await reconcile();
    expect(report.closed).toEqual(["ETH"]);
    expect(hl.positions.size).toBe(0);
    expect(hl.stopsFor("ETH")).toEqual([]);
  });

  it("closes at market when price is already through the stop", async () => {
    hl.setPosition("ETH", 0.02, 4_400);
    const report = await reconcile();
    expect(report.closed).toEqual(["ETH"]);
    expect(hl.calls).not.toContain("placeStop");
  });

  it("never touches orders a person placed", async () => {
    hl.setPosition("ETH", 0.02, 4_000);
    const manual = hl.addOrder({ symbol: "ETH", isTrigger: true, isStop: true, reduceOnly: true, triggerPx: 3_500, size: 0.02 });
    const limit = hl.addOrder({ symbol: "BTC", isBuy: true });
    await reconcile();
    expect(hl.orders.map((o) => o.oid)).toEqual(expect.arrayContaining([manual.oid, limit.oid]));
    expect(hl.stopsFor("ETH")).toHaveLength(2);
  });

  it("cancels an old stop with no position, but not a fresh one", async () => {
    const stop = { cloid: newAgentCloid("engine", "stop"), isTrigger: true, isStop: true, reduceOnly: true, triggerPx: 1 };
    hl.addOrder({ symbol: "ETH", ...stop });
    const fresh = hl.addOrder({ symbol: "BTC", ...stop, cloid: newAgentCloid("engine", "stop"), timestamp: hl.now - 5_000 });
    await reconcile();
    expect(hl.orders.map((o) => o.oid)).toEqual([fresh.oid]);
  });

  it("cancels an agent entry order a crashed worker left resting", async () => {
    hl.addOrder({ symbol: "ETH", cloid: newAgentCloid("engine", "entry"), isBuy: true, timestamp: hl.now - 10_000 });
    await reconcile();
    expect(hl.orders).toHaveLength(1);
    await reconcile("on", { staleEntryMs: 0 });
    expect(hl.orders).toHaveLength(0);
  });

  it("keeps the scalper's own stop price and only fixes its size", async () => {
    hl.setPosition("ETH", 0.02, 4_000);
    hl.addOrder({ symbol: "ETH", cloid: newAgentCloid("scalper", "stop"), size: 0.01, isTrigger: true, isStop: true, reduceOnly: true, triggerPx: 3_900 });
    await reconcile();
    expect(hl.stopsFor("ETH")).toMatchObject([{ size: 0.02, triggerPx: 3_900 }]);
  });

  it("treats a failed read as unknown: no orders, not ok, alert", async () => {
    hl.setPosition("ETH", 0.02, 4_000);
    hl.failNext("readAccount");
    const report = await reconcile();
    expect(report.ok).toBe(false);
    expect(hl.calls).not.toContain("placeStop");
    expect(alerts[0].kind).toBe("reconcile-failed");
  });

  it("does not cancel stops on a builder dex it could not read", async () => {
    hl.addMarket("xyz:GOLD", 4_000);
    hl.setPosition("xyz:GOLD", 0.02, 4_000);
    await reconcile();
    hl.now += 600_000;
    hl.failedDexes = ["xyz"];
    const report = await reconcile();
    expect(report.ok).toBe(false);
    expect(hl.stopsFor("xyz:GOLD")).toHaveLength(1);
  });

  it("warns when liquidation would come before the stop", async () => {
    hl.setPosition("ETH", 0.02, 4_000, { liquidationPx: 3_900 });
    await reconcile();
    expect(alerts).toMatchObject([{ kind: "liquidation-distance", severity: "critical" }]);
  });
});

describe("why a position closed", () => {
  const position = { symbol: "ETH", isShort: false, openedAt: 0, entryPriceUsd: 4_000, stopPricePct: 0.04 };
  const close = (px: number, extra: Partial<Parameters<FakeExchange["applyFill"]>[0]> = {}) => {
    hl.setPosition("ETH", 0.02, 4_000);
    hl.applyFill({ symbol: "ETH", isBuy: false, size: 0.02, px, taker: true, ...extra });
    return summarizeCloseFills(hl.fills, position);
  };
  it("recognises a tagged stop, a kill and a liquidation", () => {
    expect(close(3_990, { cloid: newAgentCloid("engine", "stop") })?.reason).toBe("stop-loss");
    expect(close(3_990, { cloid: newAgentCloid("operator", "kill") })?.reason).toBe("kill-switch");
    expect(close(3_300, { liquidated: true })?.reason).toBe("liquidation");
  });
  it("falls back to the price when the stop's ID is not echoed", () => {
    expect(close(stopTriggerPx(4_000, false, 0.04))).toMatchObject({ reason: "stop-loss", closedPnlUsd: expect.closeTo(-3.2, 5) });
    hl.fills = [];
    expect(close(4_100)?.reason).toBe("manual");
  });
});
