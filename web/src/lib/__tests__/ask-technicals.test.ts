import { describe, expect, it, vi } from "vitest";
import type { Candle } from "../liquidation-map";
import { computeTechnicals, marketAssetsInQuestion, rsi, sma, technicalsText } from "../ask-technicals";

vi.mock("server-only", () => ({}));
const { isMarketQuestion } = await import("../ask-markets");

const candle = (t: number, c: number): Candle => ({ t, o: c, h: c + 0.5, l: c - 0.5, c, v: 1 });

// 220 daily closes rising by 1 a day: 100 … 319.
const daily = Array.from({ length: 220 }, (_, i) => candle(i, 100 + i));

// 4h candles swinging between ~330 and ~310 three times, ending at 319.
const intraday = (() => {
  const up = [320, 322, 324, 326, 328, 330, 328, 326, 324, 322];
  const down = [320, 318, 316, 314, 312, 310, 312, 314, 316, 318];
  const mids = [...up, ...down, ...up, ...down, ...up, ...down, 319, 319, 319, 319, 319, 319];
  return mids.map((m, i) => candle(i, m));
})();

describe("Ask market aliases", () => {
  const labels = (q: string) => marketAssetsInQuestion(q).map((a) => a.label);

  it("maps index, commodity and stock names to their Hyperliquid markets", () => {
    for (const q of ["whats the s&p500 outlook?", "S&P 500 today", "sp500 levels", "is SPX overbought", "how is the s and p doing"]) {
      expect(labels(q)).toEqual(["S&P 500"]);
    }
    expect(labels("nasdaq or ndx?")).toEqual(["Nasdaq 100 (XYZ100)"]);
    expect(labels("gold price")).toEqual(["Gold"]);
    expect(labels("where is oil going")).toEqual(["Oil (WTI crude)"]);
    expect(labels("tesla vs $NVDA")).toEqual(["Tesla (TSLA)", "Nvidia (NVDA)"]);
  });

  it("reads the S&P 500 from the xyz dex, never the SPX memecoin", () => {
    expect(marketAssetsInQuestion("spx")[0].hl).toEqual(["xyz:SP500"]);
    expect(marketAssetsInQuestion("gold")[0].hl[0]).toBe("xyz:GOLD");
  });

  it("finds nothing in an ordinary news question, and caps at three assets", () => {
    expect(marketAssetsInQuestion("When was the last PMQs?")).toEqual([]);
    expect(marketAssetsInQuestion("gold, oil, silver and the nasdaq")).toHaveLength(3);
  });

  it("treats the owner's S&P question as a market question", () => {
    expect(isMarketQuestion("whats the s&p500 outlook? bearish or bullish? any resistance levels etc?")).toBe(true);
    expect(isMarketQuestion("How long did the debate last?")).toBe(false);
  });
});

describe("Ask technicals maths", () => {
  it("averages and RSI", () => {
    expect(sma([1, 2, 3, 4], 2)).toBe(3.5);
    expect(sma([1, 2], 3)).toBeNull();
    // Period 2 over 1, 2, 1: average gain 0.5, average loss 0.5, so 50.
    expect(rsi([1, 2, 1], 2)).toBe(50);
    // Then a rise of 1: gain (0.5 + 1) / 2 = 0.75, loss 0.5 / 2 = 0.25, RS 3, RSI 75.
    expect(rsi([1, 2, 1, 2], 2)).toBe(75);
    expect(rsi(Array.from({ length: 20 }, (_, i) => 100 - i))).toBe(0);
    expect(rsi(Array.from({ length: 20 }, (_, i) => 100 + i))).toBe(100);
    expect(rsi([1, 2, 3])).toBeNull();
  });

  it("computes changes, moving averages, levels and the 30-day range from a fixed fixture", () => {
    const t = computeTechnicals(daily, intraday)!;
    expect(t.price).toBe(319);
    expect(t.change1d).toBeCloseTo((1 / 318) * 100, 6);
    expect(t.change7d).toBeCloseTo((7 / 312) * 100, 6);
    expect(t.change30d).toBeCloseTo((30 / 289) * 100, 6);
    expect(t.ma).toEqual([
      { period: 20, value: 309.5, above: true },
      { period: 50, value: 294.5, above: true },
      { period: 200, value: 219.5, above: true },
    ]);
    expect(t.rsi14).toBe(100);
    expect(t.resistances).toEqual([330.5]);
    expect(t.supports).toEqual([309.5]);
    expect(t.high30d).toBe(319.5);
    expect(t.low30d).toBe(289.5);
  });

  it("drops moving averages it has no history for", () => {
    const t = computeTechnicals(daily.slice(-30), [])!;
    expect(t.ma.map((m) => m.period)).toEqual([20]);
  });

  it("writes one fact with the numbers and a not-a-prediction note", () => {
    const text = technicalsText("S&P 500", computeTechnicals(daily, intraday)!);
    expect(text).toContain("S&P 500 technicals");
    expect(text).toContain("resistance (swing highs, nearest first) 330.5");
    expect(text).toContain("support (swing lows, nearest first) 309.5");
    expect(text).toContain("200-day 219.5 (price above)");
    expect(text).toContain("RSI(14, daily) 100 (overbought zone)");
    expect(text).toContain("not predictions");
  });
});
