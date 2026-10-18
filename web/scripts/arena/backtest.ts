/**
 * Agent arena backtest over the Binance perp history in web/.arena-data
 * (fetch it first with scripts/arena/fetch-data.sh).
 *
 *   NODE_OPTIONS=--max-old-space-size=6144 npx tsx scripts/arena/backtest.ts [--start 350] [--target 10000] [--quick]
 *
 * Writes .arena-data/results.json. Market data is Binance USDT-M perps, used
 * as a proxy for Hyperliquid prices and funding before HL existed.
 */

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { arenaRoster, experimentRoster } from "../../src/lib/arena/agents";
import { simulate, type SimResult } from "../../src/lib/arena/engine";
import type { AgentSpec, ClosedTrade, EquityPoint, Series, Timeframe } from "../../src/lib/arena/types";
import { TIMEFRAME_MS } from "../../src/lib/arena/types";
import { VENUES } from "../../src/lib/arena/venues";

const DATA = join(__dirname, "../../.arena-data");
const args = process.argv.slice(2);
const flag = (name: string, def: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const START = flag("start", 350);
const TARGET = flag("target", 10_000);
const QUICK = args.includes("--quick");
const SYMBOLS = ["BTC", "ETH", "SOL"];

/* ───────────────────────────  Data  ─────────────────────────── */

function loadKlines(file: string): number[][] {
  const rows: number[][] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line || line.charCodeAt(0) < 48 || line.charCodeAt(0) > 57) continue; // skip header
    const p = line.split(",");
    rows.push([Number(p[0]), Number(p[1]), Number(p[2]), Number(p[3]), Number(p[4]), Number(p[5])]);
  }
  return rows;
}

function loadFunding(file: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line || line.charCodeAt(0) < 48 || line.charCodeAt(0) > 57) continue;
    const p = line.split(",");
    out.push([Number(p[0]), Number(p[p.length - 1])]);
  }
  return out;
}

function load15m(symbol: string): Series {
  const dir = join(DATA, "raw", `${symbol}USDT`);
  const files = readdirSync(dir).sort();
  const byT = new Map<number, number[]>();
  for (const f of files.filter((x) => x.startsWith("klines-"))) {
    for (const r of loadKlines(join(dir, f))) byT.set(r[0], r);
  }
  const rows = [...byT.values()].sort((a, b) => a[0] - b[0]);
  const n = rows.length;
  const s: Series = {
    symbol,
    tf: "15m",
    n,
    t: new Float64Array(n),
    o: new Float64Array(n),
    h: new Float64Array(n),
    l: new Float64Array(n),
    c: new Float64Array(n),
    v: new Float64Array(n),
    funding: new Float64Array(n),
  };
  const index = new Map<number, number>();
  rows.forEach((r, i) => {
    s.t[i] = r[0]; s.o[i] = r[1]; s.h[i] = r[2]; s.l[i] = r[3]; s.c[i] = r[4]; s.v[i] = r[5];
    index.set(r[0], i);
  });
  for (const f of files.filter((x) => x.startsWith("funding-"))) {
    for (const [t, rate] of loadFunding(join(dir, f))) {
      const bar = Math.floor(t / 900_000) * 900_000 - 900_000; // settles at the close of the prior bar
      const i = index.get(bar);
      if (i != null && Number.isFinite(rate)) s.funding[i] += rate;
    }
  }
  return s;
}

function aggregate(base: Series, tf: Timeframe): Series {
  const ms = TIMEFRAME_MS[tf];
  const t: number[] = [], o: number[] = [], h: number[] = [], l: number[] = [], c: number[] = [], v: number[] = [], f: number[] = [];
  let bucket = -1;
  for (let i = 0; i < base.n; i++) {
    const b = Math.floor(base.t[i] / ms) * ms;
    if (b !== bucket) {
      bucket = b;
      t.push(b); o.push(base.o[i]); h.push(base.h[i]); l.push(base.l[i]); c.push(base.c[i]); v.push(base.v[i]); f.push(base.funding[i]);
    } else {
      const k = t.length - 1;
      h[k] = Math.max(h[k], base.h[i]); l[k] = Math.min(l[k], base.l[i]); c[k] = base.c[i]; v[k] += base.v[i]; f[k] += base.funding[i];
    }
  }
  const F = (x: number[]) => Float64Array.from(x);
  return { symbol: base.symbol, tf, n: t.length, t: F(t), o: F(o), h: F(h), l: F(l), c: F(c), v: F(v), funding: F(f) };
}

