import { describe, expect, it } from "vitest";
import {
  aggregateSample,
  compareWithModel,
  pickAccounts,
  weightedMedian,
  type RawPosition,
  type SampledAccount,
} from "../liq-position-sample";

const pos = (o: Partial<RawPosition> & { coin: string; szi: string; positionValue: string }): { position: RawPosition } => ({
  position: {
    leverage: { type: "cross", value: 10 },
    entryPx: "100",
    liquidationPx: null,
    ...o,
  },
});

const account = (address: string, accountValue: number, positions: Array<{ position: RawPosition }>): SampledAccount => ({
  address,
  state: {
    marginSummary: {
      accountValue: String(accountValue),
      totalNtlPos: String(positions.reduce((s, p) => s + Number(p.position.positionValue), 0)),
    },
    assetPositions: positions,
  },
});

const meta = { sampledAt: 1, method: "test", accountsQueried: 3, failed: 0 };

describe("weightedMedian", () => {
  it("weights by notional", () => {
    expect(weightedMedian([[5, 1], [40, 10]])).toBe(40);
    expect(weightedMedian([[5, 10], [40, 1]])).toBe(5);
    expect(weightedMedian([])).toBeNull();
  });
});

describe("aggregateSample", () => {
  const sample = aggregateSample(
    [
      // Cross account at 2x account leverage, but the coin set to 40x.
      account("0xa", 500, [
        pos({ coin: "BTC", szi: "1", positionValue: "1000", leverage: { type: "cross", value: 40 }, liquidationPx: null }),
      ]),
      // Isolated short at 10x with an exact liq price.
      account("0xb", 1000, [
        pos({ coin: "BTC", szi: "-2", positionValue: "200", leverage: { type: "isolated", value: 10 }, liquidationPx: "109" }),
      ]),
      account("0xc", 1000, []),
    ],
    meta,
  );
  const btc = sample.coins.BTC;

  it("counts accounts with positions and sides", () => {
    expect(sample.accountsWithPositions).toBe(2);
    expect(btc.accounts).toBe(2);
    expect(btc.longUsd).toBe(1000);
    expect(btc.shortUsd).toBe(200);
  });

  it("splits cross and isolated by notional", () => {
    expect(btc.crossShare).toBeCloseTo(1000 / 1200, 10);
  });

  it("separates the leverage setting from account leverage", () => {
    expect(btc.medianSetting).toBe(40);
    // Only cross positions carry account leverage: 1000 / 500 = 2.
    expect(btc.medianAccountLeverage).toBe(2);
    expect(btc.accountLeverageMix.find((b) => b.from === 2)?.share).toBe(1);
  });

  it("keeps exchange liq prices and counts null ones apart", () => {
    expect(btc.liquidations).toEqual([{ price: 109, usd: 200, side: "short", margin: "isolated" }]);
    expect(btc.noLiqPriceUsd).toBe(1000);
  });
});

describe("compareWithModel", () => {
  const sample = aggregateSample(
    [
      account("0xa", 1000, [
        pos({ coin: "T", szi: "1", positionValue: "300", liquidationPx: "95.2" }),
        pos({ coin: "T", szi: "1", positionValue: "100", liquidationPx: "96.4" }),
        pos({ coin: "T", szi: "-1", positionValue: "50", liquidationPx: "104.1" }),
        // Out of range, and a long "liq" above price: both left out.
        pos({ coin: "T", szi: "1", positionValue: "999", liquidationPx: "50" }),
        pos({ coin: "T", szi: "1", positionValue: "7", liquidationPx: "101" }),
      ]),
    ],
    meta,
  );

  it("lines observed liquidations up with the model's range and buckets", () => {
    const cmp = compareWithModel(sample.coins.T, { price: 100, oiUsd: 10_000, bucketSize: 1 })!;
    expect(cmp.inRange).toEqual({ longUsd: 400, shortUsd: 50 });
    expect(cmp.coverage).toBeCloseTo((300 + 100 + 50 + 999 + 7) / 20_000, 10);
    expect(cmp.inRangeScaled.longUsd).toBeCloseTo(400 / cmp.coverage, 6);
    const long = cmp.topClusters.find((c) => c.side === "long")!;
    expect(long).toEqual({ side: "long", lo: 95, hi: 97, usd: 400 });
    expect(cmp.topClusters.find((c) => c.side === "short")).toEqual({ side: "short", lo: 103, hi: 105, usd: 50 });
  });

  it("returns null when the sample has nothing for the coin", () => {
    expect(compareWithModel(undefined, { price: 1, oiUsd: 1, bucketSize: 1 })).toBeNull();
  });
});

describe("pickAccounts", () => {
  it("takes the most active by weekly volume and drops bad addresses", () => {
    const row = (a: string, v: number) => ({ ethAddress: a, windowPerformances: [["week", { vlm: String(v) }]] as Array<[string, { vlm: string }]> });
    const a = `0x${"a".repeat(40)}`;
    const b = `0x${"B".repeat(40)}`;
    expect(pickAccounts([row(a, 1), row(b, 5), row("nope", 9)], 2)).toEqual([b.toLowerCase(), a]);
  });
});
