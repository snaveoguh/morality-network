import { describe, expect, it } from "vitest";
import { buildWorld, planTrade, simulate, type Entry, type Feed } from "../../../scripts/rules-paper/account";
import { FundingBook, StructureBook, toBars } from "../../../scripts/rules-paper/data";
import {
  LIVE, LIVE_SETTINGS, liquidationPrice, openPosition, planPartial, safeLeverage, stepPosition,
  structureStopPct, type Bar, type Position, type Rules, type Settings, type Side,
} from "../../../scripts/rules-paper/engine";

/* Every expected number below was worked out by hand from the inputs. */

const H = 3_600_000;
const FEES = { taker: 0.00045, maker: 0.00015 };
const FLAT = { atr: 1, swingLow: null, swingHigh: null };
/** no slippage, so the arithmetic is exact */
const CFG: Settings = { ...LIVE_SETTINGS, slippage: 0, stopSlippage: 0 };
const EXCH: Rules = { ...LIVE, exchangeStop: true };
const RUN: Rules = { ...LIVE, exchangeStop: true, runner: true };

const pos = (over: Partial<Parameters<typeof openPosition>[0]> = {}): Position =>
  openPosition({
    market: "BTC", side: "long", t: 0, price: 100, notional: 100, leverage: 5, marketMax: 40,
    stopPct: 0.04, fees: FEES, maker: false, slippage: 0, ...over,
  });
const bar = (hour: number, o: number, h: number, l: number, c: number): Bar => ({ t: hour * H, dur: H, o, h, l, c });
const step = (p: Position, b: Bar, rules: Rules = LIVE, cfg: Settings = CFG, funding = 0, st = FLAT) =>
  stepPosition(p, b, rules, cfg, st, funding);

describe("fees and slippage", () => {
  it("charges taker both ways on the traded value", () => {
    const p = pos();
    expect(p.cash).toBeCloseTo(-0.045, 10); // 100 × 4.5 bps
    step(p, bar(1, 97, 97, 95, 96)); // 4% stop at 96
    expect(p.exitPrice).toBe(96);
    // −4.00 price − 0.045 in − 96 × 4.5 bps out
    expect(p.cash).toBeCloseTo(-4 - 0.045 - 0.0432, 10);
  });

  it("moves market fills against us and leaves maker fills at the level", () => {
    expect(pos({ slippage: 0.0002 }).entry).toBeCloseTo(100.02, 10);
    expect(pos({ slippage: 0.0002, side: "short" }).entry).toBeCloseTo(99.98, 10);
    const m = pos({ slippage: 0.0002, maker: true });
    expect(m.entry).toBe(100);
    expect(m.cash).toBeCloseTo(-0.015, 10);
  });

  it("charges longs positive funding and pays shorts", () => {
    const long = pos();
    const short = pos({ side: "short" });
    step(long, bar(1, 100, 101, 99, 100), LIVE, CFG, 0.0001);
    step(short, bar(1, 100, 101, 99, 100), LIVE, CFG, 0.0001);
    expect(long.funding).toBeCloseTo(0.01, 10);
    expect(short.funding).toBeCloseTo(-0.01, 10);
  });
});

describe("stops", () => {
  it("fills a gap at the open, not at the trigger", () => {
    const p = pos();
    step(p, bar(1, 94, 95, 93, 94));
    expect(p.exitPrice).toBe(94);
  });

  it("adds stop slippage below the trigger for a long, above for a short", () => {
    const cfg = { ...CFG, stopSlippage: 0.001 };
    const l = pos();
    step(l, bar(1, 97, 97, 95, 96), LIVE, cfg);
    expect(l.exitPrice).toBeCloseTo(96 * 0.999, 10);
    const s = pos({ side: "short" });
    step(s, bar(1, 103, 105, 103, 104), LIVE, cfg);
    expect(s.exitPrice).toBeCloseTo(104 * 1.001, 10);
  });

  it("live bot: the first hour has no stop, then the stop fills at the next price", () => {
    const p = pos();
    expect(step(p, bar(0, 100, 100, 93, 94))).toBe(false); // −7% inside the hour: held
    expect(step(p, bar(1, 94, 95, 93, 95))).toBe(true);
    expect(p.exitPrice).toBe(94); // 2 points worse than the 96 trigger
  });

  it("exchange stop: fires inside the first hour at the trigger", () => {
    const p = pos();
    expect(step(p, bar(0, 100, 100, 93, 94), EXCH)).toBe(true);
    expect(p.exitPrice).toBe(96);
  });

  it("live bot: −50% of margin closes even in the first hour (−10% at 5x)", () => {
    const p = pos();
    expect(step(p, bar(0, 100, 100, 89, 92))).toBe(true);
    expect(p.exit).toBe("catastrophic");
    expect(p.exitPrice).toBe(90);
  });

  it("takes the stop when one bar touches both stop and target", () => {
    const p = pos();
    step(p, bar(1, 100, 120, 95, 118));
    expect(p.exit).toBe("stop");
    expect(p.exitPrice).toBe(96);
  });
});