/* ───────────────────────────  Stats  ─────────────────────────── */

interface Stats {
  start: number;
  end: number;
  totalReturn: number;
  cagr: number;
  maxDrawdown: number;
  sharpe: number;
  trades: number;
  winRate: number;
  profitFactor: number;
  avgWinRoe: number;
  avgLossRoe: number;
  bestTradeRoe: number;
  liquidations: number;
  fees: number;
  funding: number;
  busted: boolean;
  byYear: Record<string, number>;
}

function curveStats(curve: EquityPoint[], trades: ClosedTrade[], start: number, busted: boolean): Stats {
  const end = curve.length ? curve[curve.length - 1].equity : start;
  const years = curve.length > 1 ? (curve[curve.length - 1].t - curve[0].t) / (365.25 * 86_400_000) : 1;
  let peak = -Infinity;
  let mdd = 0;
  const rets: number[] = [];
  for (let k = 0; k < curve.length; k++) {
    peak = Math.max(peak, curve[k].equity);
    if (peak > 0) mdd = Math.max(mdd, 1 - curve[k].equity / peak);
    if (k > 0 && curve[k - 1].equity > 0) rets.push(curve[k].equity / curve[k - 1].equity - 1);
  }
  const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length || 1));
  const wins = trades.filter((x) => x.pnl > 0);
  const losses = trades.filter((x) => x.pnl <= 0);
  const gw = wins.reduce((a, b) => a + b.pnl, 0);
  const gl = -losses.reduce((a, b) => a + b.pnl, 0);
  const byYear: Record<string, number> = {};
  let yStart: number | null = null;
  let yKey = "";
  for (const p of curve) {
    const y = String(new Date(p.t).getUTCFullYear());
    if (y !== yKey) {
      if (yKey && yStart) byYear[yKey] = prevEq(curve, p.t) / yStart - 1;
      yKey = y;
      yStart = prevEq(curve, p.t) || p.equity;
    }
  }
  if (yKey && yStart) byYear[yKey] = end / yStart - 1;
  return {
    start,
    end,
    totalReturn: end / start - 1,
    cagr: end > 0 ? Math.pow(end / start, 1 / Math.max(years, 1e-6)) - 1 : -1,
    maxDrawdown: mdd,
    sharpe: sd > 0 ? (mean / sd) * Math.sqrt(365) : 0,
    trades: trades.length,
    winRate: trades.length ? wins.length / trades.length : 0,
    profitFactor: gl > 0 ? gw / gl : gw > 0 ? Infinity : 0,
    avgWinRoe: wins.length ? wins.reduce((a, b) => a + b.roe, 0) / wins.length : 0,
    avgLossRoe: losses.length ? losses.reduce((a, b) => a + b.roe, 0) / losses.length : 0,
    bestTradeRoe: trades.reduce((m, x) => Math.max(m, x.roe), -Infinity),
    liquidations: trades.filter((x) => x.exit === "liquidation").length,
    fees: trades.reduce((a, b) => a + b.feesPaid, 0),
    funding: trades.reduce((a, b) => a + b.fundingPaid, 0),
    busted,
    byYear,
  };
}

function prevEq(curve: EquityPoint[], t: number): number {
  let e = curve[0]?.equity ?? 0;
  for (const p of curve) {
    if (p.t >= t) break;
    e = p.equity;
  }
  return e;
}

