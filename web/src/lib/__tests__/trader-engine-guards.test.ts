/**
 * The real TraderEngine against an in-memory exchange. Signals, council, DB and
 * network are mocked; sizing, entry, exit and stop code is the production code.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeExchange } from "./helpers/fake-exchange";
import { MemoryRiskStore } from "./helpers/memory-risk-store";

const h = vi.hoisted(() => ({
  hl: null as unknown as import("./helpers/fake-exchange").FakeExchange,
  orders: [] as Array<Record<string, unknown>>,
  closes: [] as Array<{ exitReason: string }>,
  confidence: 0.95,
  risk: null as unknown as import("./helpers/memory-risk-store").MemoryRiskStore,
}));

vi.mock("../trading/risk-store", () => ({
  get postgresRiskStore() {
    return h.risk;
  },
}));

vi.mock("../trading/hl-port", async (original) => ({
  ...(await original<typeof import("../trading/hl-port")>()),
  createHlPort: () => h.hl,
}));

vi.mock("../trading/hyperliquid", async (original) => {
  const real = await original<typeof import("../trading/hyperliquid")>();
  return {
    ...real,
    fetchHyperliquidMarketBySymbol: async (_c: unknown, symbol: string) => h.hl.markets.get(symbol) ?? null,
    fetchHyperliquidAccountValueUsd: async () => h.hl.accountValueUsd,
    sweepSpotUsdcToPerp: async () => 0,
    fetchRecentCloseFill: async (_c: unknown, _a: unknown, symbol: string) => {
      const fill = h.hl.fills.filter((f) => f.symbol === symbol && f.closedPnl !== 0).at(-1);
      return fill ? { exitPriceUsd: fill.px, closedPnlUsd: fill.closedPnl } : null;
    },
    fetchHyperliquidLivePositionsSnapshot: async () => ({
      failedDexes: [],
      positions: [...h.hl.positions.values()].map((p) => ({
        symbol: p.symbol,
        marketId: h.hl.markets.get(p.symbol)!.marketId,
        szDecimals: h.hl.markets.get(p.symbol)!.szDecimals,
        size: p.sizeStr,
        isShort: p.isShort,
        entryPriceUsd: p.entryPx,
        positionValueUsd: p.notionalUsd,
        unrealizedPnlUsd: 0,
        leverage: p.leverage,
      })),
    }),
    executeHyperliquidOrderLive: async (args: Parameters<typeof real.executeHyperliquidOrderLive>[0]) => {
      const { config: _config, market, ...logged } = args;
      void _config;
      h.orders.push({ symbol: market.symbol, ...logged });
      const px = h.hl.markets.get(market.symbol)!.priceUsd!;
      const size = args.sizeRaw
        ? Number(args.sizeRaw) / 10 ** market.szDecimals
        : Math.floor((args.notionalUsd! / px) * 10 ** market.szDecimals) / 10 ** market.szDecimals;
      h.hl.applyFill({ symbol: market.symbol, isBuy: args.side === "buy", size, px, taker: true, cloid: args.cloid });
      return {
        id: "order",
        symbol: market.symbol,
        marketId: market.marketId,
        side: args.side,
        leverage: args.leverage,
        notionalUsd: size * px,
        fillPriceUsd: px,
        size,
        sizeRaw: String(Math.round(size * 10 ** market.szDecimals)),
        txHash: `0x${"0".repeat(64)}`,
        timestamp: Date.now(),
      };
    },
  };
});

vi.mock("../trading/composite-signal", () => ({
  computeCompositeSignal: () => ({
    direction: "long",
    confidence: h.confidence,
    agreementMet: true,
    reasons: ["test"],
    components: { technical: { direction: "bullish", strength: 1 } },
  }),
}));
vi.mock("../trading/technical", () => ({ fetchTechnicalSignal: async () => ({ direction: "bullish", strength: 1 }) }));
vi.mock("../trading/pattern-detector", () => ({ detectPatterns: async () => null }));
vi.mock("../trading/market-signals", () => ({ fetchMarketDataSignals: async () => null }));
vi.mock("../trading/wallet-flow", () => ({ fetchWalletFlowSignal: async () => null }));
vi.mock("../trading/web-intelligence", () => ({ fetchWebIntelligenceSignal: async () => null }));
vi.mock("../trading/council-signal", () => ({ runCouncilDeliberation: async () => null, fetchCouncilSignal: async () => null }));
vi.mock("../trading/autoresearch", () => ({ runAutoresearchCycle: async () => {}, getExperimentOverrideWeights: async () => undefined }));
vi.mock("../trading/scanner-client", () => ({ fetchScannerCandidates: async () => [] }));
vi.mock("../trading/signals", () => ({
  getAggregatedMarketSignals: async () => [{ symbol: "NONE", direction: "bullish", score: 0.5, contradictionPenalty: 0, observations: 1 }],
}));
vi.mock("../db/trade-decisions", () => ({
  newCloid: () => `0x${"ab".repeat(16)}`,
  createTradeDecision: async () => {},
  updateRuntimeStateByCloid: async () => 1,
  recordTradeDecisionClose: async (_key: unknown, input: { exitReason: string }) => {
    h.closes.push(input);
    return 1;
  },
  closeTradeDecisionByCloid: async () => 1,
}));

const { TraderEngine } = await import("../trading/engine");
const { getTraderConfig } = await import("../trading/config");

let storePath: string;

function engine() {
  return new TraderEngine({ ...getTraderConfig(), positionStorePath: storePath });
}

beforeEach(() => {
  h.hl = new FakeExchange();
  h.hl.now = Date.now();
  h.risk = new MemoryRiskStore();
  h.orders = [];
  h.closes = [];
  h.confidence = 0.95;
  storePath = join(mkdtempSync(join(tmpdir(), "trader-")), "positions.json");
  // The live setup described in docs/trading-review: 5x, price stops of 4%.
  vi.stubEnv("TRADER_EXECUTION_VENUE", "hyperliquid-perp");
  vi.stubEnv("TRADER_DRY_RUN", "false");
  vi.stubEnv("AGENT_PRIVATE_KEY", `0x${"11".repeat(32)}`);
  vi.stubEnv("HYPERLIQUID_WATCH_MARKETS", "ETH");
  vi.stubEnv("HYPERLIQUID_DEFAULT_LEVERAGE", "5");
  vi.stubEnv("HYPERLIQUID_ENTRY_USD", "65");
  vi.stubEnv("TRADER_MAX_LEVERAGE", "5");
  vi.stubEnv("TRADER_STOPS_MODE", "price");
  vi.stubEnv("TRADER_STOP_PRICE_PCT", "0.04");
  // Retry backoff and confirmation delays run at once.
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void) => {
    queueMicrotask(fn);
    return 0;
  }) as unknown as typeof setTimeout);
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("with every flag off", () => {
  it("sends the same single order as before and touches no exchange stops", async () => {
    const report = await engine().runCycle();
    expect(report.errors).toEqual([]);
    expect(report.entries).toHaveLength(1);
    expect(h.orders).toEqual([
      { symbol: "ETH", side: "buy", leverage: 5, slippageBps: 250, notionalUsd: 65 * 0.95, cloid: `0x${"ab".repeat(16)}` },
    ]);
    expect(report.entries[0]).not.toHaveProperty("stopPricePct");
    expect(h.hl.calls).toEqual([]);
  });

  it("still ignores the stop in the first hour", async () => {
    const trader = engine();
    await trader.runCycle();
    h.hl.setPrice("ETH", 3_700);
    await trader.runCycle();
    expect(h.hl.positions.has("ETH")).toBe(true);
    expect(h.orders).toHaveLength(1);
  });
});

describe("TRADER_EXCHANGE_STOPS=on", () => {
  beforeEach(() => vi.stubEnv("TRADER_EXCHANGE_STOPS", "on"));

  it("leaves one stop at 4% under the entry", async () => {
    const report = await engine().runCycle();
    expect(report.entries[0].stopPricePct).toBeCloseTo(0.04);
    expect(h.hl.stopsFor("ETH")).toMatchObject([{ triggerPx: 3_840, size: h.hl.positions.get("ETH")!.size }]);
  });

  it("restart with an open position and an empty store: protected at start, once", async () => {
    h.hl.setPosition("ETH", 0.0162, 4_000);
    await engine().syncExchangeStops({ startup: true });
    expect(h.hl.stopsFor("ETH")).toHaveLength(1);
    const restarted = engine();
    await restarted.syncExchangeStops({ startup: true });
    await restarted.runCycle();
    expect(h.hl.stopsFor("ETH")).toHaveLength(1);
    expect(h.hl.stopsFor("ETH")[0].triggerPx).toBe(3_840);
  });

  it("keeps the stop distance when the exchange leverage changes", async () => {
    h.hl.setPosition("ETH", 0.0162, 4_000, { leverage: 5 });
    const trader = engine();
    await trader.runCycle();
    h.hl.setPosition("ETH", 0.0162, 4_000, { leverage: 2 });
    await trader.runCycle();
    expect(h.hl.stopsFor("ETH")).toMatchObject([{ triggerPx: 3_840 }]);
  });

  it("applies the software stop in the first hour and clears the leftover stop", async () => {
    const trader = engine();
    await trader.runCycle();
    h.hl.setPrice("ETH", 3_700);
    const report = await trader.runCycle();
    expect(report.exits).toMatchObject([{ exitReason: "stop-loss" }]);
    expect(h.hl.positions.size).toBe(0);
    expect(h.hl.stopsFor("ETH")).toEqual([]);
  });

  it("journals a stop that fired between cycles as a stop-loss with the real PnL", async () => {
    const trader = engine();
    await trader.runCycle();
    const [stop] = h.hl.stopsFor("ETH");
    h.hl.orders = [];
    h.hl.now = Date.now() + 1_000;
    h.hl.applyFill({ symbol: "ETH", isBuy: false, size: stop.size, px: 3_838, taker: true, cloid: stop.cloid });
    await trader.runCycle();
    expect(h.closes).toMatchObject([{ exitReason: "stop-loss", exitRationale: { pnlSource: "hl-close-fill" } }]);
  });

  it("closes the new position when its stop cannot be placed, and records why", async () => {
    h.hl.failNext("placeStop", 3);
    const report = await engine().runCycle();
    expect(report.entries).toHaveLength(1);
    expect(h.hl.positions.size).toBe(0);
    expect(h.closes).toMatchObject([{ exitReason: "protection-failed" }]);
  });

  it("opens nothing when open orders cannot be read", async () => {
    h.hl.failNext("readOpenOrders");
    const report = await engine().runCycle();
    expect(report.entries).toEqual([]);
    expect(h.orders).toEqual([]);
    expect(report.errors.join()).toContain("exchange-stops");
  });

  it("protects positions even when the live gate blocks trading", async () => {
    h.hl.accountValueUsd = 50; // under HYPERLIQUID_MIN_ACCOUNT_VALUE_USD
    h.hl.setPosition("ETH", 0.0162, 4_000);
    const report = await engine().runCycle();
    expect(report.errors.join()).toContain("live-gate");
    expect(h.hl.stopsFor("ETH")).toHaveLength(1);
  });

  it("does nothing in dry run", async () => {
    vi.stubEnv("TRADER_DRY_RUN", "true");
    h.hl.setPosition("ETH", 0.0162, 4_000);
    await engine().syncExchangeStops({ startup: true });
    expect(h.hl.calls).toEqual([]);
  });
});

describe("leverage cap and liquidation check", () => {
  it("caps the engine at 5x with the code defaults of 40x and 20x", async () => {
    vi.stubEnv("TRADER_MAX_LEVERAGE", "");
    vi.stubEnv("HYPERLIQUID_DEFAULT_LEVERAGE", "");
    h.hl.accountValueUsd = 100;
    vi.stubEnv("HYPERLIQUID_ENTRY_USD", "150");
    vi.stubEnv("TRADER_MAX_OPEN_POSITIONS", "5");
    await engine().runCycle();
    expect(h.orders.at(-1)).toMatchObject({ leverage: 8 }); // price-stop rule only
    h.orders = [];
    h.hl.setPosition("ETH", 0, 0);
    vi.stubEnv("TRADER_LEVERAGE_CAP_ENABLED", "true");
    storePath += ".2";
    await engine().runCycle();
    expect(h.orders.at(-1)).toMatchObject({ leverage: 5 });
  });

  it("rejects an entry whose liquidation is closer than twice the stop", async () => {
    vi.stubEnv("TRADER_LIQ_CHECK_ENABLED", "true");
    vi.stubEnv("TRADER_MAX_PORTFOLIO_USD", "50000");
    h.hl.addMarket("SOL", 200, { maxLeverage: 20 });
    h.hl.setPosition("SOL", 60, 200); // $12,000 on $1,000 of equity
    const report = await engine().runCycle();
    expect(report.entries).toEqual([]);
    expect(report.errors.join()).toContain("liquidation-distance");
    expect(h.orders).toEqual([]);
  });

  it("does not enter when the account cannot be read", async () => {
    vi.stubEnv("TRADER_LIQ_CHECK_ENABLED", "true");
    h.hl.failNext("readAccount");
    const report = await engine().runCycle();
    expect(report.entries).toEqual([]);
    expect(h.orders).toEqual([]);
  });

  it("closes the entry when Hyperliquid reports a liquidation price inside the limit", async () => {
    vi.stubEnv("TRADER_LIQ_CHECK_ENABLED", "true");
    vi.stubEnv("TRADER_EXCHANGE_STOPS", "on");
    h.hl.onCall = () => {
      const position = h.hl.positions.get("ETH");
      if (position) h.hl.positions.set("ETH", { ...position, liquidationPx: 3_750 });
    };
    await engine().runCycle();
    expect(h.hl.positions.size).toBe(0);
    expect(h.hl.stopsFor("ETH")).toEqual([]);
    expect(h.closes).toMatchObject([{ exitReason: "protection-failed" }]);
  });
});

describe("kill switch", () => {
  const key = `mainnet:0x${"22".repeat(20)}`;
  beforeEach(() => {
    vi.stubEnv("TRADER_KILL_SWITCH_ENABLED", "true");
    vi.stubEnv("HYPERLIQUID_ACCOUNT_ADDRESS", key.split(":")[1]);
  });

  it("a halt survives a restart, blocks entries and still lets exits run", async () => {
    await engine().runCycle();
    expect(h.orders).toHaveLength(1);
    h.hl.accountValueUsd = 960;
    h.hl.setPrice("ETH", 1_900); // past the 50% catastrophic-loss exit
    const halted = await engine().runCycle();
    expect(halted.errors.join()).toContain("kill-switch:halted (daily-loss)");
    expect(halted.exits).toHaveLength(1);

    vi.stubEnv("HYPERLIQUID_WATCH_MARKETS", "BTC");
    h.hl.accountValueUsd = 2_000;
    const restarted = await engine().runCycle();
    expect(restarted.entries).toEqual([]);
    expect(h.orders).toHaveLength(2); // the entry and the exit, nothing since
  });

  it("sees a halt made between the start of the cycle and the order", async () => {
    h.hl.onCall = (method) => {
      if (method === "spotUsdc") void h.risk.patch(key, { halted: true, haltKind: "manual" });
    };
    const report = await engine().runCycle();
    expect(report.errors.join()).toContain("entry blocked: halted (manual)");
    expect(h.orders).toEqual([]);
  });

  it("opens nothing while the database is down", async () => {
    h.risk.down = true;
    expect((await engine().runCycle()).entries).toEqual([]);
    expect(h.orders).toEqual([]);
  });

  it("keeps a loss-streak pause across a restart", async () => {
    await h.risk.patch(key, { breakerPauseUntilMs: Date.now() + 600_000 });
    const report = await engine().runCycle();
    expect(report.errors.join()).toContain("circuit-breaker");
    expect(h.orders).toEqual([]);
  });
});

describe("maker entries", () => {
  beforeEach(() => {
    vi.stubEnv("TRADER_ENTRY_MODE", "maker");
    vi.stubEnv("TRADER_EXCHANGE_STOPS", "on");
    vi.stubEnv("TRADER_RECORD_FILLS", "true");
  });

  it("records the entry under the cloid that filled, and each fill as maker or taker", async () => {
    h.hl.onCall = (method) => {
      if (method === "orderStatus" && h.hl.entryOrder) h.hl.fillEntry(1);
    };
    const [entry] = (await engine().runCycle()).entries;
    expect(entry.cloid).toBe(h.hl.fills[0].cloid);
    expect(entry.entryRationale?.execution).toMatchObject({ takerSize: 0 });
    expect(h.orders).toEqual([]);
    await engine().runCycle();
    expect([...h.risk.fills.values()]).toMatchObject([{ taker: false }]);
  });

  it("an unfilled entry is a skip: no error, no position", async () => {
    const report = await engine().runCycle();
    expect(report.skipped.join()).toContain("maker entry not filled");
    expect(report.errors).toEqual([]);
    expect(report.entries).toEqual([]);
    expect(await engine().listPositions()).toEqual([]);
  });
});

describe("TRADER_SIZING_FIXES_ENABLED", () => {
  const riskBudget = 200 * 0.25 * ((1.5 * 0.95 - 0.05) / 1.5); // equity × cold-start Kelly
  const notional = () => h.orders[0].notionalUsd as number;

  describe("Kelly", () => {
    beforeEach(() => {
      h.hl.accountValueUsd = 200;
      vi.stubEnv("HYPERLIQUID_ENTRY_USD", "9000");
      vi.stubEnv("TRADER_MAX_POSITION_USD", "9000");
      vi.stubEnv("TRADER_MAX_PORTFOLIO_USD", "9000");
      vi.stubEnv("TRADER_STOP_LOSS_PCT", "0.12");
    });

    it("off: divides by the margin loss, whatever the real stop is", async () => {
      await engine().runCycle();
      expect(notional() * 0.12).toBeCloseTo(riskBudget);
    });

    it("on, price stops: what the stop loses is the risk budget", async () => {
      vi.stubEnv("TRADER_SIZING_FIXES_ENABLED", "true");
      await engine().runCycle();
      expect(notional() * 0.04).toBeCloseTo(riskBudget);
    });

    it("on, leveraged stops: uses stopLossPct divided by the leverage of the order", async () => {
      vi.stubEnv("TRADER_SIZING_FIXES_ENABLED", "true");
      vi.stubEnv("TRADER_STOPS_MODE", "leveraged");
      await engine().runCycle();
      expect(h.orders[0].leverage).toBe(5);
      expect(notional() * (0.12 / 5)).toBeCloseTo(riskBudget);
    });

    it("still obeys the position cap", async () => {
      vi.stubEnv("TRADER_SIZING_FIXES_ENABLED", "true");
      vi.stubEnv("TRADER_MAX_POSITION_USD", "150");
      await engine().runCycle();
      expect(notional()).toBe(150);
    });
  });

  describe("conviction", () => {
    beforeEach(() => {
      vi.stubEnv("TRADER_CONVICTION_SYMBOLS", "ETH");
      vi.stubEnv("TRADER_MAX_POSITION_USD", "150");
    });

    it("off: ignores both caps", async () => {
      vi.stubEnv("TRADER_MAX_PORTFOLIO_USD", "100");
      await engine().runCycle();
      expect(notional()).toBe(5_000); // half of $1,000 at 10x
    });

    it("on: is held to the position cap", async () => {
      vi.stubEnv("TRADER_SIZING_FIXES_ENABLED", "true");
      await engine().runCycle();
      expect(notional()).toBe(150);
    });

    it("on: is refused when the portfolio cap is reached", async () => {
      vi.stubEnv("TRADER_SIZING_FIXES_ENABLED", "true");
      vi.stubEnv("TRADER_MAX_PORTFOLIO_USD", "100");
      const report = await engine().runCycle();
      expect(report.errors.join()).toContain("portfolio limit reached");
      expect(h.orders).toEqual([]);
    });
  });

  it("on: skips a market whose minimum order is above the position cap", async () => {
    vi.stubEnv("TRADER_SIZING_FIXES_ENABLED", "true");
    vi.stubEnv("TRADER_MAX_POSITION_USD", "5");
    const report = await engine().runCycle();
    expect(report.errors.join()).toContain("above the $5 position cap");
    expect(h.orders).toEqual([]);
  });
});

describe("lost env vars", () => {
  it("fall back to today's behaviour as a whole: dry run, every safeguard off", () => {
    for (const key of Object.keys(process.env)) {
      if (/^(TRADER|HYPERLIQUID|AGENT|PRIVATE)_/.test(key)) vi.stubEnv(key, undefined);
    }
    const config = getTraderConfig();
    expect(config.dryRun).toBe(true);
    expect(config.guards).toMatchObject({ exchangeStops: "off", leverageCap: null, killSwitch: false, entryMode: "taker", sizingFixes: false });
  });
});
