/** The account around the positions: slots, sizing, brakes, equity, and the
 *  one-trade-at-a-time replay used to compare exits like for like. */

import { FundingBook, StructureBook, barAt, lowerBound, type Bars } from "./data";
import {
  RULE, openPosition, rMultiple, safeLeverage, sign, stepPosition, structureStopPct, unrealised,
  type Fees, type Position, type Rules, type Settings, type Side, type Structure,
} from "./engine";
import { maxLeverage } from "./markets";

export interface Entry {
  t: number;
  market: string;
  side: Side;
  /** real fill price; absent → the open of the bar at t */
  price?: number;
  tag?: string;
}

export interface Feed {
  /** bars used to walk positions, oldest first; may change resolution over time */
  segments: Bars[];
  structure: StructureBook;
  funding: FundingBook;
  fees: Fees;
}

export interface World {
  feeds: Map<string, Feed>;
  /** step grid: every bar start of any market, with its length */
  grid: Array<{ t: number; dur: number }>;
}

export function buildWorld(feeds: Map<string, Feed>, from: number, to: number): World {
  const steps = new Map<number, number>();
  for (const f of feeds.values()) {
    for (const b of f.segments) for (let i = 0; i < b.n; i++) if (b.t[i] >= from && b.t[i] + b.dur <= to) steps.set(b.t[i], b.dur);
  }
  return { feeds, grid: [...steps].map(([t, dur]) => ({ t, dur })).sort((a, b) => a.t - b.t) };
}

function findBar(f: Feed, t: number): { b: Bars; i: number } | null {
  for (const b of f.segments) {
    if (b.n === 0 || t < b.t[0] || t >= b.t[b.n - 1] + b.dur) continue;
    const i = lowerBound(b.t, t + 1) - 1;
    if (t < b.t[i] + b.dur) return { b, i };
  }
  return null;
}

/* ─────────────────────────── Deciding a trade ─────────────────────────── */

export interface Plan {
  notional: number;
  stopPct: number;
  leverage: number;
}

/** Size, stop and leverage for one entry, or the reason it is not taken. */
export function planTrade(
  rules: Rules, cfg: Settings, equity: number, market: string, side: Side, price: number, st: Structure, leverageCap = Infinity,
): Plan | string {
  const cap = Math.min(cfg.maxLeverage, maxLeverage(market), leverageCap);
  if (!rules.riskSizing) {
    const ratio = rules.exchangeStop ? RULE.liqToStop : 1.5; // leverage.ts keeps 1.5×
    const leverage = cfg.forceLeverage ?? Math.min(cap, safeLeverage(cfg.stopPct, ratio));
    return leverage < 1 ? "leverage" : { notional: Math.max(cfg.positionUsd, cfg.minOrderUsd), stopPct: cfg.stopPct, leverage };
  }
  const stopPct = structureStopPct(side, price, st);
  if (stopPct == null) return "stop-too-wide";
  const leverage = Math.min(cap, RULE.leverageCap, safeLeverage(stopPct, RULE.liqToStop));
  if (leverage < 1) return "leverage";
  let notional = Math.min((equity * RULE.riskPct) / stopPct, cfg.positionUsd);
  if (notional < cfg.minOrderUsd) {
    // raising to the exchange minimum is allowed only up to the hard risk limit
    if (cfg.minOrderUsd * stopPct > equity * RULE.riskPctMax) return "under-minimum";
    notional = cfg.minOrderUsd;
  }
  return { notional, stopPct, leverage };
}

/** Post-only order at `price`: does this bar trade through it? */
const makerFills = (side: Side, price: number, extreme: number, through: number): boolean =>
  sign(side) * (extreme - price * (1 - sign(side) * through)) < 0;

/* ─────────────────────────── Account simulation ─────────────────────────── */

export interface SimInput {
  world: World;
  /** entries that arrive by themselves (the replay of real trades) … */
  entries?: Entry[];
  /** … or ranked candidates per bar start, at most one opened per bar */
  candidates?: Map<number, Entry[]>;
  rules: Rules;
  cfg: Settings;
  startEquity: number;
  /** the live bot's own breaker and per-market gate; real entries already carry them */
  liveBrakes: boolean;
}

export interface SimResult {
  trades: Position[];
  /** entries not taken, by reason */
  skipped: Record<string, number>;
  missed: Entry[];
  /** equity marked at every bar close */
  curve: Array<{ t: number; equity: number }>;
  start: number;
  end: number;
}

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const dayOf = (t: number) => Math.floor(t / DAY);
/** weeks start on Monday 00:00 UTC (1 Jan 1970 was a Thursday) */
export const weekOf = (t: number) => Math.floor((t + 3 * DAY) / WEEK);