/** Equal-split portfolio: sum of per-symbol curves on a shared daily grid. */
function combineCurves(results: SimResult[]): EquityPoint[] {
  const days = new Set<number>();
  for (const r of results) for (const p of r.curve) days.add(Math.floor(p.t / 86_400_000) * 86_400_000);
  const grid = [...days].sort((a, b) => a - b);
  return grid.map((d) => ({
    t: d,
    equity: results.reduce((sum, r) => {
      let e = r.startEquity;
      for (const p of r.curve) {
        if (p.t > d + 86_399_999) break;
        e = p.equity;
      }
      return sum + e;
    }, 0),
  }));
}

/* ───────────────────────────  Run  ─────────────────────────── */

const t0 = Date.now();
const base: Record<string, Series> = {};
const series: Record<string, Record<Timeframe, Series>> = {};
for (const sym of SYMBOLS) {
  const b = load15m(sym);
  base[sym] = b;
  series[sym] = { "1m": b, "15m": b, "1h": aggregate(b, "1h"), "4h": aggregate(b, "4h") };
  console.log(`${sym}: ${b.n} 15m bars ${new Date(b.t[0]).toISOString().slice(0, 10)} → ${new Date(b.t[b.n - 1]).toISOString().slice(0, 10)}`);
}

const fine: Record<string, Series | null> = {};
for (const sym of SYMBOLS) {
  fine[sym] = load1m(sym);
  console.log(fine[sym] ? `${sym} 1m: ${fine[sym]!.n} bars for intrabar exits` : `${sym} 1m: missing, using the path model`);
}
const fineFor = (sym: string) => fine[sym] ?? undefined;
const btc1m = fine.BTC;

const roster = arenaRoster();
const experiments = QUICK ? [] : experimentRoster();

function runAgent(spec: AgentSpec, startEquity: number) {
  const syms = spec.symbols.filter((x) => !VENUES[spec.venue].symbols || VENUES[spec.venue].symbols!.includes(x));
  const per = startEquity / syms.length;
  const results = syms.map((sym) => {
    const ts = Date.now();
    const r = simulate(spec, series[sym][spec.timeframe], { startEquity: per, fine: fineFor(sym) });
    console.log(`  ${spec.id.padEnd(22)} ${sym}  $${per.toFixed(0)} → $${r.endEquity.toFixed(2)}  ${r.trades.length} trades  ${((Date.now() - ts) / 1000).toFixed(1)}s`);
    return r;
  });
  const curve = combineCurves(results);
  const trades = results.flatMap((r) => r.trades);
  return {
    spec,
    results,
    curve,
    stats: curveStats(curve, trades, startEquity, results.every((r) => r.busted)),
    perSymbol: Object.fromEntries(results.map((r) => [r.symbol, curveStats(r.curve, r.trades, r.startEquity, r.busted)])),
    trades,
  };
}

console.log(`\nHeadline roster, $${START} split across symbols:`);
const headline = roster.map((spec) => runAgent(spec, START));
console.log(`\nExperiments:`);
const exp = experiments.map((spec) => runAgent(spec, START));

/* ── $START → $TARGET from every quarter start, BTC only ── */

function rollingTarget(spec: AgentSpec) {
  if (!spec.symbols.includes("BTC")) return null;
  const s = series.BTC[spec.timeframe];
  const barMs = TIMEFRAME_MS[spec.timeframe];
  const outcomes: Array<{ start: string; hit: boolean; busted: boolean; days: number | null; end: number }> = [];
  const first = new Date(s.t[0]);
  for (let y = first.getUTCFullYear(), m = first.getUTCMonth() + 1; ; m += QUICK ? 6 : 3) {
    if (m > 11) { y += Math.floor(m / 12); m %= 12; }
    const ts = Date.UTC(y, m, 1);
    if (ts > s.t[s.n - 1] - 90 * 86_400_000) break;
    const startIdx = Math.max(spec.warmup, Math.ceil((ts - s.t[0]) / barMs));
    const shifted: AgentSpec = { ...spec, warmup: startIdx };
    const r = simulate(shifted, s, { startEquity: START, bustBelow: 5, fine: fineFor("BTC") });
    const hitPoint = r.curve.find((p) => p.equity >= TARGET);
    outcomes.push({
      start: new Date(ts).toISOString().slice(0, 7),
      hit: !!hitPoint,
      busted: r.busted,
      days: hitPoint ? Math.round((hitPoint.t - ts) / 86_400_000) : null,
      end: r.endEquity,
    });
  }
  return {
    agentId: spec.id,
    runs: outcomes.length,
    hits: outcomes.filter((o) => o.hit).length,
    busts: outcomes.filter((o) => o.busted).length,
    medianDaysToHit: median(outcomes.filter((o) => o.days != null).map((o) => o.days!)),
    outcomes,
  };
}

