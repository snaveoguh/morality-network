import { describe, expect, it } from "vitest";
import {
  assessSqueeze,
  dexOf,
  HL_BASELINE_FUNDING_HOURLY,
  isOnCrowdedSide,
  tightenedStopLossPct,
  type SqueezeInput,
} from "@/lib/trading/squeeze-detector";

const base: SqueezeInput = {
  symbol: "BTC",
  price: 100,
  fundingHourly: HL_BASELINE_FUNDING_HOURLY,
  oiUsd: 1_000_000,
  nearShortLiqUsd: 0,
  nearLongLiqUsd: 0,
  oiChange: null,
  priceChange: null,
};

describe("assessSqueeze", () => {
  it("flags nothing at baseline funding with no liquidations nearby", () => {
    const a = assessSqueeze(base);
    expect(a.flagged).toBeNull();
    expect(a.upScore).toBe(0);
    expect(a.downScore).toBe(0);
  });

  it("flags a short squeeze: shorts paying funding and short liquidations overhead", () => {
    const a = assessSqueeze({
      ...base,
      fundingHourly: -0.0001, // shorts paying ≈ -88%/yr
      nearShortLiqUsd: 150_000, // 15% of OI within reach above
      oiChange: 0.05,
      priceChange: 0.01,
    });
    expect(a.flagged).toBe("up");
    expect(a.upScore).toBeGreaterThanOrEqual(0.5);
    expect(isOnCrowdedSide(a, "short")).toBe(true);
    expect(isOnCrowdedSide(a, "long")).toBe(false);
  });

  it("flags a long flush: longs paying heavily and long liquidations underneath", () => {
    const a = assessSqueeze({
      ...base,
      fundingHourly: 0.0002,
      nearLongLiqUsd: 200_000,
      priceChange: -0.02,
    });
    expect(a.flagged).toBe("down");
    expect(isOnCrowdedSide(a, "long")).toBe(true);
  });

  it("needs both crowding and fuel: crowding alone is not a squeeze", () => {
    const a = assessSqueeze({ ...base, fundingHourly: -0.0002, oiChange: 0.1, priceChange: 0.05 });
    expect(a.flagged).toBeNull();
    expect(a.upScore).toBe(0);
  });

  it("needs both crowding and fuel: liquidations alone are not a squeeze", () => {
    const a = assessSqueeze({ ...base, nearShortLiqUsd: 500_000, nearLongLiqUsd: 500_000 });
    expect(a.flagged).toBeNull();
  });

  it("treats zero OI as no fuel", () => {
    const a = assessSqueeze({ ...base, oiUsd: 0, fundingHourly: -0.0002, nearShortLiqUsd: 1e9 });
    expect(a.flagged).toBeNull();
  });
});

describe("tightenedStopLossPct", () => {
  it("pulls a short's stop to 1% above the current price, leverage-adjusted", () => {
    // Entry 100, now 101 (short losing), 3x, current stop 8% lev-adjusted (≈2.67% price).
    const next = tightenedStopLossPct({
      direction: "short",
      entryPriceUsd: 100,
      currentPriceUsd: 101,
      leverage: 3,
      currentStopLossPct: 0.08,
      tightStopPct: 0.01,
    });
    // Stop price 102.01 → 2.01% adverse move × 3 = 0.0603.
    expect(next).toBeCloseTo(0.0603, 4);
  });

  it("can move a stop into profit (negative stopLossPct) when price has run in our favour", () => {
    const next = tightenedStopLossPct({
      direction: "long",
      entryPriceUsd: 100,
      currentPriceUsd: 110,
      leverage: 2,
      currentStopLossPct: 0.08,
      tightStopPct: 0.01,
    });
    // Stop price 108.9 is 8.9% above entry → -0.089 × 2.
    expect(next).toBeCloseTo(-0.178, 3);
  });

  it("never loosens a stop", () => {
    expect(
      tightenedStopLossPct({
        direction: "long",
        entryPriceUsd: 100,
        currentPriceUsd: 95,
        leverage: 3,
        currentStopLossPct: 0.03,
        tightStopPct: 0.01,
      }),
    ).toBeNull();
  });
});

describe("dexOf", () => {
  it("reads the builder dex prefix", () => {
    expect(dexOf("xyz:TSLA")).toBe("xyz");
    expect(dexOf("BTC")).toBeUndefined();
  });
});
