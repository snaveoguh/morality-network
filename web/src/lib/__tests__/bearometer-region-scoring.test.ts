import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { DATA_INDICATORS, REGIONS, type DataIndicatorDef } from "../bearometer/global-supply-taxonomy";
import {
  MIN_WINDOW_FILL,
  isScored,
  scoreDataIndicator,
  scoreRegions,
  type RawGlobalNewsItem,
  type SeriesPoint,
} from "../bearometer/global-supply-score";
import { scoreGroups, tagItems, type RawSupplyChainItem } from "../bearometer/supply-chain-score";

const NOW = Date.parse("2026-12-07T12:00:00Z");
const def = (id: string): DataIndicatorDef => DATA_INDICATORS.find((d) => d.id === id)!;

/** Two PortWatch-style points: year-earlier window, then latest window. */
function yoy(before: number, after: number, fillBefore = 1, fillAfter = 1): SeriesPoint[] {
  return [
    { date: "2025-12-06", value: before, fill: fillBefore },
    { date: "2026-12-06", value: after, fill: fillAfter },
  ];
}

const monthly = (value: number): SeriesPoint[] => [{ date: "2026-10", value }];

function news(indicatorId: string, title: string): RawGlobalNewsItem {
  return {
    indicatorId,
    id: title,
    title,
    description: "",
    link: `https://example.com/${encodeURIComponent(title)}`,
    pubDate: "2026-12-07T06:00:00Z",
    source: "Reuters",
    sourceKind: "aggregator",
  };
}

describe("PortWatch fill gate", () => {
  it("scores a year-on-year comparison only when both windows are well filled", () => {
    const full = scoreDataIndicator(def("hormuz-transits"), yoy(100, 50), NOW);
    expect(full.label).toBe("STRAINED");
    expect(full.fill).toEqual([1, 1]);

    // 13 of 14 days still passes; a part-empty window on either side does not.
    expect(scoreDataIndicator(def("hormuz-transits"), yoy(100, 50, 1, 13 / 14), NOW).label).toBe("STRAINED");
    const thinNow = scoreDataIndicator(def("hormuz-transits"), yoy(100, 4, 1, 3 / 14), NOW);
    expect(thinNow.label).toBe("LOW FILL");
    expect(isScored(thinNow)).toBe(false);
    const thinThen = scoreDataIndicator(def("bosporus-transits"), yoy(100, 40, 5 / 14, 1), NOW);
    expect(thinThen.label).toBe("LOW FILL");
    expect(MIN_WINDOW_FILL).toBeGreaterThan(0.5);
  });

  it("leaves series without fill information alone", () => {
    const r = scoreDataIndicator(def("bci-us"), monthly(97), NOW);
    expect(r.fill).toBeNull();
    expect(r.label).toBe("STRAINED");
  });
});

