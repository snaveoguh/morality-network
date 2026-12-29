/**
 * Paper test of the five proposed trading rules. Past prices only.
 *
 *   npx jiti scripts/rules-paper/run.ts <section> <market data dir> <out dir> [account dir ...]
 *
 * Sections: validate, real, tech15m, tech1h, tech4h, random, checks.
 * Account dirs hold the output of PR 38's fetch.py, oldest account first, and
 * must stay outside git. Output is aggregate only: percentages, R and bps.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildWorld, replayAlone, simulate, type Entry, type Feed, type SimResult, type World } from "./account";
import { loadMarket, lowerBound, type Bars, type Market } from "./data";
import { LIVE, LIVE_SETTINGS, closeQty, openPosition, sign, type Fees, type Position, type Rules, type Settings } from "./engine";
import { EXTRA_MARKETS, WATCH_MARKETS } from "./markets";
import { loadRoundTrips, type RoundTrip } from "./real-trades";
import { cutNetwork, technicalSignals } from "./signals";
import { bootMeanByWeek, bootTotal, bucketPnl, mean, netBpsOf, pairedDiff, quantile, rng, sum, summarise } from "./stats";
import { ALL, VARIANTS } from "./variants";

const [section, dataDir, outDir, ...accountDirs] = process.argv.slice(2);
if (!section || !dataDir || !outDir) throw new Error("usage: run.ts <section> <data dir> <out dir> [account dir ...]");
mkdirSync(outDir, { recursive: true });
cutNetwork();

const save = (name: string, data: unknown) => writeFileSync(join(outDir, `${name}.json`), JSON.stringify(data, null, 1));
const f = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "–");
const ci = ([a, b]: [number, number], d = 1) => `${f(a, d)} to ${f(b, d)}`;

/** The account's own tier: 4.5 / 1.5 bps. Builder-dex markets as observed on its fills. */
function feesOf(market: string): Fees {
  if (market === "xyz:GOLD") return { taker: 0.0009, maker: 0.0003 };
  if (market.startsWith("xyz:")) return { taker: 0.00009, maker: 0.00003 };
  return { taker: 0.00045, maker: 0.00015 };
}

