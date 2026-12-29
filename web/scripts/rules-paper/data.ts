/** Load the files written by fetch-data.ts and answer "what was known at time t". */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atrSeries } from "../../src/lib/arena/indicators";
import type { Bar, Structure } from "./engine";

export interface Bars {
  dur: number;
  n: number;
  t: Float64Array;
  o: Float64Array;
  h: Float64Array;
  l: Float64Array;
  c: Float64Array;
  v: Float64Array;
}

export const INTERVAL_MS: Record<string, number> = {
  "1m": 60_000, "5m": 300_000, "15m": 900_000, "1h": 3_600_000, "4h": 14_400_000,
};

export function toBars(rows: number[][], dur: number): Bars {
  const col = (k: number) => Float64Array.from(rows, (r) => r[k]);
  return { dur, n: rows.length, t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) };
}

export const barAt = (b: Bars, i: number): Bar => ({ t: b.t[i], dur: b.dur, o: b.o[i], h: b.h[i], l: b.l[i], c: b.c[i] });

/** Index of the first element ≥ x. */
export function lowerBound(a: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * ATR and swings that were visible at time t. A swing is a bar whose low (high)
 * is beyond the two bars on each side; it is known only once the second bar
 * after it has closed. `atrScale` converts ATR on longer bars to 1h terms.
 */
export class StructureBook {
  private readonly atr: Float64Array;
  private readonly low: Float64Array;
  private readonly high: Float64Array;

  constructor(private readonly bars: Bars, atrScale = 1) {
    const { h, l, c, n } = bars;
    this.atr = atrSeries(h, l, c, 14).map((x) => x * atrScale);
    this.low = new Float64Array(n).fill(NaN);
    this.high = new Float64Array(n).fill(NaN);
    for (let i = 4; i < n; i++) {
      const k = i - 2;
      const isLow = l[k] < l[k - 1] && l[k] < l[k - 2] && l[k] < l[k + 1] && l[k] < l[k + 2];
      const isHigh = h[k] > h[k - 1] && h[k] > h[k - 2] && h[k] > h[k + 1] && h[k] > h[k + 2];
      this.low[i] = isLow ? l[k] : this.low[i - 1];
      this.high[i] = isHigh ? h[k] : this.high[i - 1];
    }
  }

  /** Index of the last bar that had closed by time t, or −1. */
  lastClosed(t: number): number {
    return lowerBound(this.bars.t, t - this.bars.dur + 1) - 1;
  }

  at(t: number): Structure | null {
    const i = this.lastClosed(t);
    if (i < 20) return null;
    const num = (x: number) => (Number.isNaN(x) ? null : x);
    return { atr: this.atr[i], swingLow: num(this.low[i]), swingHigh: num(this.high[i]) };
  }
}

/** Sum of hourly funding rates settled in (from, to]. */
export class FundingBook {
  private readonly t: Float64Array;
  private readonly cum: Float64Array;

  constructor(rows: Array<[number, number]>) {
    this.t = Float64Array.from(rows, (r) => r[0]);
    this.cum = new Float64Array(rows.length + 1);
    rows.forEach((r, i) => { this.cum[i + 1] = this.cum[i] + r[1]; });
  }

  between(from: number, to: number): number {
    return this.cum[lowerBound(this.t, to + 1)] - this.cum[lowerBound(this.t, from + 1)];
  }
}

export interface Market {
  name: string;
  bars: Record<string, Bars>;
  hourly: StructureBook;
  fourHourly: StructureBook;
  funding: FundingBook;
}

export function loadMarket(dir: string, name: string): Market | null {
  const file = (kind: string) => join(dir, `${name.replace(":", "_")}-${kind}.json`);
  if (!existsSync(file("1h"))) return null;
  const read = (kind: string) => JSON.parse(readFileSync(file(kind), "utf8"));
  const bars: Record<string, Bars> = {};
  for (const [k, ms] of Object.entries(INTERVAL_MS)) if (existsSync(file(k))) bars[k] = toBars(read(k), ms);
  return {
    name, bars,
    hourly: new StructureBook(bars["1h"]),
    // ATR grows with the square root of time: 4h ATR / 2 stands in for 1h ATR
    fourHourly: new StructureBook(bars["4h"], 0.5),
    funding: new FundingBook(existsSync(file("funding")) ? read("funding") : []),
  };
}