export function simulate(input: SimInput): SimResult {
  const { world, rules, cfg } = input;
  let cash = input.startEquity;
  let equity = cash;
  const open: Position[] = [];
  const trades: Position[] = [];
  const missed: Entry[] = [];
  const skipped: Record<string, number> = {};
  const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const curve: SimResult["curve"] = [];
  const price = new Map<string, number>();
  const counted = new Map<Position, number>();

  // brakes
  const entryTimes: number[] = [];
  const fillTimes: number[] = [];
  let closedR = 0;
  let day = -1, week = -1;
  let dayEq = cash, weekEq = cash, dayR = 0, weekR = 0;
  let dayStop = false, weekStop = false;
  let pauseUntil = 0, streak = 0, liqUntil = 0, liqCapUntil = 0;
  const symbolStreak = new Map<string, number>();
  const symbolUntil = new Map<string, number>();
  // live breaker and gate (engine.ts, trade-journal.ts)
  let liveStreak = 0, livePause = 0;
  const journal = new Map<string, Array<{ t: number; pnl: number }>>();

  const entries = [...(input.entries ?? [])].sort((a, b) => a.t - b.t);
  let next = 0;
  let resting: Array<{ e: Entry; price: number }> = [];

  const booked = new Map<Position, number>();
  const settle = (p: Position) => { cash += p.cash - (booked.get(p) ?? 0); booked.set(p, p.cash); };

  const blocked = (market: string, t: number): string | null => {
    if (open.some((p) => p.market === market)) return "already-open";
    if (open.length >= cfg.maxOpen) return "slots-full";
    if (equity < cfg.minAccountUsd) return "account-too-small";
    if (input.liveBrakes) {
      if (!rules.brakes && t < livePause) return "live-breaker";
      const last = (journal.get(market) ?? []).slice(-5);
      if (last.length >= 3 && t - last[last.length - 1].t < 48 * 3_600_000) {
        const net = last.reduce((a, x) => a + x.pnl, 0);
        const lost = last.slice(-3).every((x) => x.pnl < 0);
        // the $2 gate is sized for a $65 position; scale it with the position
        if (net <= -2 * (cfg.positionUsd / 65) || lost) return "live-symbol-gate";
      }
    }
    if (rules.brakes) {
      if (dayStop) return "day-loss";
      if (weekStop) return "week-loss";
      if (t < pauseUntil) return "loss-streak";
      if (t < liqUntil) return "after-liquidation";
      if (t < (symbolUntil.get(market) ?? 0)) return "market-streak";
      const since = (list: number[], ms: number) => list.length - lowerBound(list, t - ms);
      if (since(entryTimes, DAY) >= RULE.entriesPerDay) return "entries-per-day";
      if (since(entryTimes, 3_600_000) >= RULE.entriesPerHour) return "entries-per-hour";
      if (since(fillTimes, DAY) >= RULE.fillsPerDay) return "fills-per-day";
    }
    return null;
  };

  const place = (e: Entry, t: number, px: number, maker: boolean): boolean => {
    const f = world.feeds.get(e.market)!;
    const st = f.structure.at(t);
    if (!st) { skip("no-history"); return false; }
    const plan = planTrade(rules, cfg, equity, e.market, e.side, px, st, rules.brakes && t < liqCapUntil ? RULE.liqLeverageCap : Infinity);
    if (typeof plan === "string") { skip(plan); return false; }
    const used = open.reduce((a, p) => a + (p.qty * p.entry) / p.leverage, 0);
    if (used + plan.notional / plan.leverage > equity) { skip("no-margin"); return false; }
    const p = openPosition({
      market: e.market, side: e.side, t, price: px, notional: plan.notional, leverage: plan.leverage,
      marketMax: maxLeverage(e.market), stopPct: plan.stopPct, fees: f.fees, maker,
      slippage: e.price != null ? 0 : cfg.slippage, tag: e.tag,
    });
    open.push(p);
    settle(p);
    entryTimes.push(t);
    // exits are stamped at bar end; keep the list sorted for the 24h count
    fillTimes.push(Math.max(t, fillTimes[fillTimes.length - 1] ?? 0));
    return true;
  };

  const onClose = (p: Position) => {
    trades.push(p);
    const t = p.exitT!;
    closedR += rMultiple(p);
    const lost = p.cash < 0;
    const list = journal.get(p.market) ?? [];
    list.push({ t, pnl: p.cash });
    journal.set(p.market, list);
    liveStreak = lost ? liveStreak + 1 : 0;
    if (liveStreak >= 2) { livePause = t + 3_600_000; liveStreak = 0; }
    streak = lost ? streak + 1 : 0;
    if (streak >= RULE.accountStreak) { pauseUntil = t + RULE.streakPauseMs; streak = 0; }
    const own = lost ? (symbolStreak.get(p.market) ?? 0) + 1 : 0;
    symbolStreak.set(p.market, own >= RULE.symbolStreak ? 0 : own);
    if (own >= RULE.symbolStreak) symbolUntil.set(p.market, t + RULE.streakPauseMs);
    if (p.exit === "liquidation") { liqUntil = t + RULE.liqPauseMs; liqCapUntil = t + RULE.liqLeverageMs; }
  };

  for (const { t, dur } of world.grid) {
    const end = t + dur;
    if (dayOf(t) !== day) { day = dayOf(t); dayEq = equity; dayR = markR(); dayStop = false; }
    if (weekOf(t) !== week) { week = weekOf(t); weekEq = equity; weekR = markR(); weekStop = false; }

    const bars = new Map<string, { b: Bars; i: number }>();
    const barFor = (m: string) => {
      let hit = bars.get(m);
      if (!hit) {
        const f = world.feeds.get(m);
        const found = f ? findBar(f, t) : null;
        if (!found) return null;
        hit = found;
        bars.set(m, hit);
      }
      return hit;
    };

    // ranked candidates act at the open of this bar
    for (const e of input.candidates?.get(t) ?? []) {
      const why = blocked(e.market, t);
      if (why) { skip(why); continue; }
      const hit = barFor(e.market);
      if (!hit) continue;
      const px = hit.b.o[hit.i];
      if (rules.makerFirst) {
        const ext = e.side === "long" ? hit.b.l[hit.i] : hit.b.h[hit.i];
        if (!makerFills(e.side, px, ext, cfg.makerThrough)) { skip("maker-missed"); missed.push(e); break; }
      }
      place(e, t, px, rules.makerFirst);
      break; // one new entry per cycle
    }

    // maker orders left over from the previous bar get this whole bar to fill
    for (const { e, price: px } of resting) {
      const hit = barFor(e.market);
      const ext = hit ? (e.side === "long" ? hit.b.l[hit.i] : hit.b.h[hit.i]) : px;
      if (makerFills(e.side, px, ext, cfg.makerThrough)) {
        const why = blocked(e.market, t);
        if (why) skip(why);
        else place(e, t, px, true);
      } else { skip("maker-missed"); missed.push(e); }
    }
    resting = [];

    const step = (p: Position) => {
      const hit = barFor(p.market);
      if (!hit) return;
      const f = world.feeds.get(p.market)!;
      const bar = barAt(hit.b, hit.i);
      const done = stepPosition(p, bar, rules, cfg, f.structure.at(t)!, f.funding.between(Math.max(t, p.entryT), end));
      settle(p);
      for (let k = counted.get(p) ?? 1; k < p.fills; k++) fillTimes.push(end);
      counted.set(p, p.fills);
      price.set(p.market, bar.c);
      if (done) onClose(p);
    };
    // cross margin: did the market open with the account under maintenance?
    const crossCheck = (at: (p: Position, b: Bars, i: number) => number) => {
      if (cfg.marginMode !== "cross" || open.length === 0) return;
      let low = cash, maint = 0;
      for (const p of open) {
        const hit = barFor(p.market);
        const px = hit ? at(p, hit.b, hit.i) : p.entry;
        low += unrealised(p, px);
        maint += (p.qty * px) / (2 * p.marketMax);
      }
      if (low >= maint) return;
      const loss = Math.max(0, cash) / open.length; // everything left is gone
      for (const p of open) {
        p.cash -= loss; p.gross -= loss; p.qty = 0; p.exit = "liquidation"; p.exitT = end;
        settle(p);
        onClose(p);
      }
      prune();
      equity = cash;
    };
    crossCheck((p, b, i) => (p.entryT <= t ? b.o[i] : p.entry));

    for (const p of open) step(p);
    prune();

    // real entries land inside the bar, after whatever closed in it
    while (next < entries.length && entries[next].t < end) {
      const e = entries[next++];
      if (e.t < t) { skip("no-bar"); continue; }
      const hit = barFor(e.market);
      if (!hit) { skip("no-bar"); continue; }
      const why = blocked(e.market, e.t);
      if (why) { skip(why); continue; }
      const px = e.price ?? hit.b.o[hit.i];
      if (rules.makerFirst && !makerFills(e.side, px, hit.b.c[hit.i], cfg.makerThrough)) { resting.push({ e, price: px }); continue; }
      if (place(e, e.t, px, rules.makerFirst)) step(open[open.length - 1]);
    }
    prune();

    equity = cash + open.reduce((a, p) => a + unrealised(p, price.get(p.market) ?? p.entry), 0);

    // … or did the worst prices of this bar, all at once?
    crossCheck((p, b, i) => (p.side === "long" ? b.l[i] : b.h[i]));
    curve.push({ t: end, equity });

    if (rules.brakes) {
      const r = markR();
      if (equity - dayEq <= -RULE.dayLossPct * dayEq || r - dayR <= -RULE.dayLossR) dayStop = true;
      if (equity - weekEq <= -RULE.weekLossPct * weekEq || r - weekR <= -RULE.weekLossR) weekStop = true;
    }
  }

  // close what is left at the last price
  for (const p of open) {
    const px = price.get(p.market) ?? p.entry;
    finishAtEnd(p, px, cfg, world.grid[world.grid.length - 1].t);
    settle(p);
    trades.push(p);
  }
  return { trades, skipped, missed, curve, start: input.startEquity, end: cash };

  function markR(): number {
    return closedR + open.reduce((a, p) => a + rMultiple(p, price.get(p.market) ?? p.entry), 0);
  }
  function prune() {
    for (let k = open.length - 1; k >= 0; k--) if (open[k].exitT != null) open.splice(k, 1);
  }
}

