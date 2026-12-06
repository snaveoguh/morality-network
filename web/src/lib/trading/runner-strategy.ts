/**
 * BTC "runner" — pure strategy logic. No network, no store, no SDK, so the
 * rules here are exactly what the unit tests exercise.
 *
 * Ported from the agent arena's Runner (origin/feat/agent-arena,
 * web/src/lib/arena/agents.ts `runnerAgent`, indicators.ts): a turtle-style
 * 20-bar breakout on 4h candles, filtered by EMA50 vs EMA200, that rides the
 * trend behind an ATR trailing stop with no take-profit and no time limit.
 * Pyramid (optional) adds a unit every 1.5 ATR of open profit, up to three
 * adds, and drags the whole position's stop to 2.5 ATR behind price.
 *
 * Deliberate differences from the arena agent (see docs/TRADER_RUNNER.md):
 * - the trail is evaluated on CLOSED 4h bars (bar close vs trail), not on
 *   intrabar wicks; a hard catastrophe stop further out covers the gap;
 * - the initial stop is the trail itself (ATR_MULT × ATR), not 2.5 ATR;
 * - the arena's "close beyond the 10-bar channel" exit is optional
 *   (TRADER_RUNNER_CHANNEL_EXIT_BARS, off by default).
 */

export type RunnerSide = "long" | "short";

export const RUNNER_BAR_MS = 4 * 60 * 60 * 1000;
const BREAKOUT_BARS = 20;
const ATR_PERIOD = 20;
const EMA_FAST = 50;
const EMA_SLOW = 200;
/** Bars needed before the arena Runner may act (EMA200 + slack). */
export const RUNNER_WARMUP_BARS = 210;
const PYRAMID_STEP_ATR = 1.5;
const PYRAMID_STOP_ATR = 2.5;
const PYRAMID_MAX_ADDS = 3;