function median(x: number[]): number | null {
  if (!x.length) return null;
  const s = [...x].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

console.log(`\n$${START} → $${TARGET} from rolling start dates (BTC):`);
const rolling = [...roster, ...experiments.filter((x) => /^(runner|pyramid)-/.test(x.id))]
  .filter((s) => !["memory"].includes(s.id) || !QUICK)
  .map((spec) => {
    const ts = Date.now();
    const r = rollingTarget(spec);
    if (r) console.log(`  ${spec.id.padEnd(22)} ${r.hits}/${r.runs} hit, ${r.busts} bust  ${((Date.now() - ts) / 1000).toFixed(0)}s`);
    return r;
  })
  .filter(Boolean);

/* ── break-even accuracy by timeframe ── */

function breakEven(s: Series, label: string) {
  let sum = 0;
  for (let i = 0; i < s.n; i++) sum += Math.abs(s.c[i] - s.o[i]) / s.o[i];
  const avgMove = sum / s.n;
  const taker = 2 * (VENUES.hyperliquid.feeRate + VENUES.hyperliquid.slippage);
  const maker = 2 * 0.00015;
  return {
    timeframe: label,
    bars: s.n,
    avgAbsMove: avgMove,
    takerRoundTrip: taker,
    breakEvenTaker: Math.min(1, 0.5 + taker / (2 * avgMove)),
    breakEvenMaker: Math.min(1, 0.5 + maker / (2 * avgMove)),
  };
}

/** Parse a symbol's 1m klines straight into typed arrays (about 3M rows
 *  for six years). Volume and funding are not needed for exit resolution. */
function load1m(symbol: string): Series | null {
  const dir = join(DATA, "raw", `${symbol}USDT`);
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.startsWith("1m-")).sort();
  } catch {
    return null;
  }
  if (!files.length) return null;
  let cap = files.length * 44_700;
  let t = new Float64Array(cap), o = new Float64Array(cap), h = new Float64Array(cap), l = new Float64Array(cap), c = new Float64Array(cap);
  let n = 0;
  for (const f of files) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line || line.charCodeAt(0) < 48 || line.charCodeAt(0) > 57) continue;
      if (n === cap) {
        cap *= 2;
        const grow = (x: Float64Array) => { const y = new Float64Array(cap); y.set(x); return y; };
        t = grow(t); o = grow(o); h = grow(h); l = grow(l); c = grow(c);
      }
      const p = line.split(",", 5);
      t[n] = +p[0]; o[n] = +p[1]; h[n] = +p[2]; l[n] = +p[3]; c[n] = +p[4];
      n++;
    }
  }
  const zeros = new Float64Array(n);
  return { symbol, tf: "1m", n, t: t.subarray(0, n), o: o.subarray(0, n), h: h.subarray(0, n), l: l.subarray(0, n), c: c.subarray(0, n), v: zeros, funding: zeros };
}

const oneMin = btc1m;
const breakEvens = [
  ...(oneMin ? [breakEven(oneMin, "1m")] : []),
  breakEven(series.BTC["15m"], "15m"),
  breakEven(series.BTC["1h"], "1h"),
  breakEven(series.BTC["4h"], "4h"),
];

/* ── hindsight "sure bets": a perfect 40x BTC call at 00:00 UTC ── */