describe("live trail, as coded", () => {
  it("does not fire from a 3% peak: 2% below it is under the 2.5% activation", () => {
    const p = pos();
    step(p, bar(1, 100, 103, 100, 103));
    expect(step(p, bar(2, 103, 103, 99, 99))).toBe(false);
    expect(p.trail).toBeNull();
  });

  it("the same path fires at 100.94 if the trail stays armed as described", () => {
    const cfg = { ...CFG, latchedTrail: true };
    const p = pos();
    step(p, bar(1, 100, 103, 100, 103), LIVE, cfg);
    expect(step(p, bar(2, 103, 103, 99, 99), LIVE, cfg)).toBe(true);
    expect(p.exitPrice).toBeCloseTo(103 * 0.98, 10);
  });

  it("fires 2% under a 6% peak", () => {
    const p = pos();
    step(p, bar(1, 100, 106, 100, 106));
    expect(step(p, bar(2, 106, 106, 103, 103))).toBe(true);
    expect(p.exit).toBe("trail");
    expect(p.exitPrice).toBeCloseTo(103.88, 10); // 106 × 0.98
  });
});

describe("partial exits", () => {
  it("checks slice and remainder against the $10 minimum", () => {
    expect(planPartial(1, 0.25, 70, 10)).toBe("partial"); // 17.5 / 52.5
    expect(planPartial(1, 0.25, 39, 10)).toBe("skip"); // 9.75 / 29.25
    expect(planPartial(1, 0.25, 12, 10)).toBe("full"); // 9.00 left
  });

  it("live take-profit keeps selling quarters until a slice is under $10", () => {
    const p = pos({ notional: 65 });
    step(p, bar(1, 107, 108.5, 107, 108.4));
    // value at 108: 70.2 → 17.55 sold → 52.65 → 13.16 sold → 39.49, next slice 9.87
    expect(p.qty / p.qty0).toBeCloseTo(0.75 * 0.75, 10);
    expect(p.fills).toBe(3);
  });

  it("runner: half off at 1R as maker, then breakeven + 0.10% on the rest", () => {
    const p = pos();
    expect(step(p, bar(0, 100, 104.5, 100, 104.4), RUN)).toBe(false);
    expect(p.qty).toBeCloseTo(0.5, 10);
    // half × 4 points − 0.045 in − 52 × 1.5 bps out
    expect(p.cash).toBeCloseTo(2 - 0.045 - 0.0078, 10);
    expect(p.stop).toBeCloseTo(100.1, 10);
    const wide = { atr: 10, swingLow: null, swingHigh: null };
    const q = pos();
    step(q, bar(0, 100, 104.5, 100, 104.4), RUN, CFG, 0, wide);
    expect(step(q, bar(1, 104, 104, 99, 99), RUN, CFG, 0, wide)).toBe(true);
    expect(q.exit).toBe("breakeven");
    expect(q.exitPrice).toBeCloseTo(100.1, 10);
  });

  it("runner: trails 3 ATR under the high, or a tighter swing, and never loosens", () => {
    const p = pos();
    step(p, bar(0, 100, 106, 100, 105.9), RUN); // ATR 1 → 106 − 3
    expect(p.trail).toBeCloseTo(103, 10);
    step(p, bar(1, 105.9, 106, 105, 105.8), RUN, CFG, 0, { atr: 3, swingLow: null, swingHigh: null });
    expect(p.trail).toBeCloseTo(103, 10);
    step(p, bar(2, 105.8, 106, 105, 105.8), RUN, CFG, 0, { atr: 1, swingLow: 104, swingHigh: null } as never);
    expect(p.trail).toBeCloseTo(104 * 0.998, 10);
  });

  it("runner: a maker target needs price to go through it, not just touch", () => {
    const p = pos();
    step(p, bar(0, 100, 104, 100, 104), RUN);
    expect(p.qty).toBe(p.qty0);
  });

  it("runner: a second quarter goes at 2.5R", () => {
    const p = pos();
    step(p, bar(0, 100, 110.5, 100, 110.4), RUN);
    expect(p.qty).toBeCloseTo(0.25, 10);
  });
});

