import type { SimResult } from "./account";
import { weekOf } from "./account";
import type { Position } from "./engine";

/** Deterministic random numbers, so a re-run repeats exactly. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export const mean = (x: number[]): number => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0);
export const sum = (x: number[]): number => x.reduce((a, b) => a + b, 0);
export const quantile = (x: number[], q: number): number => {
  const s = [...x].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))] : NaN;
};

export interface Summary {
  netPct: number;
  maxDrawdownPct: number;
  trades: number;
  winRate: number;
  /** average win / loss as a share of the starting account */
  avgWinPct: number;
  avgLossPct: number;
  avgR: number;
  /** net and pre-cost result per dollar opened */
  netBps: number;
  grossBps: number;
  feesPct: number;
  fundingPct: number;
  liquidations: number;
  /** value opened, as a multiple of the starting account */
  turnover: number;
  makerMissed: number;
  skipped: Record<string, number>;
  exits: Record<string, number>;
}

export function summarise(r: SimResult): Summary {
  const w = r.trades.filter((p) => p.cash > 0);
  const l = r.trades.filter((p) => p.cash <= 0);
  let peak = r.start, dd = 0;
  for (const c of r.curve) { peak = Math.max(peak, c.equity); dd = Math.max(dd, 1 - c.equity / peak); }
  const opened = sum(r.trades.map((p) => p.notional));
  const exits: Record<string, number> = {};
  for (const p of r.trades) exits[p.exit!] = (exits[p.exit!] ?? 0) + 1;
  return {
    netPct: (100 * (r.end - r.start)) / r.start,
    maxDrawdownPct: 100 * dd,
    trades: r.trades.length,
    winRate: r.trades.length ? (100 * w.length) / r.trades.length : 0,
    avgWinPct: (100 * mean(w.map((p) => p.cash))) / r.start,
    avgLossPct: (100 * mean(l.map((p) => p.cash))) / r.start,
    avgR: mean(r.trades.map((p) => p.cash / (p.notional * p.stopPct))),
    netBps: opened ? (1e4 * sum(r.trades.map((p) => p.cash))) / opened : 0,
    grossBps: opened ? (1e4 * sum(r.trades.map((p) => p.gross))) / opened : 0,
    feesPct: (100 * sum(r.trades.map((p) => p.feesPaid))) / r.start,
    fundingPct: (100 * sum(r.trades.map((p) => p.funding))) / r.start,
    liquidations: r.trades.filter((p) => p.exit === "liquidation").length,
    turnover: opened / r.start,
    makerMissed: r.missed.length,
    skipped: r.skipped,
    exits,
  };
}

/** Equity change per calendar week (or day), in % of the starting account. */
export function bucketPnl(r: SimResult, by: "week" | "day" = "week"): Map<number, number> {
  const key = by === "week" ? weekOf : (t: number) => Math.floor(t / 86_400_000);
  const out = new Map<number, number>();
  let prev = r.start;
  for (const c of r.curve) {
    const k = key(c.t - 1);
    out.set(k, (out.get(k) ?? 0) + (100 * (c.equity - prev)) / r.start);
    prev = c.equity;
  }
  return out;
}

/** 95% interval for the total, resampling whole buckets. */
export function bootTotal(values: number[], draws = 5000, seed = 7): [number, number] {
  const r = rng(seed);
  const n = values.length;
  const totals: number[] = [];
  for (let d = 0; d < draws; d++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += values[Math.floor(r() * n)];
    totals.push(s);
  }
  return [quantile(totals, 0.025), quantile(totals, 0.975)];
}

/** Weeks where neither side did anything carry no information; drop them. */
export function pairedDiff(a: Map<number, number>, b: Map<number, number>): number[] {
  const keys = [...new Set([...a.keys(), ...b.keys()])].filter((k) => (a.get(k) ?? 0) !== 0 || (b.get(k) ?? 0) !== 0);
  return keys.map((k) => (a.get(k) ?? 0) - (b.get(k) ?? 0));
}

/** 95% interval for a mean per trade, resampling whole weeks of trades. */
export function bootMeanByWeek(rows: Array<{ t: number; x: number }>, draws = 5000, seed = 11): [number, number] {
  const weeks = new Map<number, number[]>();
  for (const { t, x } of rows) weeks.set(weekOf(t), [...(weeks.get(weekOf(t)) ?? []), x]);
  const groups = [...weeks.values()].map((g) => [sum(g), g.length] as const);
  const r = rng(seed);
  const out: number[] = [];
  for (let d = 0; d < draws; d++) {
    let s = 0, n = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[Math.floor(r() * groups.length)];
      s += g[0];
      n += g[1];
    }
    out.push(s / n);
  }
  return [quantile(out, 0.025), quantile(out, 0.975)];
}

export const netBpsOf = (p: Position): number => (1e4 * p.cash) / p.notional;