function sureBets() {
  const s = series.BTC["15m"];
  const liq = VENUES.hyperliquid.liquidationMove("BTC", 40);
  const byYear: Record<string, { days: number; longDoubles: number; shortDoubles: number }> = {};
  for (let i = 0; i < s.n - 96; i++) {
    if (s.t[i] % 86_400_000 !== 0) continue;
    const y = String(new Date(s.t[i]).getUTCFullYear());
    byYear[y] ??= { days: 0, longDoubles: 0, shortDoubles: 0 };
    byYear[y].days++;
    const e = s.o[i];
    for (const side of ["long", "short"] as const) {
      for (let j = i; j < i + 96; j++) {
        const adverse = side === "long" ? s.l[j] <= e * (1 - liq) : s.h[j] >= e * (1 + liq);
        if (adverse) break;
        const fav = side === "long" ? s.h[j] >= e * 1.025 : s.l[j] <= e * 0.975;
        if (fav) {
          if (side === "long") byYear[y].longDoubles++;
          else byYear[y].shortDoubles++;
          break;
        }
      }
    }
  }
  return { liquidationMove: liq, rule: "40x from 00:00 UTC: +2.5% (doubles the margin) before -1.25% (liquidation) within 24h", byYear };
}
const hindsight = sureBets();

/* ───────────────────────────  Output  ─────────────────────────── */

const pack = (r: ReturnType<typeof runAgent>) => ({
  id: r.spec.id,
  name: r.spec.name,
  blurb: r.spec.blurb,
  timeframe: r.spec.timeframe,
  venue: VENUES[r.spec.venue].label,
  symbols: r.results.map((x) => x.symbol),
  stats: r.stats,
  perSymbol: r.perSymbol,
  curve: r.curve.filter((_, k) => k % 3 === 0 || k === r.curve.length - 1).map((p) => [p.t, Math.round(p.equity * 100) / 100]),
  exits: r.trades.reduce<Record<string, number>>((m, x) => ((m[x.exit] = (m[x.exit] ?? 0) + 1), m), {}),
  bestTrades: [...r.trades].sort((a, b) => b.pnl - a.pnl).slice(0, 5),
  worstTrades: [...r.trades].sort((a, b) => a.pnl - b.pnl).slice(0, 5),
});

const out = {
  generatedAt: new Date().toISOString(),
  startEquity: START,
  target: TARGET,
  data: Object.fromEntries(SYMBOLS.map((s) => [s, { from: base[s].t[0], to: base[s].t[base[s].n - 1], bars15m: base[s].n }])),
  agents: headline.map(pack),
  experiments: exp.map(pack),
  rolling,
  breakEvens,
  hindsight,
  runtimeSec: (Date.now() - t0) / 1000,
};
writeFileSync(join(DATA, "results.json"), JSON.stringify(out));

console.log(`\n${"agent".padEnd(26)}${"end $".padStart(12)}${"CAGR".padStart(9)}${"maxDD".padStart(8)}${"trades".padStart(8)}${"win%".padStart(7)}${"PF".padStart(6)}${"liqs".padStart(6)}${"fees $".padStart(10)}`);
for (const r of [...headline, ...exp]) {
  const s = r.stats;
  console.log(
    `${r.spec.id.padEnd(26)}${s.end.toFixed(0).padStart(12)}${(s.cagr * 100).toFixed(1).padStart(8)}%${(s.maxDrawdown * 100).toFixed(0).padStart(7)}%${String(s.trades).padStart(8)}${(s.winRate * 100).toFixed(0).padStart(6)}%${(Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : "inf").padStart(6)}${String(s.liquidations).padStart(6)}${s.fees.toFixed(0).padStart(10)}`,
  );
}
console.log("\nbreak-even direction accuracy (hold one bar):");
for (const b of breakEvens) console.log(`  ${b.timeframe.padEnd(4)} avg move ${(b.avgAbsMove * 100).toFixed(3)}%  taker ${(b.breakEvenTaker * 100).toFixed(1)}%  maker ${(b.breakEvenMaker * 100).toFixed(1)}%`);
console.log("\nhindsight 40x BTC days:", JSON.stringify(hindsight.byYear));
console.log(`\ndone in ${out.runtimeSec.toFixed(0)}s → ${join(DATA, "results.json")}`);