describe("leverage and liquidation", () => {
  it("puts liquidation where Hyperliquid does", () => {
    // 5x long, 40x market: 100 × 0.8 / (1 − 1/80)
    expect(liquidationPrice("long", 100, 5, 40)).toBeCloseTo(81.0127, 3);
    expect(liquidationPrice("short", 100, 5, 40)).toBeCloseTo(118.5185, 3);
    // 5x on a 5x market leaves only half of 1/leverage: 80 / 0.9
    expect(liquidationPrice("long", 100, 5, 5)).toBeCloseTo(88.8889, 3);
  });

  it("does not change the loss on a fixed position size until liquidation comes first", () => {
    const cfg = { ...CFG, marginMode: "isolated" as const };
    const run = (leverage: number) => {
      const p = pos({ leverage });
      step(p, bar(1, 99, 99, 95.5, 96), LIVE, cfg);
      return p;
    };
    const at = [3, 5, 10, 15].map((x) => run(x).cash);
    for (const x of at) expect(x).toBeCloseTo(-4 - 0.045 - 0.0432, 10);
    // at 20x liquidation is already 96.20, just ahead of the stop
    expect(run(20).exit).toBe("liquidation");
    const p40 = run(40); // liquidation at 98.73, before the 96 stop
    expect(p40.exit).toBe("liquidation");
    expect(p40.cash).toBeCloseTo(-2.5 - 0.045, 10); // the posted margin, 100 / 40
  });

  it("liquidates when price opens past both stop and liquidation", () => {
    const p = pos({ leverage: 10, marketMax: 40 }); // liquidation at 91.14
    step(p, bar(1, 90, 91, 89, 90), LIVE, { ...CFG, marginMode: "isolated" });
    expect(p.exit).toBe("liquidation");
  });

  it("caps leverage from the stop", () => {
    expect(safeLeverage(0.04, 2)).toBe(6); // PR 36 table
    expect(safeLeverage(0.07, 2)).toBe(3);
    expect(safeLeverage(0.04, 1.5)).toBe(8); // leverage.ts today
  });
});

describe("rule 2: size from the stop", () => {
  const RISK: Rules = { ...LIVE, riskSizing: true };
  it("reproduces the PR 36 worked example", () => {
    const cfg = { ...CFG, positionUsd: 1000 };
    // 2 × ATR 2 = 4% stop, $1,000 account, 0.5% risk → $125 at 5x
    expect(planTrade(RISK, cfg, 1000, "BTC", "long", 100, { atr: 2, swingLow: null, swingHigh: null }))
      .toEqual({ notional: 125, stopPct: 0.04, leverage: 5 });
  });

  it("uses the further of swing and ATR, floors at 2.5%, skips past 7%", () => {
    const st = (atr: number, swingLow: number | null) => ({ atr, swingLow, swingHigh: null });
    expect(structureStopPct("long", 100, st(0.5, null))).toBe(0.025);
    expect(structureStopPct("long", 100, st(1.5, 95))).toBeCloseTo(1 - 0.95 * 0.998, 10);
    expect(structureStopPct("long", 100, st(1.5, 101))).toBeCloseTo(0.03, 10); // broken swing ignored
    expect(structureStopPct("long", 100, st(4, null))).toBeNull();
  });

  it("at $50 lifts the order to $10 only while that risks 1% or less", () => {
    const at = (atr: number) => planTrade(RISK, CFG, 50, "BTC", "long", 100, { atr, swingLow: null, swingHigh: null });
    expect(at(2)).toMatchObject({ notional: 10 }); // 4% of $10 = $0.40 ≤ $0.50
    expect(at(3)).toBe("under-minimum"); // 6% of $10 = $0.60
  });
});

/* ── account ── */

const flatFeed = (prices: number[][], from = 0): Feed => {
  const rows = prices.map(([o, h, l, c], i) => [from + i * H, o, h, l, c, 1]);
  const history = Array.from({ length: 40 }, (_, i) => [from - (40 - i) * H, 100, 100.5, 99.5, 100, 1]);
  return {
    segments: [toBars(rows, H)], structure: new StructureBook(toBars([...history, ...rows], H)),
    funding: new FundingBook([]), fees: FEES,
  };
};
const START = 20_000 * 86_400_000 + 4 * 86_400_000; // some midnight UTC, mid-week
const runSim = (feeds: Record<string, Feed>, entries: Entry[], rules: Rules, bars: number, cfg = CFG, startEquity = 300) => {
  const map = new Map(Object.entries(feeds));
  return simulate({ world: buildWorld(map, START, START + bars * H), entries, rules, cfg, startEquity, liveBrakes: false });
};
const long = (market: string, h: number): Entry => ({ t: START + h * H, market, side: "long" as Side });

