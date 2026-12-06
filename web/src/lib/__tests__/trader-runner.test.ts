import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Venue calls the engine's HL sync would make; mocked so no network is touched.
vi.mock("@/lib/trading/hyperliquid", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/trading/hyperliquid")>();
  return {
    ...actual,
    fetchHyperliquidLivePositionsSnapshot: vi.fn(),
    fetchRecentCloseFill: vi.fn(async () => null),
  };
});

import type { TraderRunnerConfig } from "@/lib/trading/config";
import { TraderEngine } from "@/lib/trading/engine";
import { fetchHyperliquidLivePositionsSnapshot } from "@/lib/trading/hyperliquid";
import { genericOrderLeverage } from "@/lib/trading/leverage";
import {
  __setRunnerReservationsForTest,
  computeRunnerReservations,
  emptyRunnerState,
  isRunnerManaged,
  isRunnerReserved,
  MemoryRunnerStore,
  TrendRunner,
  type RunnerExecutor,
  type RunnerMarketPort,
} from "@/lib/trading/runner";
import {
  breakoutSignal,
  catastropheHit,
  closedBars,
  initialTrail,
  pyramidAdd,
  ratchetTrail,
  RUNNER_BAR_MS,
  sizeRunnerEntry,
  trailExitOnClose,
  type RunnerBar,
} from "@/lib/trading/runner-strategy";
import type { Position, TraderCycleReport, TraderExecutionConfig } from "@/lib/trading/types";

/* ───────────────────────────── fixtures ───────────────────────────── */

const T0 = Date.UTC(2026, 0, 1);

/** n bars on a gentle trend with ±0.5% ranges; `drift` per bar as a fraction. */
function trendBars(n: number, start: number, drift: number, t0 = T0): RunnerBar[] {
  const bars: RunnerBar[] = [];
  let px = start;
  for (let i = 0; i < n; i++) {
    const o = px;
    const c = px * (1 + drift + (i % 2 === 0 ? 0.001 : -0.001));
    bars.push({ t: t0 + i * RUNNER_BAR_MS, o, h: Math.max(o, c) * 1.005, l: Math.min(o, c) * 0.995, c });
    px = c;
  }
  return bars;
}

function withBar(bars: RunnerBar[], close: number, hi = close * 1.002, lo?: number): RunnerBar[] {
  const prev = bars[bars.length - 1];
  return [...bars, { t: prev.t + RUNNER_BAR_MS, o: prev.c, h: Math.max(hi, close), l: lo ?? Math.min(prev.c, close) * 0.998, c: close }];
}

const baseRunnerConfig: TraderRunnerConfig = {
  enabled: true,
  dryRun: true,
  symbols: ["BTC"],
  atrMult: 3,
  catastropheAtr: 1,
  riskUsd: 8,
  leverage: 2,
  maxLeverage: 5,
  pyramid: false,
  maxNotionalUsd: 600,
  allowShorts: true,
  channelExitBars: 0,
  slippageBps: 50,
  storePath: "/tmp/unused-runner.json",
};

afterEach(() => __setRunnerReservationsForTest([]));

/* ───────────────────────────── breakout ───────────────────────────── */