function slice(b: Bars, from: number, to: number): Bars {
  const i = lowerBound(b.t, from), j = lowerBound(b.t, to);
  const cut = (x: Float64Array) => x.slice(i, j);
  return { dur: b.dur, n: j - i, t: cut(b.t), o: cut(b.o), h: cut(b.h), l: cut(b.l), c: cut(b.c), v: cut(b.v) };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const date = (t: number) => new Date(t).toISOString().slice(0, 10);

function markets(names: string[]): Map<string, Market> {
  const out = new Map<string, Market>();
  for (const n of names) { const m = loadMarket(dataDir, n); if (m) out.set(n, m); }
  return out;
}

const feedOf = (m: Market, segments: Bars[], slow = false): Feed => ({
  segments, structure: slow ? m.fourHourly : m.hourly, funding: m.funding, fees: feesOf(m.name),
});

/** Finest bars available at each date: 1h, then 15m, then 5m. */
function layered(ms: Map<string, Market>, layers: string[]) {
  const starts = layers.map((k) => Math.ceil(Math.max(...[...ms.values()].filter((m) => m.bars[k]).map((m) => m.bars[k].t[0])) / HOUR) * HOUR);
  starts[0] += 30 * HOUR; // history for ATR and swings
  const end = Math.floor(Math.min(...[...ms.values()].map((m) => m.bars["1h"].t[m.bars["1h"].n - 1] + HOUR)) / HOUR) * HOUR;
  const feeds = new Map([...ms].map(([n, m]) => [n, feedOf(m, layers.map((k, i) => slice(m.bars[k], starts[i], starts[i + 1] ?? end)))]));
  return { feeds, starts, end };
}

/* ─────────────────────────── Shared tables ─────────────────────────── */

type Row = { label: string; rs: SimResult[] };

const average = (maps: Array<Map<number, number>>): Map<number, number> => {
  const out = new Map<number, number>();
  for (const m of maps) for (const [k, v] of m) out.set(k, (out.get(k) ?? 0) + v / maps.length);
  return out;
};

/** One row per variant. With several paths per variant, figures are averages
 *  over the paths and the last column shows how far luck alone moves them. */
function table(title: string, base: SimResult[], rows: Row[], by: "week" | "day" = "week") {
  const baseBuckets = average(base.map((r) => bucketPnl(r, by)));
  const out = rows.map(({ label, rs }) => {
    const all = rs.map(summarise);
    const avg = (k: "netPct" | "maxDrawdownPct" | "trades" | "winRate" | "avgWinPct" | "avgLossPct" | "avgR" | "netBps" | "grossBps" | "feesPct" | "fundingPct" | "liquidations" | "turnover" | "makerMissed") => mean(all.map((x) => x[k]));
    const buckets = average(rs.map((r) => bucketPnl(r, by)));
    const diff = pairedDiff(buckets, baseBuckets);
    const nets = all.map((x) => x.netPct);
    return {
      label, paths: rs.length, netPct: avg("netPct"), netCi: bootTotal([...buckets.values()].filter((x) => x !== 0)),
      vsLive: sum(diff), vsLiveCi: bootTotal(diff), buckets: diff.length,
      beatsLiveOnPaths: (100 * nets.filter((x, i) => x > summarise(base[i]).netPct).length) / nets.length,
      pathLo: quantile(nets, 0.1), pathHi: quantile(nets, 0.9),
      maxDrawdownPct: avg("maxDrawdownPct"), trades: avg("trades"), winRate: avg("winRate"), avgWinPct: avg("avgWinPct"), avgLossPct: avg("avgLossPct"),
      avgR: avg("avgR"), netBps: avg("netBps"), grossBps: avg("grossBps"), feesPct: avg("feesPct"), fundingPct: avg("fundingPct"),
      liquidations: avg("liquidations"), makerMissed: avg("makerMissed"), turnover: avg("turnover"),
      exits: all[0].exits, skipped: all[0].skipped,
    };
  });
  console.log(`\n## ${title}${rows[0].rs.length > 1 ? ` (average of ${rows[0].rs.length} paths)` : ""}`);
  console.log("| Variant | Net % (95% CI) | vs current, pts (95% CI) | Max DD % | Trades | Win % | Avg win % | Avg loss % | Avg R | Net bps/$ | Gross bps/$ | Fees % | Funding % | Liq | Missed | Turnover | Paths 10–90% |");
  console.log("|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|");
  for (const x of out) {
    console.log(`| ${x.label} | ${f(x.netPct)} (${ci(x.netCi)}) | ${f(x.vsLive)} (${ci(x.vsLiveCi)}) | ${f(x.maxDrawdownPct)} | ${f(x.trades, 0)} | ${f(x.winRate, 0)} | ${f(x.avgWinPct, 2)} | ${f(x.avgLossPct, 2)} | ${f(x.avgR, 2)} | ${f(x.netBps)} | ${f(x.grossBps)} | ${f(x.feesPct)} | ${f(x.fundingPct)} | ${f(x.liquidations, 0)} | ${f(x.makerMissed, 0)} | ${f(x.turnover)} | ${f(x.pathLo)} to ${f(x.pathHi)} |`);
  }
  return out;
}

const variance = (x: number[]) => { const m = mean(x); return mean(x.map((v) => (v - m) ** 2)); };

/** Same trade, same size, different exits: the cleanest test of a rule. */
function perTrade(title: string, world: World, entries: Entry[], cfg: Settings, equity: number, variants = VARIANTS) {
  const run = (rules: Rules, c = cfg) => entries.map((e) => replayAlone(world, e, { ...rules, brakes: false }, c, Infinity, equity));
  const live = run(LIVE);
  const rows = variants.filter((v) => !v.rules.brakes || v.id === "all").map((v) => {
    const res = run(v.rules);
    const used = entries.map((e, i) => ({ t: e.t, p: res[i], l: live[i] })).filter((x) => x.l && typeof x.l !== "string" && x.p);
    const val = (p: Position | string | null) => (p && typeof p !== "string" ? netBpsOf(p) : 0); // not taken = 0
    const taken = used.filter((x) => typeof x.p !== "string");
    const missed = used.filter((x) => x.p === "missed");
    return {
      id: v.id, label: v.label, n: used.length, taken: taken.length, missed: missed.length,
      mean: mean(used.map((x) => val(x.p))), meanCi: bootMeanByWeek(used.map((x) => ({ t: x.t, x: val(x.p) }))),
      diff: mean(used.map((x) => val(x.p) - val(x.l))), diffCi: bootMeanByWeek(used.map((x) => ({ t: x.t, x: val(x.p) - val(x.l) }))),
      missedAsTaker: mean(missed.map((x) => val(x.l))), takenAsTaker: mean(taken.map((x) => val(x.l))),
      // trades needed to tell a 10 bps average gain from nothing (80% power, 5% test)
      tradesFor10bps: (7.85 * variance(used.map((x) => val(x.p) - val(x.l)))) / 100,
      avgR: mean(taken.map((x) => (x.p as Position).cash / ((x.p as Position).notional * (x.p as Position).stopPct))),
    };
  });
  console.log(`\n## ${title} (each entry on its own, no slots or brakes; bps of position; an entry not taken counts as 0)`);
  console.log("| Variant | Entries | Taken | Missed | Net bps (95% CI) | vs current (95% CI) | Avg R | Missed ones, had they been taker | Trades needed to see 10 bps |");
  console.log("|---|--:|--:|--:|---|---|--:|--:|--:|");
  for (const r of rows) console.log(`| ${r.label} | ${r.n} | ${r.taken} | ${r.missed} | ${f(r.mean)} (${ci(r.meanCi)}) | ${f(r.diff)} (${ci(r.diffCi)}) | ${f(r.avgR, 2)} | ${r.missed ? f(r.missedAsTaker) : "–"} | ${r.tradesFor10bps ? f(r.tradesFor10bps, 0) : "–"} |`);
  return rows;
}

function byMarket(rs: SimResult[]) {
  const trades = rs.flatMap((r) => r.trades);
  const out: Record<string, { n: number; bps: number; pct: number }> = {};
  for (const m of new Set(trades.map((p) => p.market))) {
    const t = trades.filter((p) => p.market === m);
    out[m] = { n: t.length / rs.length, bps: (1e4 * sum(t.map((p) => p.cash))) / sum(t.map((p) => p.notional)), pct: (100 * sum(t.map((p) => p.cash))) / rs[0].start / rs.length };
  }
  return out;
}

const SMALL: Settings = { ...LIVE_SETTINGS, positionUsd: (65 * 50) / 300, maxLeverage: 3, minAccountUsd: 0 };

/* ─────────────────────────── Real entries ─────────────────────────── */

const NODE109 = Date.UTC(2026, 11, 8, 17, 26); // when the current stops went live
const TAGGED_SINCE = Date.UTC(2026, 6, 1);

function realSetup(layers = ["1h", "15m", "5m"]) {
  const accounts = accountDirs.map((d) => loadRoundTrips(d));
  const ms = markets([...WATCH_MARKETS, ...EXTRA_MARKETS]);
  const { feeds, starts, end } = layered(ms, layers);
  const usable = (x: RoundTrip) => x.openT >= starts[0] && x.openT < end && (x.tagged || x.openT < TAGGED_SINCE) && feeds.has(x.market);
  const trips = accounts.map((a) => a.trips.filter(usable));
  const toEntry = (x: RoundTrip): Entry => ({ t: x.openT, market: x.market, side: x.side, price: x.entryPrice });
  return { accounts, trips, feeds, starts, end, toEntry, world: buildWorld(feeds, starts[0], end) };
}

function validate() {
  const { accounts, trips, world, toEntry, starts, end } = realSetup();
  const out: Record<string, unknown> = {};

  // A. fee and price arithmetic: the bot's own entries, exits and funding
  const all = accounts.flatMap((a) => a.trips);
  const rebuilt = all.map((x) => {
    const p = openPosition({
      market: x.market, side: x.side, t: x.openT, price: x.entryPrice, notional: x.notional, leverage: 5, marketMax: 10,
      stopPct: 0.04, fees: feesOf(x.market), maker: false, slippage: 0,
    });
    closeQty(p, p.qty, x.exitPrice, p.fees.taker);
    return p.cash + x.funding;
  });
  const traded = 2 * sum(all.map((x) => x.notional));
  out.arithmetic = {
    roundTrips: all.length,
    realNetBpsOfTraded: (1e4 * sum(all.map((x) => x.net))) / traded,
    modelNetBpsOfTraded: (1e4 * sum(rebuilt)) / traded,
    worstTradeGapBps: Math.max(...all.map((x, i) => (1e4 * Math.abs(rebuilt[i] - x.net)) / x.notional)),
  };

  // B. funding from public rates against funding actually paid
  const exitsFunded = trips.flat().map((x) => {
    const fd = world.feeds.get(x.market)!.funding.between(x.openT, x.closeT);
    return { real: (-1e4 * x.funding) / x.notional, model: 1e4 * fd * sign(x.side) };
  });
  out.funding = { realBps: mean(exitsFunded.map((x) => x.real)), modelBps: mean(exitsFunded.map((x) => x.model)) };

  // C. the live exit rules on the real entries, against the real exits
  const compare = (label: string, rows: RoundTrip[], cfg: Settings) => {
    const pairs = rows.map((x) => ({ x, p: replayAlone(world, toEntry(x), LIVE, { ...cfg, positionUsd: x.notional }) }))
      .filter((r): r is { x: RoundTrip; p: Position } => r.p != null && typeof r.p !== "string");
    const real = pairs.map(({ x }) => (1e4 * x.net) / x.notional);
    const model = pairs.map(({ p }) => netBpsOf(p));
    const mr = mean(real), mm = mean(model);
    const cov = mean(real.map((r, i) => (r - mr) * (model[i] - mm)));
    const sd = (v: number[], m: number) => Math.sqrt(mean(v.map((q) => (q - m) ** 2)));
    const close = pairs.filter(({ x, p }) => Math.abs(p.exitT! - x.closeT) <= HOUR).length;
    return {
      label, trades: pairs.length, realNetBps: mr, modelNetBps: mm, gapBps: mm - mr,
      correlation: cov / (sd(real, mr) * sd(model, mm)), medianAbsGapBps: quantile(real.map((r, i) => Math.abs(r - model[i])), 0.5),
      sameHourExit: close, realStops: pairs.filter(({ x }) => sign(x.side) * (x.exitPrice / x.entryPrice - 1) < -(cfg.stopPct - 0.001)).length,
      modelStops: pairs.filter(({ p }) => p.exit === "stop").length,
      bothStops: pairs.filter(({ x, p }) => p.exit === "stop" && sign(x.side) * (x.exitPrice / x.entryPrice - 1) < -(cfg.stopPct - 0.001)).length,
      realExitsUnder1h: pairs.filter(({ x }) => x.closeT - x.openT < HOUR).length,
      exits: Object.fromEntries([...new Set(pairs.map(({ p }) => p.exit!))].map((k) => [k, pairs.filter(({ p }) => p.exit === k).length])),
      // which reading of the trail do the real exits look like?
      realExitBetween05and25: pairs.filter(({ x }) => { const m = sign(x.side) * (x.exitPrice / x.entryPrice - 1); return m > 0.005 && m < 0.024; }).length,
      modelExitBetween05and25: pairs.filter(({ p }) => { const m = sign(p.side) * (p.exitPrice / p.entry - 1); return m > 0.005 && m < 0.024; }).length,
    };
  };
  const dec = trips[trips.length - 1];
  const now = dec.filter((x) => x.openT >= NODE109);
  const before = dec.filter((x) => x.openT < NODE109);
  const old: Settings = { ...LIVE_SETTINGS, stopPct: 0.02, trailPct: 0.015, trailActivatePct: 0.01, takeProfitPct: 0.067 };
  out.exits = [
    compare("since 8 Dec, trail as coded", now, LIVE_SETTINGS),
    compare("since 8 Dec, trail as described", now, { ...LIVE_SETTINGS, latchedTrail: true }),
    compare("4–8 Dec, that period's settings", before, old),
  ];
  // D. what the real stop fills cost past the trigger
  const past = now.map((x) => -sign(x.side) * (x.exitPrice / x.entryPrice - 1) - 0.04).filter((m) => m > -0.001).map((m) => 1e4 * m);
  out.stopOvershootBps = { n: past.length, median: quantile(past, 0.5), p90: quantile(past, 0.9), mean: mean(past) };
  out.period = { from: date(starts[0]), m15: date(starts[1]), m5: date(starts[2]), to: date(end) };
  console.log(JSON.stringify(out, null, 1));
  save("validate", out);
}

function real() {
  const { trips, world, feeds, starts, end, toEntry } = realSetup();
  const groups: Array<[string, RoundTrip[], number, number]> = [
    ["All real entries", trips.flat(), starts[0], end],
    ["Early: old account, Jun–Oct", trips[0], starts[0], Date.UTC(2026, 10, 1)],
    ["Late: new account, Dec", trips[1], Date.UTC(2026, 11, 4), end],
  ];
  const out: Record<string, unknown> = { starts: starts.map(date), end: date(end) };
  for (const [title, rows, from, to] of groups) {
    const w = buildWorld(feeds, Math.floor(from / HOUR) * HOUR, to);
    const entries = rows.map(toEntry);
    const go = (rules: Rules, cfg = LIVE_SETTINGS, eq = 300) => simulate({ world: w, entries, rules, cfg, startEquity: eq, liveBrakes: false });
    const base = go(LIVE);
    const by = title.startsWith("Late") ? "day" : "week";
    const res = VARIANTS.map((v) => ({ label: v.label, rs: [go(v.rules)] }));
    out[title] = { entries: entries.length, longs: entries.filter((e) => e.side === "long").length, table: table(`${title}: ${entries.length} entries, $300`, [base], res, by) };
    if (title.startsWith("All")) {
      out.markets = Object.fromEntries([["live", base], ["all", res.find((x) => x.label === "All five")!.rs[0]]].map(([k, r]) => [k as string, byMarket([r as SimResult])]));
      console.log("markets", JSON.stringify(out.markets));
      const small = VARIANTS.map((v) => ({ label: v.label, rs: [go(v.rules, SMALL, 50)] }));
      out.small = table(`${title}, $50 account, 3x cap, $10.83 positions`, small[0].rs, small);
      const same = go(LIVE, { ...SMALL, positionUsd: 65 }, 50);
      out.smallSame = table("… $50 account but positions left at $65", [same], [{ label: "Current settings", rs: [same] }]);
    }
    out[`${title} per trade`] = perTrade(title, world, entries, LIVE_SETTINGS, 300);
    const btc = feeds.get("BTC")!.segments;
    const px = (t: number) => { for (const b of btc) { const i = lowerBound(b.t, t); if (i < b.n && b.t[i] >= t) return b.o[i]; } const b = btc[btc.length - 1]; return b.c[b.n - 1]; };
    const hold = 100 * (px(to) / px(Math.ceil(from / HOUR) * HOUR) - 1);
    out[`${title} btc`] = hold;
    console.log(`BTC buy and hold: ${f(hold)}%`);
  }
  save("real", out);
}

/* ─────────────────────────── Technical signal only ─────────────────────────── */

const PATHS = Array.from({ length: 24 }, (_, i) => 100 + i);

async function techSetup(tf: "15m" | "1h" | "4h") {
  const ms = markets(WATCH_MARKETS);
  const slow = tf === "4h";
  const feeds = new Map([...ms].map(([n, m]) => [n, feedOf(m, [m.bars[tf]], slow)]));
  const btc = ms.get("BTC")!.bars[tf];
  const from = btc.t[0] + 100 * btc.dur;
  const to = btc.t[btc.n - 1] + btc.dur;
  const candidates = new Map<number, Entry[]>();
  const all: Array<{ e: Entry; c: number; s: number }> = [];
  for (const [n, m] of ms) for (const s of await technicalSignals(n, m.bars[tf])) {
    if (s.confidence < 0.82) continue; // TRADER_MIN_SIGNAL_CONFIDENCE
    all.push({ e: { t: s.t, market: n, side: s.side }, c: s.confidence, s: s.strength });
  }
  // engine.ts opens the single most confident market per cycle
  all.sort((a, b) => a.e.t - b.e.t || b.c - a.c || b.s - a.s);
  for (const x of all) candidates.set(x.e.t, [...(candidates.get(x.e.t) ?? []), x.e]);
  return { ms, feeds, candidates, from, to };
}

async function tech(tf: "15m" | "1h" | "4h") {
  const { ms, feeds, candidates, from, to } = await techSetup(tf);
  const mid = Math.floor((from + to) / 2 / DAY) * DAY;
  const windows: Array<[string, number, number]> = [["Whole period", from, to], ["Early half", from, mid], ["Late half", mid, to]];
  if (tf === "4h") for (const y of [2024, 2025, 2026]) windows.push([String(y), Math.max(from, Date.UTC(y, 0, 1)), Math.min(to, Date.UTC(y + 1, 0, 1))]);
  const out: Record<string, unknown> = { from: date(from), to: date(to), markets: ms.size };
  for (const [name, a, b] of windows) {
    const world = buildWorld(feeds, a, b);
    // One early exit changes which trade fills the slot, and every trade after
    // it, so a single run per variant mostly ranks luck. Each variant runs over
    // the same set of paths; on each path a random 20% of signals is dropped.
    const thinned = PATHS.map((seed) => {
      const r = rng(seed);
      return new Map([...candidates].filter(([t]) => t >= a && t < b).map(([t, list]) => [t, list.filter(() => r() >= 0.2)]));
    });
    // no dollar floor on the account: a halted bot would hide later losses
    const go = (rules: Rules, cfg: Settings, eq: number) => thinned.map((c) => simulate({ world, candidates: c, rules, cfg, startEquity: eq, liveBrakes: true }));
    const cfg = { ...LIVE_SETTINGS, minAccountUsd: 0 };
    const res = VARIANTS.map((v) => ({ label: v.label, rs: go(v.rules, cfg, 300) }));
    out[name] = table(`Technical signal, ${tf} bars, ${name} ${date(a)} → ${date(b)}, $300`, res[0].rs, res);
    const btc = ms.get("BTC")!.bars[tf];
    const hold = 100 * (btc.c[lowerBound(btc.t, b) - 1] / btc.o[lowerBound(btc.t, a)] - 1);
    out[`${name} btc`] = hold;
    console.log(`BTC buy and hold: ${f(hold)}%`);
    if (name === "Whole period") {
      out.byMarket = { live: byMarket(res[0].rs), all: byMarket(res.find((x) => x.label === "All five")!.rs) };
      const entries = res[0].rs[0].trades.map((p): Entry => ({ t: p.entryT, market: p.market, side: p.side }));
      out.perTrade = perTrade(`Technical signal, ${tf} bars`, world, entries, cfg, 300);
      const small = VARIANTS.map((v) => ({ label: v.label, rs: go(v.rules, SMALL, 50) }));
      out.small = table(`Technical signal, ${tf} bars, $50, 3x cap, $10.83 positions`, small[0].rs, small);
      out.randomEntries = randomTest(`technical ${tf}`, world, entries, a, b, cfg);
    }
  }
  save(`tech${tf}`, out);
}

/* ─────────────────────────── Random entries ─────────────────────────── */

const SEEDS = 200;

/** Same number of entries, same markets, same long/short mix, random times and
 *  pairing. Tells apart "the exits work" from "the entries were good". */
function randomTest(title: string, world: World, entries: Entry[], from: number, to: number, cfg: Settings) {
  const grid = world.grid.map((g) => g.t).filter((t) => t >= from && t < to - DAY);
  const rows = [["Current settings", LIVE], ["All five", ALL]].map(([label, rules]) => {
    const score = (list: Entry[]) => {
      const r = list.map((e) => replayAlone(world, e, { ...(rules as Rules), brakes: false }, cfg, to));
      return mean(r.filter((p): p is Position => p != null && typeof p !== "string").map(netBpsOf));
    };
    const actual = score(entries);
    const draws: number[] = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const r = rng(seed);
      const sides = entries.map((e) => e.side);
      for (let i = sides.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [sides[i], sides[j]] = [sides[j], sides[i]]; }
      draws.push(score(entries.map((e, i) => ({ t: grid[Math.floor(r() * grid.length)], market: e.market, side: sides[i] }))));
    }
    return {
      label, actual, randomMean: mean(draws), randomLo: quantile(draws, 0.025), randomHi: quantile(draws, 0.975),
      beats: (100 * draws.filter((d) => d < actual).length) / draws.length,
    };
  });
  console.log(`\n## Random entries, ${title}: ${entries.length} entries × ${SEEDS} seeds, net bps per trade`);
  console.log("| Exits | These entries | Random entries, mean (95% range) | Beats % of random |\n|---|--:|---|--:|");
  for (const r of rows) console.log(`| ${r.label} | ${f(r.actual)} | ${f(r.randomMean)} (${f(r.randomLo)} to ${f(r.randomHi)}) | ${f(r.beats, 0)} |`);
  return rows;
}