export interface RunnerBar {
  /** bar open time (ms) */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

/* ───────────────────────────── indicators ───────────────────────────── */
// Verbatim ports of web/src/lib/arena/indicators.ts. Output index i depends
// only on inputs at indices <= i (no lookahead).

function emaSeries(x: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(x.length);
  if (x.length === 0) return out;
  const k = 2 / (period + 1);
  out[0] = x[0];
  for (let i = 1; i < x.length; i++) out[i] = x[i] * k + out[i - 1] * (1 - k);
  return out;
}

/** Wilder ATR. */
function atrSeries(
  h: ArrayLike<number>,
  l: ArrayLike<number>,
  c: ArrayLike<number>,
  period = 14,
): Float64Array {
  const out = new Float64Array(c.length);
  let atr = 0;
  for (let i = 0; i < c.length; i++) {
    const tr =
      i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    atr = i < period ? (atr * i + tr) / (i + 1) : (atr * (period - 1) + tr) / period;
    out[i] = atr;
  }
  return out;
}

/** Rolling max over the `period` bars ending at i (inclusive). */
function rollingMax(x: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(x.length);
  const dq: number[] = [];
  for (let i = 0; i < x.length; i++) {
    while (dq.length && x[dq[dq.length - 1]] <= x[i]) dq.pop();
    dq.push(i);
    if (dq[0] <= i - period) dq.shift();
    out[i] = x[dq[0]];
  }
  return out;
}

function rollingMin(x: ArrayLike<number>, period: number): Float64Array {
  const out = new Float64Array(x.length);
  const dq: number[] = [];
  for (let i = 0; i < x.length; i++) {
    while (dq.length && x[dq[dq.length - 1]] >= x[i]) dq.pop();
    dq.push(i);
    if (dq[0] <= i - period) dq.shift();
    out[i] = x[dq[0]];
  }
  return out;
}

/* ─────────────────────────────── bars ─────────────────────────────── */

/** Only bars that have fully closed by `now` (HL returns the forming bar last). */
export function closedBars(bars: RunnerBar[], now: number, barMs = RUNNER_BAR_MS): RunnerBar[] {
  return bars
    .filter((b) => Number.isFinite(b.t) && b.t + barMs <= now)
    .filter((b) => [b.o, b.h, b.l, b.c].every((v) => Number.isFinite(v) && v > 0))
    .sort((a, b) => a.t - b.t);
}

/** Open time of the most recent bar that has closed by `now`. */
export function latestClosedBarStart(now: number, barMs = RUNNER_BAR_MS): number {
  return Math.floor(now / barMs) * barMs - barMs;
}

interface RunnerIndicators {
  atr: Float64Array;
  hiN: Float64Array;
  loN: Float64Array;
  emaFast: Float64Array;
  emaSlow: Float64Array;
  /** optional channel-exit extremes (null when the channel exit is off) */
  exitHi: Float64Array | null;
  exitLo: Float64Array | null;
}

export function computeRunnerIndicators(bars: RunnerBar[], channelExitBars = 0): RunnerIndicators {
  const h = bars.map((b) => b.h);
  const l = bars.map((b) => b.l);
  const c = bars.map((b) => b.c);
  return {
    atr: atrSeries(h, l, c, ATR_PERIOD),
    hiN: rollingMax(h, BREAKOUT_BARS),
    loN: rollingMin(l, BREAKOUT_BARS),
    emaFast: emaSeries(c, EMA_FAST),
    emaSlow: emaSeries(c, EMA_SLOW),
    exitHi: channelExitBars > 0 ? rollingMax(h, channelExitBars) : null,
    exitLo: channelExitBars > 0 ? rollingMin(l, channelExitBars) : null,
  };
}

/* ───────────────────────────── entry rule ───────────────────────────── */

interface BreakoutSignal {
  side: RunnerSide;
  barTime: number;
  close: number;
  atr: number;
  /** the prior 20-bar extreme the close broke through */
  channel: number;
  reason: string;
}

/**
 * The arena Runner's entry, evaluated at bar i (default: the last bar):
 * long when the close breaks the prior 20-bar high and EMA50 > EMA200,
 * short when it breaks the prior 20-bar low and EMA50 < EMA200.
 */
export function breakoutSignal(
  bars: RunnerBar[],
  opts: { allowShorts?: boolean; index?: number; indicators?: RunnerIndicators } = {},
): BreakoutSignal | null {
  const i = opts.index ?? bars.length - 1;
  if (i < RUNNER_WARMUP_BARS || i >= bars.length) return null;
  const ind = opts.indicators ?? computeRunnerIndicators(bars);
  const c = bars[i].c;
  const atr = ind.atr[i];
  if (!(atr > 0)) return null;
  if (c > ind.hiN[i - 1] && ind.emaFast[i] > ind.emaSlow[i]) {
    return {
      side: "long",
      barTime: bars[i].t,
      close: c,
      atr,
      channel: ind.hiN[i - 1],
      reason: `4h close ${c.toFixed(2)} > ${BREAKOUT_BARS}-bar high ${ind.hiN[i - 1].toFixed(2)}, EMA${EMA_FAST} > EMA${EMA_SLOW}`,
    };
  }
  if (opts.allowShorts !== false && c < ind.loN[i - 1] && ind.emaFast[i] < ind.emaSlow[i]) {
    return {
      side: "short",
      barTime: bars[i].t,
      close: c,
      atr,
      channel: ind.loN[i - 1],
      reason: `4h close ${c.toFixed(2)} < ${BREAKOUT_BARS}-bar low ${ind.loN[i - 1].toFixed(2)}, EMA${EMA_FAST} < EMA${EMA_SLOW}`,
    };
  }
  return null;
}

/* ─────────────────────────── trailing stop ─────────────────────────── */

export interface TrailState {
  side: RunnerSide;
  /** best price since entry: highest high for longs, lowest low for shorts */
  peak: number;
  /** ATR trailing stop; only ever ratchets toward profit */
  stop: number;
  /** hard stop further out, checked every cycle on the live price */
  catastropheStop: number;
}

/** Stop never loosens: longs take the higher level, shorts the lower. */
function tighterStop(side: RunnerSide, a: number, b: number): number {
  return side === "long" ? Math.max(a, b) : Math.min(a, b);
}

export function initialTrail(
  side: RunnerSide,
  entryPrice: number,
  atr: number,
  atrMult: number,
  catastropheAtr: number,
): TrailState {
  const dir = side === "long" ? 1 : -1;
  return {
    side,
    peak: entryPrice,
    stop: entryPrice - dir * atrMult * atr,
    catastropheStop: entryPrice - dir * (atrMult + catastropheAtr) * atr,
  };
}

/**
 * Ratchet the trail after a closed bar: the peak takes the bar's extreme,
 * the stop moves to `peak ∓ atrMult × ATR` if that is tighter, and the
 * catastrophe stop follows `catastropheAtr` ATRs behind the trail.
 */
export function ratchetTrail(
  state: TrailState,
  bar: Pick<RunnerBar, "h" | "l">,
  atr: number,
  atrMult: number,
  catastropheAtr: number,
): TrailState {
  const long = state.side === "long";
  const peak = long ? Math.max(state.peak, bar.h) : Math.min(state.peak, bar.l);
  if (!(atr > 0)) return { ...state, peak };
  const candidate = long ? peak - atrMult * atr : peak + atrMult * atr;
  const stop = tighterStop(state.side, state.stop, candidate);
  const cat = long ? stop - catastropheAtr * atr : stop + catastropheAtr * atr;
  return { ...state, peak, stop, catastropheStop: tighterStop(state.side, state.catastropheStop, cat) };
}

/** Closed-bar exit: the bar CLOSED through the trail (or the optional channel). */
export function trailExitOnClose(
  state: TrailState,
  bar: Pick<RunnerBar, "c">,
  channelExit?: number | null,
): "trail" | "channel" | null {
  if (state.side === "long") {
    if (bar.c <= state.stop) return "trail";
    if (channelExit != null && bar.c < channelExit) return "channel";
  } else {
    if (bar.c >= state.stop) return "trail";
    if (channelExit != null && bar.c > channelExit) return "channel";
  }
  return null;
}

/** Intra-bar hard stop on the live price, checked every worker cycle. */
export function catastropheHit(state: Pick<TrailState, "side" | "catastropheStop">, price: number): boolean {
  if (!(price > 0)) return false;
  return state.side === "long" ? price <= state.catastropheStop : price >= state.catastropheStop;
}

/* ─────────────────────────────── sizing ─────────────────────────────── */

interface RunnerSizing {
  notionalUsd: number;
  leverage: number;
  marginUsd: number;
  /** trail distance as a fraction of price */
  trailPct: number;
  /** catastrophe-stop distance as a fraction of price */
  catastrophePct: number;
  /** USD lost if the trail fills at its level from entry (before fees) */
  riskAtTrailUsd: number;
  /** USD lost if the catastrophe stop fills at its level from entry (before fees) */
  riskAtCatastropheUsd: number;
  cappedByMaxNotional: boolean;
}

/**
 * Size so that a trail hit from entry loses `riskUsd`, capped by
 * `maxNotionalUsd`. Leverage is the requested value clamped by the caller's
 * leverage clamp (genericOrderLeverage, fed the catastrophe distance so the
 * hard stop fires well before liquidation).
 */
export function sizeRunnerEntry(args: {
  price: number;
  atr: number;
  atrMult: number;
  catastropheAtr: number;
  riskUsd: number;
  maxNotionalUsd: number;
  requestedLeverage: number;
  clampLeverage: (requested: number, stopPricePct: number) => number;
  minNotionalUsd?: number;
}): RunnerSizing | null {
  const { price, atr } = args;
  if (!(price > 0) || !(atr > 0) || !(args.riskUsd > 0) || !(args.atrMult > 0)) return null;
  const trailPct = (args.atrMult * atr) / price;
  const catastrophePct = ((args.atrMult + Math.max(0, args.catastropheAtr)) * atr) / price;
  let notionalUsd = args.riskUsd / trailPct;
  let capped = false;
  if (args.maxNotionalUsd > 0 && notionalUsd > args.maxNotionalUsd) {
    notionalUsd = args.maxNotionalUsd;
    capped = true;
  }
  if (notionalUsd < (args.minNotionalUsd ?? 10)) return null;
  const leverage = args.clampLeverage(args.requestedLeverage, catastrophePct);
  return {
    notionalUsd,
    leverage,
    marginUsd: notionalUsd / leverage,
    trailPct,
    catastrophePct,
    riskAtTrailUsd: notionalUsd * trailPct,
    riskAtCatastropheUsd: notionalUsd * catastrophePct,
    cappedByMaxNotional: capped,
  };
}

/* ─────────────────────────────── pyramid ─────────────────────────────── */

interface PyramidDecision {
  notionalUsd: number;
  /** new trail stop for the whole position (2.5 ATR behind the close, if tighter) */
  stop: number;
}

/**
 * Arena Pyramid add rule: once the close is 1.5 ATR beyond the last fill,
 * add one more unit (same notional as the first), up to three adds, while
 * total notional stays within `maxNotionalUsd`.
 */
export function pyramidAdd(args: {
  side: RunnerSide;
  close: number;
  atr: number;
  lastFill: number;
  adds: number;
  currentStop: number;
  unitNotionalUsd: number;
  totalNotionalUsd: number;
  maxNotionalUsd: number;
  minNotionalUsd?: number;
}): PyramidDecision | null {
  if (args.adds >= PYRAMID_MAX_ADDS || !(args.atr > 0)) return null;
  const ahead = args.side === "long" ? args.close - args.lastFill : args.lastFill - args.close;
  if (ahead < PYRAMID_STEP_ATR * args.atr) return null;
  const room = args.maxNotionalUsd > 0 ? args.maxNotionalUsd - args.totalNotionalUsd : args.unitNotionalUsd;
  const notionalUsd = Math.min(args.unitNotionalUsd, room);
  if (notionalUsd < (args.minNotionalUsd ?? 10)) return null;
  const candidate =
    args.side === "long" ? args.close - PYRAMID_STOP_ATR * args.atr : args.close + PYRAMID_STOP_ATR * args.atr;
  return { notionalUsd, stop: tighterStop(args.side, args.currentStop, candidate) };
}

/** Signed PnL in USD of `size` coins from entry to exit (before fees). */
export function runnerPnlUsd(side: RunnerSide, entryPrice: number, exitPrice: number, size: number): number {
  return (side === "long" ? exitPrice - entryPrice : entryPrice - exitPrice) * size;
}