describe("runner breakout rule", () => {
  // Rising 0.1%/bar: EMA50 > EMA200, and every new close sets a 20-bar high.
  const up = trendBars(260, 50_000, 0.001);

  it("goes long when the close breaks the prior 20-bar high in an uptrend", () => {
    const bars = withBar(up, up[up.length - 1].c * 1.02);
    const sig = breakoutSignal(bars);
    expect(sig?.side).toBe("long");
    expect(sig!.close).toBeGreaterThan(sig!.channel);
    expect(sig!.atr).toBeGreaterThan(0);
  });

  it("does nothing inside the channel", () => {
    const bars = withBar(up, up[up.length - 1].c * 0.99);
    expect(breakoutSignal(bars)).toBeNull();
  });

  it("needs the EMA trend filter to agree", () => {
    // Same breakout bar, but after a long decline (EMA50 < EMA200): no long.
    const down = trendBars(260, 80_000, -0.001);
    const spike = withBar(down, down[down.length - 1].c * 1.05);
    expect(breakoutSignal(spike)?.side).not.toBe("long");
  });

  it("goes short on a 20-bar low in a downtrend, unless shorts are off", () => {
    const down = trendBars(260, 80_000, -0.001);
    const bars = withBar(down, down[down.length - 1].c * 0.98);
    expect(breakoutSignal(bars)?.side).toBe("short");
    expect(breakoutSignal(bars, { allowShorts: false })).toBeNull();
  });

  it("waits for warmup", () => {
    const short = trendBars(150, 50_000, 0.001);
    expect(breakoutSignal(withBar(short, short[short.length - 1].c * 1.05))).toBeNull();
  });

  it("only uses bars that have closed", () => {
    const bars = trendBars(5, 100, 0);
    const now = bars[4].t + RUNNER_BAR_MS / 2; // bar 4 still forming
    expect(closedBars(bars, now).map((b) => b.t)).toEqual(bars.slice(0, 4).map((b) => b.t));
  });
});

/* ─────────────────────────── trailing stop ─────────────────────────── */

describe("runner ATR trailing stop", () => {
  it("starts ATR_MULT behind entry, catastrophe further out", () => {
    const s = initialTrail("long", 100, 2, 3, 1);
    expect(s.stop).toBe(94);
    expect(s.catastropheStop).toBe(92);
    const sh = initialTrail("short", 100, 2, 3, 1);
    expect(sh.stop).toBe(106);
    expect(sh.catastropheStop).toBe(108);
  });

  it("ratchets up from the high-water mark and never loosens (long)", () => {
    let s = initialTrail("long", 100, 2, 3, 1);
    s = ratchetTrail(s, { h: 110, l: 104 }, 2, 3, 1);
    expect(s.peak).toBe(110);
    expect(s.stop).toBe(104);
    expect(s.catastropheStop).toBe(102);
    // pullback, and ATR widens: the stop must not move down
    const after = ratchetTrail(s, { h: 106, l: 101 }, 4, 3, 1);
    expect(after.stop).toBe(104);
    expect(after.catastropheStop).toBe(102);
    expect(after.peak).toBe(110);
  });

  it("ratchets down from the low-water mark (short)", () => {
    let s = initialTrail("short", 100, 2, 3, 1);
    s = ratchetTrail(s, { h: 96, l: 90 }, 2, 3, 1);
    expect(s.peak).toBe(90);
    expect(s.stop).toBe(96);
    const after = ratchetTrail(s, { h: 99, l: 94 }, 2, 3, 1);
    expect(after.stop).toBe(96);
  });

  it("exits only when a 4h bar CLOSES through the trail", () => {
    const s = { side: "long" as const, peak: 110, stop: 104, catastropheStop: 102 };
    expect(trailExitOnClose(s, { c: 104.5 })).toBeNull();
    expect(trailExitOnClose(s, { c: 104 })).toBe("trail");
    expect(trailExitOnClose(s, { c: 105 }, 106)).toBe("channel");
    const sh = { side: "short" as const, peak: 90, stop: 96, catastropheStop: 98 };
    expect(trailExitOnClose(sh, { c: 95 })).toBeNull();
    expect(trailExitOnClose(sh, { c: 96.1 })).toBe("trail");
  });

  it("catastrophe stop fires on the live price", () => {
    expect(catastropheHit({ side: "long", catastropheStop: 92 }, 92.5)).toBe(false);
    expect(catastropheHit({ side: "long", catastropheStop: 92 }, 91.9)).toBe(true);
    expect(catastropheHit({ side: "short", catastropheStop: 108 }, 108.1)).toBe(true);
    expect(catastropheHit({ side: "long", catastropheStop: 92 }, 0)).toBe(false);
  });
});

/* ─────────────────────────── sizing / leverage ─────────────────────────── */

