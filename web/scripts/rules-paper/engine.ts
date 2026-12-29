/**
 * Paper-test engine: one position at a time (`stepPosition`) and a multi-market
 * account around it (`simulate`). Past prices only. Nothing here can reach an
 * exchange: it takes arrays in and gives numbers back.
 *
 * Grown from the agent arena engine (feat/agent-arena). The arena engine runs
 * one market with one all-or-nothing exit, so it cannot express partial exits,
 * a first hour without a stop, shared position slots or account brakes. What it
 * got wrong is listed in docs/trading-review/RULES_PAPER_TEST.md.
 *
 * Order of events inside a bar is pessimistic: liquidation and stop first, then
 * targets. After a target raises the stop, a red bar is assumed to have made its
 * low after its high, a green bar before it, and a close past the new stop
 * always counts as stopped.
 */

export type Side = "long" | "short";
export const sign = (side: Side): 1 | -1 => (side === "long" ? 1 : -1);

export interface Bar {
  t: number;
  dur: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

/** Which of the five proposed rules are on. All false = the live bot. */
export interface Rules {
  /** never-no-stop: stop rests on the exchange from the fill, min hold cannot block it */
  exchangeStop: boolean;
  /** risk-sizing-from-stop: stop from swing/ATR, size = 0.5% risk / stop */
  riskSizing: boolean;
  /** maker-first-execution: post-only entry or no trade, maker targets */
  makerFirst: boolean;
  /** runner-management: half off at 1R, breakeven, ATR/swing trail */
  runner: boolean;
  /** burst-and-drawdown-limits */
  brakes: boolean;
}

export const LIVE: Rules = {
  exchangeStop: false, riskSizing: false, makerFirst: false, runner: false, brakes: false,
};

/** Live settings since 8 Dec 2026 (GRAPEVINE node 109) and code defaults. */
export interface Settings {
  stopPct: number;
  trailPct: number;
  trailActivatePct: number;
  /** true: trail works as the notes describe it (armed once 2.5% up). false:
   *  as engine.ts codes it, checked only while price is still 2.5% up. */
  latchedTrail: boolean;
  takeProfitPct: number;
  minHoldMs: number;
  maxHoldMs: number;
  positionUsd: number;
  maxOpen: number;
  maxLeverage: number;
  /** ignore every leverage cap (used only to show what leverage alone does) */
  forceLeverage?: number;
  marginMode: "cross" | "isolated";
  minOrderUsd: number;
  /** live-gate: no new trades under this account value */
  minAccountUsd: number;
  /** adverse move from the level on market orders and on stops */
  slippage: number;
  stopSlippage: number;
  /** a maker order fills only if price goes past it by this much */
  makerThrough: number;
  /** bar holding the entry when it starts mid-bar: check its close, or all of it */
  entryBar: "close" | "full";
}

export const LIVE_SETTINGS: Settings = {
  stopPct: 0.04, trailPct: 0.02, trailActivatePct: 0.025, latchedTrail: false,
  takeProfitPct: 0.08, minHoldMs: 3_600_000, maxHoldMs: 7 * 86_400_000,
  positionUsd: 65, maxOpen: 6, maxLeverage: 5, marginMode: "cross",
  minOrderUsd: 10, minAccountUsd: 100, slippage: 0.0002, stopSlippage: 0.0005,
  makerThrough: 0.0001, entryBar: "close",
};

/** Values as written in the PR 36 skill files. Not tuned. */
export const RULE = {
  riskPct: 0.005, riskPctMax: 0.01, stopFloor: 0.025, stopCap: 0.07, atrStop: 2, swingBuffer: 0.002,
  leverageCap: 5, liqToStop: 2,
  partialR: 1, partialPct: 0.5, breakeven: 0.001, secondR: 2.5, secondPct: 0.25, atrTrail: 3,
  entriesPerDay: 12, entriesPerHour: 3, fillsPerDay: 60,
  dayLossPct: 0.02, dayLossR: 4, weekLossPct: 0.05, weekLossR: 8,
  liqPauseMs: 72 * 3_600_000, liqLeverageCap: 3, liqLeverageMs: 7 * 86_400_000,
  accountStreak: 3, symbolStreak: 2, streakPauseMs: 24 * 3_600_000,
} as const;

export interface Fees {
  taker: number;
  maker: number;
}

export interface Structure {
  /** ATR(14) on 1h bars, last closed bar */
  atr: number;
  /** last confirmed 1h swing low / high */
  swingLow: number | null;
  swingHigh: number | null;
}

/* ─────────────────────────── Arithmetic ─────────────────────────── */

/**
 * Price at which an isolated position is liquidated: margin left equals
 * maintenance, which on Hyperliquid is half the initial margin at the market's
 * max leverage. Long: entry × (1 − 1/lev) / (1 − mm).
 */
export function liquidationPrice(side: Side, entry: number, leverage: number, marketMax: number): number {
  const mm = 1 / (2 * marketMax);
  return side === "long" ? (entry * (1 - 1 / leverage)) / (1 - mm) : (entry * (1 + 1 / leverage)) / (1 + mm);
}

/** Largest whole leverage that keeps the rough liquidation distance (half of
 *  1/leverage) at `ratio` × the stop or more. Zero means skip the trade. */
export function safeLeverage(stopPct: number, ratio: number): number {
  return Math.floor(1 / (2 * ratio * stopPct) + 1e-9);
}

/** Rule 2 stop distance: the further of swing ± 0.2% and 2 × ATR, floored at
 *  2.5%; null when it is wider than 7% (skip the trade). */
export function structureStopPct(side: Side, price: number, st: Structure): number | null {
  const s = sign(side);
  const swing = side === "long" ? st.swingLow : st.swingHigh;
  const swingDist = swing != null && s * (price - swing) > 0
    ? (s * (price - swing * (1 - s * RULE.swingBuffer))) / price
    : 0;
  const pct = Math.max(RULE.stopFloor, swingDist, (RULE.atrStop * st.atr) / price);
  return pct > RULE.stopCap ? null : pct;
}

/** A partial exit goes through only if the slice and what is left both clear
 *  the exchange minimum (mirrors planHyperliquidPartialClose in engine.ts). */
export function planPartial(qty: number, slice: number, price: number, minUsd: number): "partial" | "skip" | "full" {
  if ((qty - slice) * price < minUsd) return "full";
  return slice * price < minUsd ? "skip" : "partial";
}

/* ─────────────────────────── One position ─────────────────────────── */

export type ExitKind = "stop" | "breakeven" | "trail" | "take" | "liquidation" | "catastrophic" | "max-hold" | "end";

export interface Position {
  market: string;
  side: Side;
  entryT: number;
  entry: number;
  qty0: number;
  qty: number;
  notional: number;
  leverage: number;
  marketMax: number;
  stopPct: number;
  stop: number;
  trail: number | null;
  peak: number;
  armed: boolean;
  /** highest runner tier already dealt with (0, 1, 2) */
  tier: number;
  fees: Fees;
  /** cash result so far: realised price PnL − fees − funding */
  cash: number;
  gross: number;
  feesPaid: number;
  funding: number;
  fills: number;
  traded: number;
  worst: number;
  best: number;
  exitT: number | null;
  exit: ExitKind | null;
  exitPrice: number;
  tag: string;
}

export interface OpenArgs {
  market: string;
  side: Side;
  t: number;
  price: number;
  notional: number;
  leverage: number;
  marketMax: number;
  stopPct: number;
  fees: Fees;
  maker: boolean;
  /** slippage already inside `price` (a real fill) → 0 */
  slippage: number;
  tag?: string;
}

export function openPosition(a: OpenArgs): Position {
  const s = sign(a.side);
  const entry = a.maker ? a.price : a.price * (1 + s * a.slippage);
  const qty = a.notional / entry;
  const fee = a.notional * (a.maker ? a.fees.maker : a.fees.taker);
  return {
    market: a.market, side: a.side, entryT: a.t, entry, qty0: qty, qty, notional: a.notional,
    leverage: a.leverage, marketMax: a.marketMax, stopPct: a.stopPct, stop: entry * (1 - s * a.stopPct),
    trail: null, peak: entry, armed: false, tier: 0, fees: a.fees, cash: -fee, gross: 0, feesPaid: fee, funding: 0,
    fills: 1, traded: a.notional, worst: 0, best: 0, exitT: null, exit: null, exitPrice: 0, tag: a.tag ?? "",
  };
}

export function closeQty(p: Position, qty: number, price: number, feeRate: number): void {
  const q = Math.min(qty, p.qty);
  const pnl = q * (price - p.entry) * sign(p.side);
  const fee = q * price * feeRate;
  p.gross += pnl;
  p.feesPaid += fee;
  p.cash += pnl - fee;
  p.traded += q * price;
  p.fills += 1;
  p.qty = p.qty - q < 1e-12 * p.qty0 ? 0 : p.qty - q;
}

export const unrealised = (p: Position, price: number): number => p.qty * (price - p.entry) * sign(p.side);

/** Net result as a multiple of what the stop was set to lose. */
export const rMultiple = (p: Position, price?: number): number =>
  (p.cash + (price == null ? 0 : unrealised(p, price))) / (p.notional * p.stopPct);

type View = "none" | "close" | "full";

/**
 * Advance one position by one bar. `funding` is the sum of hourly rates that
 * settled in the bar while the position was open (positive = longs pay).
 * Returns true once the position is closed.
 */
export function stepPosition(
  p: Position, bar: Bar, rules: Rules, cfg: Settings, st: Structure, funding: number,
): boolean {
  const s = sign(p.side);
  const end = bar.t + bar.dur;
  const whole = p.entryT <= bar.t || cfg.entryBar === "full";
  const holdEnds = p.entryT + cfg.minHoldMs;
  // on bars longer than the min hold itself, the first hour is not visible
  const soft: View = bar.dur > cfg.minHoldMs || bar.t >= holdEnds ? (whole ? "full" : "close") : end > holdEnds ? "close" : "none";
  const resting: View = whole ? "full" : "close";
  const stopView = rules.exchangeStop ? resting : soft;

  const adv = s > 0 ? bar.l : bar.h;
  const fav = s > 0 ? bar.h : bar.l;
  /** a is as bad for us as b, or worse */
  const reached = (px: number, level: number) => s * (px - level) <= 0;
  const beyond = (px: number, level: number) => s * (px - level) >= 0;
  const worse = (a: number, b: number) => (s > 0 ? Math.min(a, b) : Math.max(a, b));
  const tighter = (a: number, b: number) => (s > 0 ? Math.max(a, b) : Math.min(a, b));

  const finish = (kind: ExitKind, price: number, slip: number) => {
    const fill = price * (1 - s * slip);
    closeQty(p, p.qty, fill, p.fees.taker);
    p.exit = kind;
    p.exitT = end;
    p.exitPrice = fill;
    return true;
  };

  if (whole) {
    p.worst = Math.min(p.worst, (s * (adv - p.entry)) / p.entry);
    p.best = Math.max(p.best, (s * (fav - p.entry)) / p.entry);
  }

  // 1. liquidation (isolated margin only; the cross check is account-wide)
  const liq = cfg.marginMode === "isolated" ? liquidationPrice(p.side, p.entry, p.leverage, p.marketMax) : null;
  const level = () => (p.trail == null ? p.stop : tighter(p.stop, p.trail));
  if (liq != null) {
    const seen = whole ? adv : bar.c;
    // the stop saves the position if it sits before liquidation and price did
    // not open straight past both
    const stopFirst = stopView !== "none" && liq !== level() && reached(liq, level()) && !reached(whole ? bar.o : bar.c, liq);
    if (reached(seen, liq) && !stopFirst) {
      // the posted margin is gone; the entry fee was paid on top of it
      const loss = p.notional / p.leverage;
      p.gross -= loss;
      p.cash -= loss;
      p.fills += 1;
      p.qty = 0;
      p.exit = "liquidation";
      p.exitT = end;
      p.exitPrice = liq;
      return true;
    }
  }

  // 2. inside the min hold the live bot still closes at −50% of margin
  if (stopView === "none") {
    const cat = p.entry * (1 - (s * 0.5) / p.leverage);
    const seen = whole ? adv : bar.c;
    if (reached(seen, cat)) return finish("catastrophic", whole ? worse(bar.o, cat) : bar.c, cfg.stopSlippage);
  }

  // 3. stop and trail, at the levels set before this bar
  const kindOf = (): ExitKind =>
    p.trail != null && tighter(p.stop, p.trail) === p.trail && p.trail !== p.stop ? "trail" : p.armed && rules.runner ? "breakeven" : "stop";
  if (stopView !== "none" && reached(stopView === "full" ? adv : bar.c, level())) {
    return finish(kindOf(), stopView === "full" ? worse(bar.o, level()) : bar.c, cfg.stopSlippage);
  }

  // 4. targets
  let raised = false;
  if (rules.runner) {
    // resting maker limits, so the min hold does not block them
    const best = resting === "full" ? fav : bar.c;
    const r = p.entry * p.stopPct;
    const tiers: Array<[number, number]> = [[RULE.partialR, RULE.partialPct], [RULE.secondR, RULE.secondPct]];
    for (const [k, [mult, share]] of tiers.entries()) {
      const target = p.entry + s * r * mult;
      if (p.tier !== k || !beyond(best, target * (1 + s * cfg.makerThrough))) continue;
      p.tier = k + 1;
      const slice = p.qty0 * share;
      if (planPartial(p.qty, slice, target, cfg.minOrderUsd) === "partial") closeQty(p, slice, target, p.fees.maker);
      if (k === 0) {
        // too small to halve: the stop still moves up, on the whole position
        p.armed = true;
        p.stop = tighter(p.stop, p.entry * (1 + s * RULE.breakeven));
        raised = true;
      }
    }
    if (whole) p.peak = tighter(p.peak, fav);
    else p.peak = tighter(p.peak, bar.c);
    if (p.armed) {
      const swing = s > 0 ? st.swingLow : st.swingHigh;
      let next = p.peak - s * RULE.atrTrail * st.atr;
      if (swing != null) {
        const swingTrail = swing * (1 - s * RULE.swingBuffer);
        // a swing on the wrong side of price is history, not support
        if (s * (bar.c - swingTrail) > 0) next = tighter(next, swingTrail);
      }
      if (p.trail == null || tighter(next, p.trail) !== p.trail) {
        p.trail = p.trail == null ? next : tighter(next, p.trail);
        raised = true;
      }
    }
  } else if (soft !== "none") {
    const best = soft === "full" ? fav : bar.c;
    const target = p.entry * (1 + s * cfg.takeProfitPct);
    if (beyond(best, rules.makerFirst ? target * (1 + s * cfg.makerThrough) : target)) {
      const px = soft === "close" ? bar.c : tighter(bar.o, target);
      const fill = rules.makerFirst ? target : px * (1 - s * cfg.slippage);
      // engine.ts finds the first tier again on every cycle, so it keeps
      // selling a quarter of what is left until a slice is under the minimum
      for (;;) {
        const slice = p.qty * 0.25;
        const plan = planPartial(p.qty, slice, fill, cfg.minOrderUsd);
        if (plan === "partial") closeQty(p, slice, fill, rules.makerFirst ? p.fees.maker : p.fees.taker);
        else if (plan === "full") {
          closeQty(p, p.qty, fill, rules.makerFirst ? p.fees.maker : p.fees.taker);
          p.exit = "take";
          p.exitT = end;
          p.exitPrice = fill;
          return true;
        } else break;
      }
    }
    const activate = p.entry * (1 + s * cfg.trailActivatePct);
    if (beyond(best, activate)) {
      p.peak = tighter(p.peak, best);
      const next = p.peak * (1 - s * cfg.trailPct);
      // engine.ts only looks at the trail while price is past the activation
      // level, so a trail that sits below it never fires
      if (cfg.latchedTrail || beyond(next, activate)) {
        if (p.trail == null || tighter(next, p.trail) !== p.trail) raised = true;
        p.trail = p.trail == null ? next : tighter(next, p.trail);
      }
    }
  }

  // 5. did price come back through a level raised in this very bar?
  if (raised && stopView !== "none") {
    const redBar = s * (bar.c - bar.o) < 0;
    const later = stopView === "full" && redBar ? adv : bar.c;
    if (reached(later, level())) return finish(kindOf(), level(), cfg.stopSlippage);
  }

  if (funding !== 0) {
    const cost = p.qty * bar.c * funding * s;
    p.funding += cost;
    p.cash -= cost;
  }

  if (end - p.entryT >= cfg.maxHoldMs) return finish("max-hold", bar.c, cfg.slippage);
  return false;
}