describe("account", () => {
  const still = Array.from({ length: 30 }, () => [100, 100.2, 99.8, 100]);
  const drop = [[100, 100, 100, 100], [100, 100, 95, 95], ...Array.from({ length: 28 }, () => [95, 95.1, 94.9, 95])];

  it("cash adds up to the trades", () => {
    const r = runSim({ BTC: flatFeed(drop, START) }, [long("BTC", 0)], LIVE, 30);
    expect(r.trades).toHaveLength(1);
    expect(r.end).toBeCloseTo(300 + r.trades[0].cash, 10);
    // $65: −4% − 4.5 bps in − 4.5 bps on 96%
    expect(r.trades[0].cash).toBeCloseTo(65 * (-0.04 - 0.00045 - 0.96 * 0.00045), 10);
  });

  it("holds six positions, one per market", () => {
    const names = ["BTC", "ETH", "SOL", "XRP", "SUI", "DOGE", "LINK"];
    const feeds = Object.fromEntries(names.map((n) => [n, flatFeed(still, START)]));
    const r = runSim(feeds, [...names.map((n) => long(n, 0)), long("BTC", 1)], LIVE, 30);
    expect(r.trades).toHaveLength(6);
    expect(r.skipped).toEqual({ "slots-full": 1, "already-open": 1 });
  });

  it("maker entry: no trade unless price goes through the level", () => {
    const MAKER: Rules = { ...LIVE, makerFirst: true };
    const up = [[100, 101, 100, 101], ...Array.from({ length: 29 }, () => [101, 101, 101, 101])];
    const away = runSim({ BTC: flatFeed(up, START) }, [long("BTC", 0)], MAKER, 30);
    expect(away.trades).toHaveLength(0);
    expect(away.missed).toHaveLength(1);
  });

  it("brakes: three entries an hour, and a stop for the day after −2%", () => {
    const names = ["BTC", "ETH", "SOL", "XRP", "SUI"];
    const BRAKE: Rules = { ...LIVE, brakes: true };
    const calm = Object.fromEntries(names.map((n) => [n, flatFeed(still, START)]));
    expect(runSim(calm, names.map((n) => long(n, 0)), BRAKE, 30).skipped).toEqual({ "entries-per-hour": 2 });
    // three stops in one bar: −$7.96 is past 2% of $300
    const bad = Object.fromEntries(names.map((n) => [n, flatFeed(drop, START)]));
    const r = runSim(bad, [...["BTC", "ETH", "SOL"].map((n) => long(n, 0)), long("XRP", 3), long("SUI", 25)], BRAKE, 30);
    expect(r.skipped["day-loss"]).toBe(1);
    expect(r.skipped["loss-streak"]).toBe(1); // next day, still inside the 24h pause
  });

  it("cross margin: a gap past maintenance takes the whole account and no more", () => {
    // $1,400 at 5x on $300; opening 25% lower would lose $350
    const gap = [[100, 100, 100, 100], [75, 75, 75, 75], ...Array.from({ length: 28 }, () => [75, 75, 75, 75])];
    const r = runSim({ BTC: flatFeed(gap, START) }, [long("BTC", 0)], LIVE, 30, { ...CFG, positionUsd: 1400 });
    expect(r.trades[0].exit).toBe("liquidation");
    expect(r.end).toBeCloseTo(0, 6);
  });

  it("swings and ATR use closed bars only", () => {
    const rows = [[100, 100, 100, 100], [100, 100, 90, 95], [95, 100, 94, 99], [99, 100, 96, 99], [99, 99, 97, 98]]
      .map(([o, h, l, c], i) => [i * H, o, h, l, c, 1]);
    const lead = Array.from({ length: 30 }, (_, i) => [(i - 30) * H, 100, 100, 100, 100, 1]);
    const book = new StructureBook(toBars([...lead, ...rows], H));
    expect(book.at(3.99 * H)!.swingLow).toBeNull(); // second bar after the low not closed yet
    expect(book.at(4 * H)!.swingLow).toBe(90);
  });
});