describe("runner sizing and leverage clamp", () => {
  const clamp = (requested: number, stopPricePct: number) =>
    genericOrderLeverage({ requested, configMax: 5, marketMax: 40, stopPricePct });

  it("sizes so a trail hit from entry loses RISK_USD", () => {
    // BTC $100k, ATR $1,500 → trail 3 ATR = 4.5%
    const s = sizeRunnerEntry({
      price: 100_000, atr: 1_500, atrMult: 3, catastropheAtr: 1,
      riskUsd: 8, maxNotionalUsd: 600, requestedLeverage: 2, clampLeverage: clamp,
    })!;
    expect(s.trailPct).toBeCloseTo(0.045, 6);
    expect(s.notionalUsd).toBeCloseTo(177.78, 2);
    expect(s.riskAtTrailUsd).toBeCloseTo(8, 6);
    expect(s.riskAtCatastropheUsd).toBeCloseTo(10.667, 3);
    expect(s.leverage).toBe(2);
    expect(s.marginUsd).toBeCloseTo(88.89, 2);
  });

  it("clamps leverage so the catastrophe stop sits inside liquidation", () => {
    // catastrophe 4 ATR = 6% → genericOrderLeverage allows floor(1/(3*0.06)) = 5
    const s = sizeRunnerEntry({
      price: 100_000, atr: 1_500, atrMult: 3, catastropheAtr: 1,
      riskUsd: 8, maxNotionalUsd: 600, requestedLeverage: 40, clampLeverage: clamp,
    })!;
    expect(s.leverage).toBe(5);
    // a wide 4h ATR (3% → 12% catastrophe) forces 2x even if 5x is requested
    const wide = sizeRunnerEntry({
      price: 100_000, atr: 3_000, atrMult: 3, catastropheAtr: 1,
      riskUsd: 8, maxNotionalUsd: 600, requestedLeverage: 5,
      clampLeverage: (r, pct) => genericOrderLeverage({ requested: r, configMax: 50, marketMax: 40, stopPricePct: pct }),
    })!;
    expect(wide.leverage).toBe(2);
  });

  it("caps notional at MAX_NOTIONAL and refuses dust", () => {
    const capped = sizeRunnerEntry({
      price: 100_000, atr: 100, atrMult: 3, catastropheAtr: 1,
      riskUsd: 8, maxNotionalUsd: 600, requestedLeverage: 2, clampLeverage: clamp,
    })!;
    expect(capped.notionalUsd).toBe(600);
    expect(capped.cappedByMaxNotional).toBe(true);
    expect(capped.riskAtTrailUsd).toBeLessThan(8);
    expect(
      sizeRunnerEntry({
        price: 100_000, atr: 10_000, atrMult: 3, catastropheAtr: 1,
        riskUsd: 2, maxNotionalUsd: 600, requestedLeverage: 2, clampLeverage: clamp,
      }),
    ).toBeNull();
  });

  it("pyramid adds a unit every 1.5 ATR, tightens the stop, respects the cap", () => {
    const base = {
      side: "long" as const, atr: 1_000, lastFill: 100_000, adds: 0, currentStop: 97_000,
      unitNotionalUsd: 200, totalNotionalUsd: 200, maxNotionalUsd: 600,
    };
    expect(pyramidAdd({ ...base, close: 101_400 })).toBeNull();
    const add = pyramidAdd({ ...base, close: 101_500 })!;
    expect(add.notionalUsd).toBe(200);
    expect(add.stop).toBe(99_000); // 2.5 ATR behind the close
    expect(pyramidAdd({ ...base, close: 101_500, totalNotionalUsd: 500 })!.notionalUsd).toBe(100);
    expect(pyramidAdd({ ...base, close: 101_500, totalNotionalUsd: 595 })).toBeNull();
    expect(pyramidAdd({ ...base, close: 101_500, adds: 3 })).toBeNull();
  });
});

/* ───────────────────────────── runner cycle ───────────────────────────── */

