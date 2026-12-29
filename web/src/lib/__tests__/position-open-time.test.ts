import { describe, expect, it, vi } from "vitest";

const pages = vi.hoisted(() => ({ calls: [] as number[], serve: (() => []) as (start: number) => unknown[] }));
vi.mock("../trading/hyperliquid", () => ({
  getHyperliquidClients: () => ({
    infoClient: {
      userFillsByTime: async ({ startTime }: { startTime: number }) => {
        pages.calls.push(startTime);
        return pages.serve(startTime);
      },
    },
  }),
}));

import { formatHeld, formatOpenedUtc } from "../trading/hold-time";
import {
  derivePositionOpenTimes,
  fetchPositionOpenTimes,
  parsePositionFill,
  pickDecisionForPosition,
} from "../trading/position-open-time";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 0, 1);
/** A Hyperliquid fill: signed size change from a given starting size. */
const raw = (coin: string, hours: number, start: number, change: number) => ({
  coin,
  time: T0 + hours * HOUR,
  startPosition: String(start),
  sz: String(Math.abs(change)),
  side: change > 0 ? "B" : "A",
});
const times = (fills: unknown[], symbol: string, size: number) =>
  derivePositionOpenTimes(
    fills.map((f) => parsePositionFill(f)!),
    [{ symbol, isShort: size < 0, size: Math.abs(size) }],
  ).get(symbol.toUpperCase());

describe("derivePositionOpenTimes", () => {
  it("adding to or trimming a position does not reset its open time", () => {
    const fills = [raw("AAA", 1, 0, 2), raw("AAA", 5, 2, 3), raw("AAA", 9, 5, -1)];
    expect(times(fills, "AAA", 4)).toBe(T0 + HOUR);
  });

  it("a reopened market gets the new time, not the previous one", () => {
    const fills = [raw("AAA", 1, 0, 2), raw("AAA", 5, 2, -2), raw("AAA", 30, 0, 2)];
    expect(times(fills, "AAA", 2)).toBe(T0 + 30 * HOUR);
  });

  it("a flip from long to short opens at the flip", () => {
    const fills = [raw("AAA", 1, 0, 2), raw("AAA", 7, 2, -5)];
    expect(times(fills, "AAA", -3)).toBe(T0 + 7 * HOUR);
  });

  it("handles one order split into several fills at the same moment", () => {
    const fills = [raw("AAA", 1, 0.1, 0.2), raw("AAA", 1, 0, 0.1)];
    expect(times(fills, "AAA", 0.3)).toBe(T0 + HOUR);
  });

  it("is unknown when the opening fill is not in the history", () => {
    expect(times([raw("AAA", 5, 2, 1)], "AAA", 3)).toBeUndefined();
    expect(times([], "AAA", 3)).toBeUndefined();
    expect(times([raw("BBB", 5, 0, 3)], "AAA", 3)).toBeUndefined();
  });

  it("is unknown when the history does not end at the size held now", () => {
    expect(times([raw("AAA", 1, 0, 2)], "AAA", 5)).toBeUndefined();
    expect(times([raw("AAA", 1, 0, 2)], "AAA", -2)).toBeUndefined();
  });

  it("matches builder-dex symbols whatever their case", () => {
    expect(times([raw("xyz:AAA", 1, 0, 2)], "xyz:AAA", 2)).toBe(T0 + HOUR);
  });
});

describe("fetchPositionOpenTimes", () => {
  const config = {} as Parameters<typeof fetchPositionOpenTimes>[0];
  const wallet = "0x00000000000000000000000000000000000000cc" as const;
  const held = [{ symbol: "AAA", isShort: false, size: "2" }];

  it("reads on past a full page, because pages run oldest first", async () => {
    pages.calls = [];
    const now = Math.floor((Date.now() - T0) / HOUR); // inside the lookback window
    const filler = Array.from({ length: 1999 }, () => raw("BBB", now - 8, 0, 1));
    pages.serve = () =>
      pages.calls.length === 1 ? [raw("AAA", now - 9, 0, 2), ...filler] : [raw("AAA", now - 7, 2, -2), raw("AAA", now - 6, 0, 2)];
    const result = await fetchPositionOpenTimes(config, wallet, held);
    expect(pages.calls).toHaveLength(2);
    expect(result.get("AAA")).toBe(T0 + (now - 6) * HOUR);
  });

  it("claims nothing when it cannot reach the newest fill", async () => {
    pages.calls = [];
    // Every page is full, so more fills always remain.
    pages.serve = () => Array.from({ length: 2000 }, () => raw("AAA", pages.calls.length + 1e6, 0, 2));
    expect((await fetchPositionOpenTimes(config, wallet, held)).size).toBe(0);
    expect(pages.calls.length).toBeLessThanOrEqual(5);
  });
});

describe("pickDecisionForPosition", () => {
  const row = (id: string, hours: number, direction = "long") => ({ id, market_symbol: "AAA", direction, opened_at: new Date(T0 + hours * HOUR) });
  const held = { symbol: "AAA", isShort: false };

  it("ignores a stale row left open by an earlier trade", () => {
    expect(pickDecisionForPosition([row("stale", 1)], held, T0 + 30 * HOUR)).toBeUndefined();
    expect(pickDecisionForPosition([row("now", 30), row("stale", 1)], held, T0 + 30 * HOUR)?.id).toBe("now");
  });

  it("never pairs a long with a short's record", () => {
    expect(pickDecisionForPosition([row("other-side", 30, "short")], held, T0 + 30 * HOUR)).toBeUndefined();
  });
});

describe("Opened and Held text", () => {
  it("shows UTC and a short duration", () => {
    expect(formatOpenedUtc(T0 + 13.5 * HOUR)).toBe("1 Jan 2026, 13:30 UTC");
    expect(formatHeld(T0, T0 + 73 * HOUR)).toBe("3d 1h");
    expect(formatHeld(T0, T0 + 1.5 * HOUR)).toBe("1h 30m");
    expect(formatHeld(T0, T0 + 5 * 60_000)).toBe("5m");
    expect(formatHeld(T0, T0 + 10_000)).toBe("<1m");
  });

  it("shows a dash when unknown", () => {
    for (const unknown of [null, undefined, 0, Number.NaN]) {
      expect(formatOpenedUtc(unknown)).toBe("—");
      expect(formatHeld(unknown, T0)).toBe("—");
    }
    expect(formatHeld(T0 + HOUR, T0)).toBe("—");
  });
});
