import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getScalperConfig, getTraderConfig } from "../trading/config";
import { capLeverage, HARD_MAX_LEVERAGE, readGuards } from "../trading/guards";
import type { AccountRead } from "../trading/hl-port";
import { computeKelly } from "../trading/kelly";
import { marginLeverage } from "../trading/leverage";
import { estimateLiquidation, rejectForLiquidation, reportedDistancePct } from "../trading/liquidation";
import { getScoutConfig } from "../trading/scout";
import { FakeExchange } from "./helpers/fake-exchange";

beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.unstubAllEnvs());

describe("5x cap", () => {
  it("is off by default, so the old 40x / 20x defaults remain", () => {
    expect(getTraderConfig().risk.maxLeverage).toBe(40);
    expect(getTraderConfig().hyperliquid.defaultLeverage).toBe(20);
  });

  it("overrides every leverage setting and cannot be raised", () => {
    vi.stubEnv("TRADER_LEVERAGE_CAP_ENABLED", "true");
    vi.stubEnv("TRADER_LEVERAGE_CAP", "50");
    vi.stubEnv("TRADER_MAX_LEVERAGE", "40");
    vi.stubEnv("TRADER_CONVICTION_LEVERAGE", "10");
    vi.stubEnv("SCALPER_DEFAULT_LEVERAGE", "20");
    vi.stubEnv("SCOUT_LEVERAGE", "20");
    const config = getTraderConfig();
    expect(config.guards?.leverageCap).toBe(HARD_MAX_LEVERAGE);
    expect(config.risk.maxLeverage).toBe(5);
    expect(config.risk.conviction?.leverage).toBe(5);
    expect(config.hyperliquid.defaultLeverage).toBe(5);
    expect(getScalperConfig().defaultLeverage).toBe(5);
    expect(getScoutConfig().leverage).toBe(5);
  });

  it("can be lowered; nonsense falls back to 5", () => {
    const cap = (value: string) => readGuards({ TRADER_LEVERAGE_CAP_ENABLED: "true", TRADER_LEVERAGE_CAP: value }).leverageCap;
    expect(cap("3")).toBe(3);
    for (const bad of ["0", "-1", "abc", "6", "Infinity"]) expect(cap(bad)).toBe(5);
  });

  it("clamps a market maximum such as BTC's 40x (the scalper's request)", () => {
    expect(capLeverage(40, { leverageCap: 5 })).toBe(5);
    expect(capLeverage(40, { leverageCap: null })).toBe(40);
  });

  it("removes the 20x sizing floor", () => {
    const kelly = () =>
      computeKelly({ config: getTraderConfig(), accountValueUsd: 358, compositeConfidence: 0.9, journal: [], stopDistancePct: 0.12 }).leverage;
    expect(kelly()).toBe(20);
    vi.stubEnv("TRADER_LEVERAGE_CAP_ENABLED", "true");
    expect(kelly()).toBe(1);
  });

  it("asks only for the leverage the book needs", () => {
    expect(marginLeverage({ notionalUsd: 65, equityUsd: 358, maxOpenPositions: 5 })).toBe(2);
    expect(marginLeverage({ notionalUsd: 30, equityUsd: 358, maxOpenPositions: 5 })).toBe(1);
    expect(marginLeverage({ notionalUsd: 65, equityUsd: 0, maxOpenPositions: 5 })).toBe(1);
  });
});

describe("liquidation distance", () => {
  const hl = new FakeExchange();
  const btc = hl.markets.get("BTC")!; // 40x max → 1.25% maintenance
  const account = (equity: number, positions: AccountRead["positions"] = []): AccountRead => ({
    positions,
    ledgers: new Map([["", { accountValueUsd: equity, withdrawableUsd: equity }]]),
    failedDexes: [],
    time: 0,
  });
  const existing = (symbol: string, notionalUsd: number, extra = {}): AccountRead["positions"][number] => ({
    symbol, dex: null, isShort: false, size: 1, sizeStr: "1", entryPx: notionalUsd, markPx: notionalUsd,
    notionalUsd, leverage: 5, maxLeverage: 25, isolated: false, liquidationPx: null, ...extra,
  });

  it.each([false, true])("puts equity exactly at maintenance margin at the estimated price (short=%s)", (isShort) => {
    const notional = 5_000;
    const { singlePct } = estimateLiquidation({ account: account(1_000), market: btc, isShort, notionalUsd: notional, leverage: 5 });
    const equityAtLiq = 1_000 - notional * 0.001 - notional * singlePct;
    const notionalAtLiq = notional * (1 + (isShort ? singlePct : -singlePct));
    expect(equityAtLiq).toBeCloseTo(notionalAtLiq / 80, 6);
  });

  it("counts the whole cross book, not just the new position", () => {
    const book = [existing("ETH", 2_000), existing("SOL", 2_000)];
    const result = estimateLiquidation({ account: account(1_000, book), market: btc, isShort: false, notionalUsd: 1_000, leverage: 5 });
    expect(result.singlePct).toBeGreaterThan(0.85);
    expect(result.bookPct).toBeLessThan(0.2);
    expect(result.distancePct).toBe(result.bookPct);
  });

  it("accepts the live setup and rejects 20x", () => {
    const book = ["ETH", "SOL", "HYPE", "XRP"].map((s) => existing(s, 65));
    const live = estimateLiquidation({ account: account(358, book), market: btc, isShort: false, notionalUsd: 65, leverage: 5 });
    expect(rejectForLiquidation(live, 0.04)).toBeNull();
    const hot = estimateLiquidation({ account: account(358), market: btc, isShort: false, notionalUsd: 358 * 20, leverage: 20 });
    expect(rejectForLiquidation(hot, 0.04)).toContain("liquidation-distance");
  });

  it("uses only the posted margin on isolated markets", () => {
    const market = { ...btc, maxLeverage: 10, onlyIsolated: true };
    const result = estimateLiquidation({ account: account(100_000), market, isShort: false, notionalUsd: 1_000, leverage: 10 });
    expect(result.distancePct).toBeCloseTo((0.1 - 0.001 - 0.05) / 0.95, 6);
  });

  it("does not lend an isolated position's margin to the cross book", () => {
    const with1 = estimateLiquidation({ account: account(1_000, [existing("ETH", 2_500, { isolated: true })]), market: btc, isShort: false, notionalUsd: 1_000, leverage: 5 });
    const without = estimateLiquidation({ account: account(500), market: btc, isShort: false, notionalUsd: 1_000, leverage: 5 });
    expect(with1).toEqual(without);
  });

  it("refuses to guess when the margin ledger is unknown", () => {
    const market = { ...btc, symbol: "xyz:GOLD", dex: "xyz" };
    expect(() => estimateLiquidation({ account: account(1_000), market, isShort: false, notionalUsd: 10, leverage: 5 })).toThrow("unavailable");
  });

  it("reads the reported price for longs and shorts, and null as well covered", () => {
    expect(reportedDistancePct(100, false, 90)).toBeCloseTo(0.1);
    expect(reportedDistancePct(100, true, 110)).toBeCloseTo(0.1);
    expect(reportedDistancePct(100, false, null)).toBeNull();
  });
});