function fakeMarket(getBars: () => RunnerBar[], getMid: () => number): RunnerMarketPort {
  return { fetchBars: vi.fn(async () => getBars()), midPrice: vi.fn(async () => getMid()) };
}

function paperExec(getMid: () => number): RunnerExecutor {
  return {
    paper: true,
    venuePosition: async () => null,
    open: vi.fn(async (_s, _side, notionalUsd) => ({ price: getMid(), size: notionalUsd / getMid(), notionalUsd })),
    close: vi.fn(async (_s, _side, size) => ({ price: getMid(), size, notionalUsd: size * getMid() })),
  };
}

describe("TrendRunner cycle (paper)", () => {
  it("enters on a breakout, is cheap until the next bar, and exits on a close through the trail", async () => {
    const up = trendBars(260, 50_000, 0.001);
    let bars = withBar(up, up[up.length - 1].c * 1.02);
    let mid = bars[bars.length - 1].c;
    let now = bars[bars.length - 1].t + RUNNER_BAR_MS + 60_000; // just after the breakout bar closed
    const market = fakeMarket(() => bars, () => mid);
    const exec = paperExec(() => mid);
    const store = new MemoryRunnerStore();
    const runner = new TrendRunner(baseRunnerConfig, {
      market, paperExecutor: exec, liveExecutor: null, store,
      clampLeverage: (_s, r) => r, now: () => now, log: () => {},
    });

    const r1 = await runner.runCycle();
    expect(r1.symbols[0].action).toBe("entry");
    const pos = { ...runner.getState().slots.BTC.position! };
    expect(pos.paper).toBe(true);
    expect(pos.id.startsWith("runner:BTC:")).toBe(true);
    expect(pos.signalSource).toBe("runner");
    expect(pos.notionalUsd * ((pos.entryPrice - pos.stop) / pos.entryPrice)).toBeCloseTo(8, 6);
    // paper never reserves the coin
    expect(isRunnerReserved("BTC")).toBe(false);
    expect(store.state.slots.BTC.position?.id).toBe(pos.id);

    // Same bar: no candle fetch, nothing happens.
    now += 60_000;
    const fetches = (market.fetchBars as ReturnType<typeof vi.fn>).mock.calls.length;
    const r2 = await runner.runCycle();
    expect(r2.symbols[0]).toMatchObject({ action: "none", detail: "no new 4h bar" });
    expect((market.fetchBars as ReturnType<typeof vi.fn>).mock.calls.length).toBe(fetches);

    // A big up bar ratchets the trail; still holding, no TP.
    bars = withBar(bars, pos.entryPrice * 1.08, pos.entryPrice * 1.09);
    mid = bars[bars.length - 1].c;
    now += RUNNER_BAR_MS;
    const r3 = await runner.runCycle();
    expect(r3.symbols[0].action).toBe("trail");
    const stopAfter = runner.getState().slots.BTC.position!.stop;
    expect(stopAfter).toBeGreaterThan(pos.stop);

    // A bar that closes below the trail exits.
    bars = withBar(bars, stopAfter * 0.995, stopAfter * 1.01, stopAfter * 0.99);
    mid = bars[bars.length - 1].c;
    now += RUNNER_BAR_MS;
    const r4 = await runner.runCycle();
    expect(r4.symbols[0]).toMatchObject({ action: "exit", detail: "trail" });
    const state = runner.getState();
    expect(state.slots.BTC.position).toBeNull();
    expect(state.closed).toHaveLength(1);
    expect(state.closed[0].pnlUsd).toBeGreaterThan(0);
    expect(state.events.map((e) => e.kind)).toEqual(["entry", "trail", "exit"]);
  });

  it("catastrophe stop exits intrabar without waiting for the bar", async () => {
    const up = trendBars(260, 50_000, 0.001);
    const bars = withBar(up, up[up.length - 1].c * 1.02);
    let mid = bars[bars.length - 1].c;
    let now = bars[bars.length - 1].t + RUNNER_BAR_MS + 60_000;
    const runner = new TrendRunner(baseRunnerConfig, {
      market: fakeMarket(() => bars, () => mid), paperExecutor: paperExec(() => mid), liveExecutor: null,
      store: new MemoryRunnerStore(), clampLeverage: (_s, r) => r, now: () => now, log: () => {},
    });
    await runner.runCycle();
    const pos = runner.getState().slots.BTC.position!;
    mid = pos.catastropheStop * 0.999;
    now += 60_000;
    const r = await runner.runCycle();
    expect(r.symbols[0]).toMatchObject({ action: "exit", detail: "catastrophe" });
    expect(runner.getState().closed[0].pnlUsd).toBeLessThan(0);
  });

  it("an error in the runner is reported, never thrown", async () => {
    const runner = new TrendRunner(baseRunnerConfig, {
      market: { fetchBars: async () => { throw new Error("HL down"); }, midPrice: async () => null },
      paperExecutor: paperExec(() => 1), liveExecutor: null, store: new MemoryRunnerStore(),
      clampLeverage: (_s, r) => r, log: () => {},
    });
    const r = await runner.runCycle();
    expect(r.symbols[0].action).toBe("error");
    expect(r.errors[0]).toContain("HL down");
  });
});