function finishAtEnd(p: Position, px: number, cfg: Settings, t: number): void {
  const s = sign(p.side);
  const fill = px * (1 - s * cfg.slippage);
  const fee = p.qty * fill * p.fees.taker;
  const pnl = p.qty * (fill - p.entry) * s;
  p.gross += pnl; p.feesPaid += fee; p.cash += pnl - fee; p.traded += p.qty * fill; p.fills += 1;
  p.qty = 0; p.exit = "end"; p.exitT = t; p.exitPrice = fill;
}

/* ─────────────────────────── One trade on its own ─────────────────────────── */

/** Replay one entry with no slots, no brakes and a fixed size, so two sets of
 *  exits can be compared on exactly the same trade. Null = not taken. */
export function replayAlone(
  world: World, e: Entry, rules: Rules, cfg: Settings, until = Infinity, equity = 300,
): Position | "missed" | "skipped" | null {
  const f = world.feeds.get(e.market);
  const first = f ? findBar(f, e.t) : null;
  if (!f || !first) return null;
  let px = e.price ?? first.b.o[first.i];
  let t = e.t;
  let seg = f.segments.indexOf(first.b);
  let i = first.i;
  if (rules.makerFirst) {
    const whole = first.b.t[i] >= e.t;
    const ext = whole ? (e.side === "long" ? first.b.l[i] : first.b.h[i]) : first.b.c[i];
    if (!makerFills(e.side, px, ext, cfg.makerThrough)) {
      if (whole || i + 1 >= first.b.n) return "missed";
      i += 1;
      if (!makerFills(e.side, px, e.side === "long" ? first.b.l[i] : first.b.h[i], cfg.makerThrough)) return "missed";
      t = first.b.t[i];
    }
  }
  const st = f.structure.at(t);
  if (!st) return null;
  const plan = planTrade(rules, cfg, equity, e.market, e.side, px, st);
  if (typeof plan === "string") return "skipped";
  px = e.price ?? px;
  const p = openPosition({
    market: e.market, side: e.side, t, price: px, notional: plan.notional, leverage: plan.leverage,
    marketMax: Math.max(maxLeverage(e.market), cfg.forceLeverage ?? 0), stopPct: plan.stopPct, fees: f.fees, maker: rules.makerFirst,
    slippage: e.price != null ? 0 : cfg.slippage, tag: e.tag,
  });
  let last = px;
  let lastT = t;
  for (; seg < f.segments.length; seg++, i = 0) {
    const b = f.segments[seg];
    if (b.n && b.t[b.n - 1] + b.dur <= lastT) continue;
    if (i === 0) i = Math.max(0, lowerBound(b.t, lastT));
    for (; i < b.n; i++) {
      const bar = barAt(b, i);
      if (bar.t + bar.dur > until) { finishAtEnd(p, last, cfg, lastT); return p; }
      if (stepPosition(p, bar, rules, cfg, f.structure.at(bar.t)!, f.funding.between(Math.max(bar.t, p.entryT), bar.t + bar.dur))) return p;
      last = bar.c;
      lastT = bar.t + bar.dur;
    }
  }
  finishAtEnd(p, last, cfg, lastT);
  return p;
}