describe("scoreRegions", () => {
  it("labels a region from its data series only; news is a separate annotation", () => {
    const series = {
      "bci-us": monthly(100),
      "bci-mexico": monthly(100),
      "us-spr": [
        ...Array.from({ length: 13 }, (_, i) => ({ date: `2026-09-${String(i + 1).padStart(2, "0")}`, value: 400 })),
        { date: "2026-12-04", value: 400 },
      ],
    };
    const loud = Array.from({ length: 6 }, (_, i) => news("americas-news", `Panama Canal drought halts shipping ${i}`));
    const quiet = scoreRegions(series, [], NOW).find((r) => r.region.id === "americas")!;
    const noisy = scoreRegions(series, loud, NOW).find((r) => r.region.id === "americas")!;

    expect(quiet.label).toBe("STEADY");
    expect(noisy.newsLabel).toBe("STRAINED");
    expect(noisy.newsPressure).toBeGreaterThan(0.9);
    // News changes neither the label nor the pressure.
    expect(noisy.label).toBe(quiet.label);
    expect(noisy.pressure).toBe(quiet.pressure);
    expect(noisy.dataScoredCount).toBe(3);
    expect(noisy.scoredCount).toBe(4);
  });

  it("needs three scored readings with at least one data series", () => {
    // Two data series + one news = 3: scored.
    const r3 = scoreRegions(
      { "bci-india": monthly(98), "malacca-transits": yoy(100, 100) },
      [news("south-southeast-asia-news", "India port strike shuts terminals")],
      NOW,
    ).find((r) => r.region.id === "south-southeast-asia")!;
    expect(r3.scoredCount).toBe(3);
    expect(r3.label).not.toBe("INSUFFICIENT");
    expect(r3.totalCount).toBe(3);

    // Same, but Malacca's window is part-empty: 2 scored, insufficient.
    const r2 = scoreRegions(
      { "bci-india": monthly(98), "malacca-transits": yoy(100, 10, 1, 2 / 14) },
      [news("south-southeast-asia-news", "India port strike shuts terminals")],
      NOW,
    ).find((r) => r.region.id === "south-southeast-asia")!;
    expect(r2.scoredCount).toBe(2);
    expect(r2.label).toBe("INSUFFICIENT");
    expect(r2.pressure).toBe(0);
  });

  it("never scores a region from news alone", () => {
    const regions = scoreRegions({}, [news("black-sea-news", "Drone attack shuts Odesa grain port")], NOW);
    for (const r of regions) expect(r.label).toBe("INSUFFICIENT");
  });

  it("reports coverage for every region", () => {
    for (const r of scoreRegions({}, [], NOW)) {
      expect(r.totalCount).toBeGreaterThan(0);
      expect(r.scoredCount).toBe(0);
    }
    expect(scoreRegions({}, [], NOW)).toHaveLength(REGIONS.length);
  });
});

describe("Cape: Red Sea avoidance", () => {
  it("is labelled as avoidance, spells out the sign and keeps the year-earlier base", () => {
    const cape = def("cape-transits");
    expect(cape.label).toMatch(/Red Sea avoidance/);
    expect(cape.polarity).toBe(1);
    expect(cape.compare.kind).toBe("pct-vs-first");
    expect(cape.changeWords?.up).toMatch(/strain/);
    expect(cape.changeWords?.down).toMatch(/easing/);
    expect(cape.note).toMatch(/2025 peak-rerouting/);
    expect(scoreDataIndicator(cape, yoy(100, 140), NOW).pressure).toBeGreaterThan(0);
    expect(scoreDataIndicator(cape, yoy(140, 100), NOW).pressure).toBeLessThan(0);
  });

  it("notes that the Red Sea moves Middle East and Africa in opposite directions", () => {
    for (const id of ["middle-east", "africa"]) {
      expect(REGIONS.find((r) => r.id === id)!.note).toMatch(/opposite directions/);
    }
  });
});

describe("China layer label", () => {
  const item = (title: string): RawSupplyChainItem => ({
    id: title,
    title,
    description: "",
    link: `https://example.com/${encodeURIComponent(title)}`,
    pubDate: "2026-12-07T06:00:00Z",
    source: "Test",
    sourceKind: "state-media",
  });

  it("says NO DIRECTION when items exist but none has a direction", () => {
    const groups = scoreGroups(tagItems([item("Rare earth magnet conference opens in Shanghai")], NOW));
    const magnets = groups.find((g) => g.group.id === "rare-earth-magnets")!;
    expect(magnets.itemCount).toBe(1);
    expect(magnets.label).toBe("NO DIRECTION");
  });

  it("keeps MIXED for directional items that cancel", () => {
    const groups = scoreGroups(
      tagItems(
        [item("China imposes export controls on rare earth magnets"), item("Beijing resumes rare earth magnet exports to US")],
        NOW,
      ),
    );
    expect(groups.find((g) => g.group.id === "rare-earth-magnets")!.label).toBe("MIXED");
  });
});