describe("TrendRunner live safety", () => {
  const up = trendBars(260, 50_000, 0.001);
  const bars = withBar(up, up[up.length - 1].c * 1.02);
  const mid = bars[bars.length - 1].c;
  const now = bars[bars.length - 1].t + RUNNER_BAR_MS + 60_000;
  const liveConfig = { ...baseRunnerConfig, dryRun: false };

  function liveExec(venue: Awaited<ReturnType<RunnerExecutor["venuePosition"]>>, openImpl?: RunnerExecutor["open"]): RunnerExecutor {
    return {
      paper: false,
      venuePosition: vi.fn(async () => venue),
      open: vi.fn(openImpl ?? (async (_s, _side, n) => ({ price: mid, size: n / mid, notionalUsd: n, cloid: "0xabc" }))),
      close: vi.fn(async (_s, _side, size) => ({ price: mid, size, notionalUsd: size * mid })),
    };
  }

  it("never stacks onto a coin the venue already holds (engine/scalper/manual)", async () => {
    const exec = liveExec({ side: "long", size: 0.001, entryPrice: 90_000 });
    const runner = new TrendRunner(liveConfig, {
      market: fakeMarket(() => bars, () => mid), paperExecutor: paperExec(() => mid), liveExecutor: exec,
      store: new MemoryRunnerStore(), clampLeverage: (_s, r) => r, now: () => now, log: () => {},
    });
    const r = await runner.runCycle();
    expect(r.symbols[0]).toMatchObject({ action: "skip", detail: "coin busy on venue" });
    expect(exec.open).not.toHaveBeenCalled();
    expect(isRunnerReserved("BTC")).toBe(false);
  });

  it("a live entry reserves the coin; a failed order keeps it reserved for reconcile", async () => {
    const ok = liveExec(null);
    const store = new MemoryRunnerStore();
    const journal = { open: vi.fn(async () => {}), close: vi.fn(async () => {}) };
    const runner = new TrendRunner(liveConfig, {
      market: fakeMarket(() => bars, () => mid), paperExecutor: paperExec(() => mid), liveExecutor: ok,
      store, journal, clampLeverage: (_s, r) => r, now: () => now, log: () => {},
    });
    const r = await runner.runCycle();
    expect(r.symbols[0].action).toBe("entry");
    expect(isRunnerReserved("BTC")).toBe(true);
    expect(journal.open).toHaveBeenCalledTimes(1);

    __setRunnerReservationsForTest([]);
    const failing = liveExec(null, async () => { throw new Error("HL rejected"); });
    const store2 = new MemoryRunnerStore();
    const runner2 = new TrendRunner(liveConfig, {
      market: fakeMarket(() => bars, () => mid), paperExecutor: paperExec(() => mid), liveExecutor: failing,
      store: store2, clampLeverage: (_s, r) => r, now: () => now, log: () => {},
    });
    const r2 = await runner2.runCycle();
    expect(r2.symbols[0].action).toBe("error");
    expect(store2.state.slots.BTC.pendingSince).not.toBeNull();
    expect(isRunnerReserved("BTC")).toBe(true);
  });

  it("reserves every runner symbol if the state cannot be read in live mode", () => {
    expect([...computeRunnerReservations(emptyRunnerState(), false, liveConfig)]).toEqual(["BTC"]);
    expect([...computeRunnerReservations(emptyRunnerState(), false, baseRunnerConfig)]).toEqual([]);
    const s = emptyRunnerState();
    s.slots.BTC = { symbol: "BTC", lastBarTime: null, pendingSince: null, position: { paper: true } as never };
    expect([...computeRunnerReservations(s, true, liveConfig)]).toEqual([]);
    s.slots.BTC.position = { paper: false } as never;
    expect([...computeRunnerReservations(s, true, liveConfig)]).toEqual(["BTC"]);
  });
});