function randomReal() {
  const { trips, world, starts, toEntry } = realSetup();
  const oldTo = Math.max(...trips[0].map((x) => x.openT)) + 2 * DAY;
  const newFrom = Math.min(...trips[1].map((x) => x.openT));
  const newTo = world.grid[world.grid.length - 1].t;
  save("random", {
    early: randomTest("real entries Jun–Oct", world, trips[0].map(toEntry), starts[0], oldTo, LIVE_SETTINGS),
    late: randomTest("real entries Dec", world, trips[1].map(toEntry), newFrom, newTo, LIVE_SETTINGS),
  });
}

/* ─────────────────────────── Checks ─────────────────────────── */

async function checks() {
  const out: Record<string, unknown> = {};
  const { trips, feeds, starts, end, toEntry } = realSetup();
  const entries = trips.flat().map(toEntry);
  const world = buildWorld(feeds, starts[0], end);
  const go = (rules: Rules, cfg: Settings, w = world, list = entries) => simulate({ world: w, entries: list, rules, cfg, startEquity: 300, liveBrakes: false });
  const pick = VARIANTS.filter((v) => ["live", "only1", "only2", "only3", "only4", "only5", "all"].includes(v.id));

  // A. assumptions I had to make, moved one at a time
  const alt: Array<[string, Settings]> = [
    ["as reported", LIVE_SETTINGS],
    ["slippage doubled", { ...LIVE_SETTINGS, slippage: 0.0004, stopSlippage: 0.001 }],
    ["maker needs 10 bps through", { ...LIVE_SETTINGS, makerThrough: 0.001 }],
    ["trail stays armed as described", { ...LIVE_SETTINGS, latchedTrail: true }],
    ["entry bar checked in full", { ...LIVE_SETTINGS, entryBar: "full" }],
  ];
  out.assumptions = alt.map(([label, cfg]) => ({ label, net: Object.fromEntries(pick.map((v) => [v.label, summarise(go(v.rules, cfg)).netPct])) }));
  console.log("\n## Net % on real entries under other assumptions");
  console.log(`| Assumption | ${pick.map((v) => v.label).join(" | ")} |\n|---|${pick.map(() => "--:|").join("")}`);
  for (const a of out.assumptions as Array<{ label: string; net: Record<string, number> }>) console.log(`| ${a.label} | ${Object.values(a.net).map((x) => f(x)).join(" | ")} |`);

  // B. does bar size change the answer? same December entries on 5m, 15m and 1h bars
  const late = trips[1].filter((x) => x.openT >= starts[2]).map(toEntry);
  out.resolution = [["5m", ["1h", "15m", "5m"]], ["15m", ["1h", "15m"]], ["1h", ["1h"]]].map(([label, layers]) => {
    const s = realSetup(layers as string[]);
    const w = buildWorld(s.feeds, starts[2], end);
    return { label, net: Object.fromEntries(pick.map((v) => [v.label, summarise(go(v.rules, LIVE_SETTINGS, w, late)).netPct])) };
  });
  console.log(`\n## Same ${late.length} entries, different bar size, net %`);
  for (const a of out.resolution as Array<{ label: string; net: Record<string, number> }>) console.log(`| ${a.label} | ${Object.values(a.net).map((x) => f(x)).join(" | ")} |`);

  // C. 4h bars against 1h bars on the same dates and entries
  const slow = await techSetup("4h");
  const from1h = slow.ms.get("BTC")!.bars["1h"].t[0] + 30 * HOUR;
  const list = [...slow.candidates.entries()].filter(([t]) => t >= from1h).map(([, c]) => c[0]);
  const cfg = { ...LIVE_SETTINGS, minAccountUsd: 0 };
  out.fourHour = [["4h bars", "4h", true], ["1h bars", "1h", false]].map(([label, tf, sl]) => {
    const fd = new Map([...slow.ms].map(([n, m]) => [n, feedOf(m, [m.bars[tf as string]], sl as boolean)]));
    const w = buildWorld(fd, from1h, slow.to);
    return { label, bps: Object.fromEntries(pick.filter((v) => v.id !== "only5").map((v) => [v.label, mean(list.map((e) => replayAlone(w, e, { ...v.rules, brakes: false }, cfg)).filter((p): p is Position => p != null && typeof p !== "string").map(netBpsOf))])) };
  });
  console.log(`\n## Same ${list.length} technical entries on 4h and 1h bars, net bps per trade`);
  for (const a of out.fourHour as Array<{ label: string; bps: Record<string, number> }>) console.log(`| ${a.label} | ${Object.entries(a.bps).map(([k, x]) => `${k} ${f(x)}`).join(" | ")} |`);

  // D. how often does a real 2-minute post-only window fill?
  const ms = markets(WATCH_MARKETS);
  const fill: Record<string, { n: number; first: number; requoted: number }> = {};
  for (const [n, m] of ms) {
    const b = m.bars["1m"];
    if (!b) continue;
    let k = 0, a1 = 0, a2 = 0;
    for (let i = 0; i + 3 < b.n; i += 15) for (const s of [1, -1]) {
      k++;
      const through = (px: number, j: number) => (s > 0 ? b.l[j] < px * 0.9999 : b.h[j] > px * 1.0001);
      const p0 = b.o[i];
      const first = through(p0, i) || through(p0, i + 1);
      // re-quoted at the next minute's price, given up past 0.3% away
      const p1 = b.o[i + 1];
      const re = through(p0, i) || (Math.abs(p1 / p0 - 1) <= 0.003 && through(p1, i + 1));
      if (first) a1++;
      if (re) a2++;
    }
    fill[n] = { n: k, first: (100 * a1) / k, requoted: (100 * a2) / k };
  }
  out.makerFill = { markets: fill, first: mean(Object.values(fill).map((x) => x.first)), requoted: mean(Object.values(fill).map((x) => x.requoted)) };
  console.log("\n## Post-only fill rate in a true 2-minute window (1m bars)", JSON.stringify({ first: (out.makerFill as { first: number }).first, requoted: (out.makerFill as { requoted: number }).requoted, BTC: fill.BTC, ZEC: fill.ZEC }));

  // E. not one of the five rules: the live trail as coded against as described
  const hourly = await techSetup("1h");
  const hourWorld = buildWorld(hourly.feeds, hourly.from, hourly.to);
  const hourList = [...hourly.candidates.values()].map((c) => c[0]).filter((_, i) => i % 6 === 0);
  out.trail = ([["real entries", world, entries], ["technical signal, 1h bars, every sixth bar", hourWorld, hourList]] as Array<[string, World, Entry[]]>).map(([label, w, es]) => {
    const both = es.map((e) => [replayAlone(w, e, LIVE, cfg), replayAlone(w, e, LIVE, { ...cfg, latchedTrail: true })]);
    const rows = both.map(([a, b], i) => ({ t: es[i].t, a, b })).filter((x): x is { t: number; a: Position; b: Position } => typeof x.a === "object" && x.a != null && typeof x.b === "object" && x.b != null);
    return {
      label, n: rows.length, coded: mean(rows.map((x) => netBpsOf(x.a))), described: mean(rows.map((x) => netBpsOf(x.b))),
      diffCi: bootMeanByWeek(rows.map((x) => ({ t: x.t, x: netBpsOf(x.b) - netBpsOf(x.a) }))),
      // in profit by the activation level, then not protected by the trail
      reachedActivation: rows.filter((x) => x.a.best >= cfg.trailActivatePct).length,
      reachedThenStopped: rows.filter((x) => x.a.best >= cfg.trailActivatePct && x.a.exit === "stop").length,
    };
  });
  console.log("\n## Live trail, as coded against as described", JSON.stringify(out.trail));

  // F. leverage on a fixed position size
  out.leverage = [3, 5, 10, 20, 40].map((lev) => {
    const rows = entries.map((e) => {
      const p = replayAlone(world, e, LIVE, { ...LIVE_SETTINGS, marginMode: "isolated", forceLeverage: lev });
      return typeof p === "string" ? null : p;
    }).filter((p): p is Position => p != null);
    const s = rows.map((p) => p.cash);
    return { lev, netPct: (100 * sum(s)) / 300, liquidations: rows.filter((p) => p.exit === "liquidation").length, catastrophic: rows.filter((p) => p.exit === "catastrophic").length, marginPct: (100 * 65) / lev / 300 };
  });
  console.log("\n## Same $65 positions at other leverage (isolated margin, stop inside or not)", JSON.stringify(out.leverage));
  save("checks", out);
}

const SECTIONS: Record<string, () => unknown> = {
  validate, real, tech15m: () => tech("15m"), tech1h: () => tech("1h"), tech4h: () => tech("4h"), random: randomReal, checks,
};
if (!SECTIONS[section]) throw new Error(`unknown section ${section}`);
void (async () => { await SECTIONS[section](); })().catch((err) => { console.error(err); process.exit(1); });