/* ───────────────── normal engine keeps its hands off ───────────────── */

describe("normal engine ignores runner positions", () => {
  it("isRunnerManaged: tags, id prefix and reserved coins", () => {
    const reserved = new Set(["BTC"]);
    expect(isRunnerManaged({ id: "runner:BTC:1" }, new Set())).toBe(true);
    expect(isRunnerManaged({ id: "x", signalSource: "runner" }, new Set())).toBe(true);
    expect(isRunnerManaged({ id: "hl:BTC:0", marketSymbol: "BTC" }, reserved)).toBe(true);
    expect(isRunnerManaged({ id: "hl:ETH:1", marketSymbol: "ETH" }, reserved)).toBe(false);
    expect(isRunnerManaged({ id: "hl:BTC:0", marketSymbol: "BTC" }, new Set())).toBe(false);
  });

  let storePath: string;
  beforeEach(() => {
    storePath = join(mkdtempSync(join(tmpdir(), "runner-engine-")), "positions.json");
  });

  function engineConfig(): TraderExecutionConfig {
    return {
      executionVenue: "hyperliquid-perp",
      dryRun: true,
      privateKey: `0x${"11".repeat(32)}`,
      rpcUrl: "http://127.0.0.1:1",
      positionStorePath: storePath,
      quoteTokens: { USDC: "0x0000000000000000000000000000000000000001" },
      quoteTokenDecimals: { USDC: 6 },
      hyperliquid: { defaultLeverage: 3, builderDexes: [], accountAddress: "0x0000000000000000000000000000000000000002" },
      risk: {
        maxHoldMs: 60_000,
        stopLossPct: 0.05,
        takeProfitPct: 0.1,
        trailingStopPct: 0.03,
        trailingStopActivationPct: 0.02,
      },
    } as unknown as TraderExecutionConfig;
  }

  function pos(id: string, symbol: string, extra: Partial<Position> = {}): Position {
    return {
      id,
      venue: "hyperliquid-perp",
      tokenAddress: "0x0000000000000000000000000000000000000001",
      tokenDecimals: 5,
      quoteTokenAddress: "0x0000000000000000000000000000000000000001",
      quoteSymbol: "USD",
      quoteTokenDecimals: 6,
      dex: "uniswap-v3",
      direction: "long",
      marketSymbol: symbol,
      leverage: 2,
      entryPriceUsd: 100,
      quantityTokenRaw: "100000",
      quoteSpentRaw: "100000000",
      entryNotionalUsd: 100,
      stopLossPct: 0.05,
      takeProfitPct: 0.1,
      openedAt: Date.now() - 30 * 86_400_000, // far past max hold
      status: "open",
      ...extra,
    };
  }

  function emptyReport(): TraderCycleReport {
    return {
      startedAt: Date.now(), finishedAt: Date.now(), dryRun: true, executionVenue: "hyperliquid-perp",
      scannerCandidates: 0, openPositions: 0, entries: [], exits: [], skipped: [], errors: [],
    };
  }

  async function engineWith(positions: Position[]) {
    const engine = new TraderEngine(engineConfig());
    const internals = engine as unknown as {
      initPromise: Promise<void>;
      store: { upsert(p: Position): Promise<void>; getOpen(): Position[] };
      evaluateOpenPositions(r: TraderCycleReport, s?: unknown[]): Promise<void>;
      getHyperliquidOpenPositionsFromVenue(): Promise<Position[]>;
    };
    await internals.initPromise;
    for (const p of positions) await internals.store.upsert(p);
    // Instance properties shadow the private prototype methods.
    const closeSpy = vi.fn(async (p: Position) => ({ ...p, status: "closed" as const }));
    const priceSpy = vi.fn<(p: Position) => Promise<number>>(async () => 50);
    Object.assign(engine as unknown as Record<string, unknown>, {
      closePosition: closeSpy,
      resolvePositionPriceUsd: priceSpy,
    });
    return { engine, internals, closeSpy, priceSpy };
  }

  it("no exit path (max-hold, stops, trail, reversal, TP, dynamic TP) touches a runner position", async () => {
    __setRunnerReservationsForTest(["BTC"]);
    const { internals, closeSpy, priceSpy } = await engineWith([
      pos("runner:BTC:1", "BTC", { signalSource: "runner" }),
      pos("hl:BTC:0", "BTC"), // stray record on a reserved coin
      pos("hl:ETH:1", "ETH"),
    ]);
    // Old positions hit max-hold; then fresh positions with a crash hit stops.
    await internals.evaluateOpenPositions(emptyReport(), []);
    const touched = () => [
      ...closeSpy.mock.calls.map((c) => c[0].id),
      ...priceSpy.mock.calls.map((c) => c[0].id),
    ];
    expect(touched()).toContain("hl:ETH:1");
    expect(touched()).not.toContain("runner:BTC:1");
    expect(touched()).not.toContain("hl:BTC:0");

    closeSpy.mockClear();
    priceSpy.mockClear();
    const young = { openedAt: Date.now() - 1_000 };
    await internals.store.upsert(pos("runner:BTC:2", "BTC", { ...young, signalSource: "runner" }));
    await internals.store.upsert(pos("hl:SOL:2", "SOL", young));
    await internals.evaluateOpenPositions(emptyReport(), [
      { symbol: "BTC", direction: "bearish", score: -0.95 },
      { symbol: "SOL", direction: "bearish", score: -0.95 },
    ]);
    expect(touched()).toContain("hl:SOL:2");
    expect(touched().some((id) => id.startsWith("runner:") || id === "hl:BTC:0")).toBe(false);
  });

  it("HL sync neither adopts a runner coin nor sweeps a runner record as 'disappeared'", async () => {
    __setRunnerReservationsForTest(["BTC"]);
    const live = (symbol: string, marketId: number) => ({
      symbol, marketId, szDecimals: 5, size: "0.002", isShort: false, entryPriceUsd: 100_000,
      positionValueUsd: 200, unrealizedPnlUsd: 1, leverage: 2,
    });
    vi.mocked(fetchHyperliquidLivePositionsSnapshot).mockResolvedValue({
      positions: [live("BTC", 0), live("ETH", 1)],
      failedDexes: [],
    });
    const { internals } = await engineWith([pos("runner:BTC:9", "BTC", { signalSource: "runner" })]);
    const adopted = await internals.getHyperliquidOpenPositionsFromVenue();
    expect(adopted.map((p) => p.marketSymbol)).toEqual(["ETH"]);
    const open = internals.store.getOpen().map((p) => p.id).sort();
    expect(open).toEqual(["hl:ETH:1", "runner:BTC:9"]);

    // once the runner releases BTC, the engine sees it again
    __setRunnerReservationsForTest([]);
    const after = await internals.getHyperliquidOpenPositionsFromVenue();
    expect(after.map((p) => p.marketSymbol).sort()).toEqual(["BTC", "ETH"]);
  });
});
