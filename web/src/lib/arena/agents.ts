/**
 * The arena roster. Each agent is a self-contained strategy over one bar
 * series; nothing here calls an LLM, so running the whole roster costs nothing.
 */

import { computeTechnicalFromCandles, type CoreCandle } from "../trading/technical-core";
import { atrSeries, emaSeries, rollingMax, rollingMin, rsiSeries, smaSeries } from "./indicators";
import { MarketMemory } from "./memory";
import type { AgentRuntime, AgentSpec, Decision, Series, Side, VenueId } from "./types";
import { VENUES } from "./venues";

const ALL = ["BTC", "ETH", "SOL"];
const HOLD: Decision = { action: "hold" };

function windowCandles(s: Series, i: number, len: number): CoreCandle[] {
  const out: CoreCandle[] = [];
  for (let j = Math.max(0, i - len + 1); j <= i; j++) {
    out.push({ open: s.o[j], high: s.h[j], low: s.l[j], close: s.c[j], volume: s.v[j] });
  }
  return out;
}

function stopFor(side: Side, price: number, dist: number): number {
  return side === "long" ? price * (1 - dist) : price * (1 + dist);
}

function takeFor(side: Side, price: number, dist: number): number {
  return side === "long" ? price * (1 + dist) : price * (1 - dist);
}

/**
 * Size a trade so hitting the stop loses `riskFrac` of equity, using the
 * least leverage that keeps margin under `maxMarginFrac`, and never so much
 * that liquidation sits inside the stop.
 */
function sizeForRisk(
  venue: VenueId,
  symbol: string,
  stopDist: number,
  riskFrac: number,
  maxLev: number,
  maxMarginFrac = 0.5,
): { leverage: number; marginFrac: number } | null {
  const v = VENUES[venue];
  const notionalFrac = riskFrac / Math.max(stopDist, 1e-4);
  const cap = Math.min(maxLev, v.maxLeverage(symbol));
  let lev = Math.max(1, Math.ceil(notionalFrac / maxMarginFrac));
  while (lev > 1 && v.liquidationMove(symbol, lev) < stopDist * 1.25) lev--;
  lev = Math.min(lev, cap);
  if (v.liquidationMove(symbol, lev) < stopDist * 1.25) return null;
  return { leverage: lev, marginFrac: Math.min(1, notionalFrac / lev) };
}

/* ─────────────────────────────  Benchmark  ───────────────────────────── */

export const hodl: AgentSpec = {
  id: "hodl",
  name: "HODL",
  blurb: "Buys spot on day one and never sells. The bar every agent has to clear.",
  timeframe: "1h",
  venue: "spot",
  symbols: ALL,
  warmup: 0,
  prepare(): AgentRuntime {
    let done = false;
    return {
      decide(_i, pos) {
        if (pos || done) return HOLD;
        done = true;
        return { action: "open", side: "long", leverage: 1, marginFrac: 1, reason: "buy and hold" };
      },
    };
  },
};

/* ───────────────────  Pooter v5 (the live trader today)  ─────────────────── */

export interface PooterV5Opts {
  leverage?: number;
  direction?: "long-only" | "both";
  maxHoldBars?: number | null;
}

/**
 * Technical-only replica of the live Hyperliquid trader: the same six-indicator
 * vote over the last 100 15m candles, the same 0.82 confidence gate, and the
 * live risk config, whose stop/TP/trail are percentages of MARGIN (so a 12%
 * stop at 20x is a 0.6% price move). The live composite also folds in news,
 * funding, wallet flow and an LLM council, which have no six-year history.
 */
export function pooterV5(opts: PooterV5Opts = {}): AgentSpec {
  const lev = opts.leverage ?? 20;
  const dir = opts.direction ?? "long-only";
  const maxHold = opts.maxHoldBars === undefined ? 672 : opts.maxHoldBars; // 7 days of 15m bars
  const suffix = [
    lev !== 20 ? `${lev}x` : "",
    dir === "both" ? "both" : "",
    maxHold == null ? "nocap" : "",
  ].filter(Boolean).join("-");
  return {
    id: suffix ? `pooter-v5-${suffix}` : "pooter-v5",
    name: suffix ? `Pooter v5 (${suffix.replace(/-/g, ", ")})` : "Pooter v5",
    blurb: "The live trader's technical vote and risk settings, replayed bar by bar.",
    timeframe: "15m",
    venue: "hyperliquid",
    symbols: ALL,
    warmup: 100,
    prepare(s) {
      return {
        decide(i, pos) {
          if (pos) return HOLD;
          const sig = computeTechnicalFromCandles(windowCandles(s, i, 100));
          if (sig.direction === "neutral" || sig.confidence < 0.82) return HOLD;
          if (dir === "long-only" && sig.direction !== "long") return HOLD;
          const side: Side = sig.direction;
          const px = s.c[i];
          return {
            action: "open",
            side,
            leverage: lev,
            marginFrac: 0.1,
            stopPrice: stopFor(side, px, 0.12 / lev),
            takePrice: takeFor(side, px, 0.3 / lev),
            trail: { pct: 0.08 / lev, activatePct: 0.04 / lev },
            maxHoldBars: maxHold,
            reason: `tech ${side} conf ${sig.confidence.toFixed(2)}`,
          };
        },
      };
    },
  };
}

/* ─────────────────────  Bracket (the DXRG finding)  ───────────────────── */

/**
 * DXRG's production record: a fixed 2% stop / 4% target beat every
 * discretionary exit their LLM agents chose. Trend-pullback entries on 1h.
 */
export const bracket: AgentSpec = {
  id: "bracket",
  name: "Bracket",
  blurb: "Buys pullbacks in a trend, then lets a fixed 2% stop and 4% target decide.",
  timeframe: "1h",
  venue: "hyperliquid",
  symbols: ALL,
  warmup: 210,
  prepare(s) {
    const e50 = emaSeries(s.c, 50);
    const e200 = emaSeries(s.c, 200);
    const rsi = rsiSeries(s.c, 14);
    return {
      decide(i, pos) {
        if (pos) return HOLD;
        const up = e50[i] > e200[i] && s.c[i] > e50[i];
        const down = e50[i] < e200[i] && s.c[i] < e50[i];
        let side: Side | null = null;
        if (up && rsi[i - 1] < 45 && rsi[i] >= 45) side = "long";
        else if (down && rsi[i - 1] > 55 && rsi[i] <= 55) side = "short";
        if (!side) return HOLD;
        const px = s.c[i];
        return {
          action: "open",
          side,
          leverage: 5,
          marginFrac: 0.2,
          stopPrice: stopFor(side, px, 0.02),
          takePrice: takeFor(side, px, 0.04),
          reason: `trend pullback, RSI ${rsi[i].toFixed(0)}`,
        };
      },
    };
  },
};

/* ─────────────────────────  Runner (trend)  ───────────────────────── */

export interface RunnerOpts {
  /** equity lost if the initial stop is hit */
  riskFrac?: number;
  /** add a unit every 1.5 ATR in profit, up to this many adds */
  pyramidAdds?: number;
  maxLeverage?: number;
}

/**
 * Classic turtle-style breakout on 4h with a volatility trail and no time
 * limit: small, frequent losses in exchange for holding the rare big runs.
 * With pyramiding it scales into trades that are already working, so the
 * leverage comes from open profit rather than from the first entry.
 */
export function runnerAgent(opts: RunnerOpts = {}): AgentSpec {
  const risk = opts.riskFrac ?? 0.02;
  const adds = opts.pyramidAdds ?? 0;
  const maxLev = opts.maxLeverage ?? (adds ? 20 : 10);
  const pyramid = adds > 0;
  const tag = [risk !== 0.02 ? `${Math.round(risk * 100)}pct` : ""].filter(Boolean).join("-");
  const id = pyramid ? (tag ? `pyramid-${tag}` : "pyramid") : tag ? `runner-${tag}` : "runner";
  return {
    id,
    name: pyramid ? (tag ? `Pyramid (${Math.round(risk * 100)}% risk)` : "Pyramid") : tag ? `Runner (${Math.round(risk * 100)}% risk)` : "Runner",
    blurb: pyramid
      ? "Enters breakouts like Runner, then adds a unit every 1.5 ATR in profit and drags the stop up behind it."
      : "Buys 20-bar breakouts, trails three ATRs behind, and never sells a winner on a timer.",
    timeframe: "4h",
    venue: "hyperliquid",
    symbols: ALL,
    warmup: 210,
    prepare(s) {
      const hi20 = rollingMax(s.h, 20);
      const lo20 = rollingMin(s.l, 20);
      const lo10 = rollingMin(s.l, 10);
      const hi10 = rollingMax(s.h, 10);
      const atr = atrSeries(s.h, s.l, s.c, 20);
      const e50 = emaSeries(s.c, 50);
      const e200 = emaSeries(s.c, 200);
      let unitFrac = 0;
      return {
        decide(i, pos) {
          if (pos) {
            if (pos.side === "long" && s.c[i] < lo10[i - 1]) return { action: "close", reason: "10-bar low" };
            if (pos.side === "short" && s.c[i] > hi10[i - 1]) return { action: "close", reason: "10-bar high" };
            if (pyramid && pos.adds < adds) {
              const step = 1.5 * atr[i];
              const ahead = pos.side === "long" ? s.c[i] - pos.lastFill : pos.lastFill - s.c[i];
              if (ahead >= step) {
                // move the stop for the whole position to 2.5 ATR behind price
                const stop = pos.side === "long" ? s.c[i] - 2.5 * atr[i] : s.c[i] + 2.5 * atr[i];
                const tighter = pos.side === "long" ? Math.max(stop, pos.stopPrice ?? -Infinity) : Math.min(stop, pos.stopPrice ?? Infinity);
                return { action: "add", marginFrac: unitFrac, stopPrice: tighter, reason: `add #${pos.adds + 1}` };
              }
            }
            return HOLD;
          }
          let side: Side | null = null;
          if (s.c[i] > hi20[i - 1] && e50[i] > e200[i]) side = "long";
          else if (s.c[i] < lo20[i - 1] && e50[i] < e200[i]) side = "short";
          if (!side) return HOLD;
          const px = s.c[i];
          const stopDist = (2.5 * atr[i]) / px;
          // leave margin room for the adds
          const size = sizeForRisk("hyperliquid", s.symbol, stopDist, risk, maxLev, pyramid ? 0.2 : 0.5);
          if (!size) return HOLD;
          unitFrac = size.marginFrac;
          return {
            action: "open",
            side,
            ...size,
            stopPrice: stopFor(side, px, stopDist),
            trail: { pct: (3 * atr[i]) / px, activatePct: 0 },
            maxHoldBars: null,
            reason: `20-bar breakout, stop ${(stopDist * 100).toFixed(1)}%`,
          };
        },
      };
    },
  };
}

export const runner = runnerAgent();
export const pyramid = runnerAgent({ pyramidAdds: 3 });

/* ───────────────────────  Fader (mean reversion)  ─────────────────────── */

export const fader: AgentSpec = {
  id: "fader",
  name: "Fader",
  blurb: "Buys panic dips inside an uptrend and sells into the bounce.",
  timeframe: "1h",
  venue: "hyperliquid",
  symbols: ALL,
  warmup: 210,
  prepare(s) {
    const rsi2 = rsiSeries(s.c, 2);
    const e200 = emaSeries(s.c, 200);
    const sma5 = smaSeries(s.c, 5);
    const atr = atrSeries(s.h, s.l, s.c, 14);
    return {
      decide(i, pos) {
        if (pos) {
          if (pos.side === "long" && s.c[i] > sma5[i]) return { action: "close", reason: "back above 5-bar mean" };
          if (pos.side === "short" && s.c[i] < sma5[i]) return { action: "close", reason: "back below 5-bar mean" };
          return HOLD;
        }
        let side: Side | null = null;
        if (rsi2[i] < 5 && s.c[i] > e200[i]) side = "long";
        else if (rsi2[i] > 95 && s.c[i] < e200[i]) side = "short";
        if (!side) return HOLD;
        const px = s.c[i];
        const stopDist = (3 * atr[i]) / px;
        const size = sizeForRisk("hyperliquid", s.symbol, stopDist, 0.015, 5);
        if (!size) return HOLD;
        return {
          action: "open",
          side,
          ...size,
          stopPrice: stopFor(side, px, stopDist),
          maxHoldBars: 48,
          reason: `RSI(2) ${rsi2[i].toFixed(1)}`,
        };
      },
    };
  },
};

/* ─────────────────────────────  Scalper  ───────────────────────────── */

export const scalper: AgentSpec = {
  id: "scalper",
  name: "Scalper",
  blurb: "Jumps on 15-minute volume bursts through a range high, out within two hours.",
  timeframe: "15m",
  venue: "hyperliquid",
  symbols: ALL,
  warmup: 30,
  prepare(s) {
    const volSma = smaSeries(s.v, 20);
    const hi20 = rollingMax(s.h, 20);
    const lo20 = rollingMin(s.l, 20);
    return {
      decide(i, pos) {
        if (pos) return HOLD;
        const range = s.h[i] - s.l[i];
        if (!(range > 0) || !(s.v[i] > 2.5 * volSma[i])) return HOLD;
        const body = (s.c[i] - s.o[i]) / range;
        let side: Side | null = null;
        if (body > 0.6 && s.c[i] > hi20[i - 1]) side = "long";
        else if (body < -0.6 && s.c[i] < lo20[i - 1]) side = "short";
        if (!side) return HOLD;
        const px = s.c[i];
        return {
          action: "open",
          side,
          leverage: 10,
          marginFrac: 0.15,
          stopPrice: stopFor(side, px, 0.006),
          takePrice: takeFor(side, px, 0.012),
          maxHoldBars: 8,
          reason: `volume ${(s.v[i] / volSma[i]).toFixed(1)}x breakout`,
        };
      },
    };
  },
};

/* ─────────────────────────  Memory (vector recall)  ───────────────────────── */

const MEMORY_HORIZON = 12;
const MEMORY_DIMS = 12;

/**
 * At every bar, embed the market state as a 12-number vector and recall the
 * 50 most similar moments in the past (BTC/ETH/SOL history up to now only).
 * Trade in the direction those moments went over the next 12 hours, when
 * they agree strongly enough to clear costs.
 */
export const memory: AgentSpec = {
  id: "memory",
  name: "Memory",
  blurb: "Looks up the 50 most similar moments in market history and bets on what happened next.",
  timeframe: "1h",
  venue: "hyperliquid",
  symbols: ALL,
  warmup: 600,
  prepare(s) {
    const atr = atrSeries(s.h, s.l, s.c, 14);
    const rsi = rsiSeries(s.c, 14);
    const e50 = emaSeries(s.c, 50);
    const e200 = emaSeries(s.c, 200);
    const volSma = smaSeries(s.v, 50);
    const atrPct = new Float64Array(s.n);
    for (let i = 0; i < s.n; i++) atrPct[i] = atr[i] / s.c[i];
    const atrPctSma = smaSeries(atrPct, 500);

    const feats = new Float32Array(s.n * MEMORY_DIMS);
    const ret = (i: number, k: number) => (s.c[i] / s.c[i - k] - 1) / atrPct[i];
    for (let i = 500; i < s.n; i++) {
      const hour = new Date(s.t[i]).getUTCHours();
      const f = [
        ret(i, 1),
        ret(i, 4) / 2,
        ret(i, 12) / 3.5,
        ret(i, 24) / 5,
        ret(i, 72) / 8.5,
        (rsi[i] - 50) / 25,
        (s.c[i] - e50[i]) / atr[i] / 4,
        (s.c[i] - e200[i]) / atr[i] / 10,
        Math.log(Math.max(1e-6, s.v[i] / volSma[i])),
        atrPct[i] / atrPctSma[i] - 1,
        Math.sin((2 * Math.PI * hour) / 24) * 0.5,
        Math.cos((2 * Math.PI * hour) / 24) * 0.5,
      ];
      for (let x = 0; x < MEMORY_DIMS; x++) {
        feats[i * MEMORY_DIMS + x] = Number.isFinite(f[x]) ? Math.max(-6, Math.min(6, f[x])) : 0;
      }
    }

    const mem = new MarketMemory(MEMORY_DIMS, 65_536);
    let added = 500;
    return {
      decide(i, pos) {
        // learn every outcome that has just become known
        while (added + MEMORY_HORIZON <= i) {
          mem.add(feats.subarray(added * MEMORY_DIMS, (added + 1) * MEMORY_DIMS), s.c[added + MEMORY_HORIZON] / s.c[added] - 1);
          added++;
        }
        if (pos || mem.count < 2000) return HOLD;
        const m = mem.query(feats.subarray(i * MEMORY_DIMS, (i + 1) * MEMORY_DIMS), 50);
        if (!m || Math.abs(m.meanForward) < 0.004 || m.agreement < 0.62) return HOLD;
        const side: Side = m.meanForward > 0 ? "long" : "short";
        const px = s.c[i];
        return {
          action: "open",
          side,
          leverage: 5,
          marginFrac: 0.2,
          stopPrice: stopFor(side, px, (2 * atr[i]) / px),
          maxHoldBars: MEMORY_HORIZON,
          reason: `recall ${(m.meanForward * 100).toFixed(2)}% / ${(m.agreement * 100).toFixed(0)}% agree`,
        };
      },
    };
  },
};

/* ───────────────────  Conviction / Moonshot (high leverage)  ─────────────────── */

export interface ConvictionOpts {
  leverage?: number;
  marginFrac?: number;
}

/** The setups a "sure bet" agent waits for: the live vote at >=0.9
 *  agreement, in the direction of the 4h trend. */
function convictionSignal(s: Series) {
  const fast = emaSeries(s.c, 21 * 16); // 4h EMA21 on 15m bars
  const slow = emaSeries(s.c, 55 * 16);
  return (i: number): Side | null => {
    const sig = computeTechnicalFromCandles(windowCandles(s, i, 100));
    if (sig.direction === "neutral" || sig.confidence < 0.9 || sig.strength < 0.5) return null;
    if (sig.direction === "long" && fast[i] > slow[i]) return "long";
    if (sig.direction === "short" && fast[i] < slow[i]) return "short";
    return null;
  };
}

export function conviction(opts: ConvictionOpts = {}): AgentSpec {
  const lev = opts.leverage ?? 40;
  const marginFrac = opts.marginFrac ?? 0.25;
  return {
    id: lev === 40 ? "conviction" : `conviction-${lev}x`,
    name: lev === 40 ? "Conviction" : `Conviction (${lev}x)`,
    blurb: "Only takes the strongest signals with the 4h trend, at max leverage, and lets winners run.",
    timeframe: "15m",
    venue: "hyperliquid",
    symbols: ALL,
    warmup: 900,
    prepare(s) {
      const pick = convictionSignal(s);
      const liq = VENUES.hyperliquid.liquidationMove(s.symbol, Math.min(lev, VENUES.hyperliquid.maxLeverage(s.symbol)));
      const stopDist = Math.min(0.01, liq * 0.8);
      return {
        decide(i, pos) {
          if (pos) return HOLD;
          const side = pick(i);
          if (!side) return HOLD;
          const px = s.c[i];
          return {
            action: "open",
            side,
            leverage: lev,
            marginFrac,
            stopPrice: stopFor(side, px, stopDist),
            trail: { pct: 0.03, activatePct: 0.02 },
            maxHoldBars: null,
            reason: `conviction ${side}`,
          };
        },
      };
    },
  };
}

/**
 * Hugo's plan: swing for one big win at max leverage on a small slice, and
 * once the stake has doubled, bank it and drop to low leverage for good.
 */
export const moonshot: AgentSpec = {
  id: "moonshot",
  name: "Moonshot",
  blurb: "Max leverage on 10% of the stake until it doubles, then banks it and drops to 3x.",
  timeframe: "15m",
  venue: "hyperliquid",
  symbols: ALL,
  warmup: 900,
  prepare(s) {
    const pick = convictionSignal(s);
    const maxLev = VENUES.hyperliquid.maxLeverage(s.symbol);
    const liq = VENUES.hyperliquid.liquidationMove(s.symbol, maxLev);
    let startEq: number | null = null;
    let safe = false;
    return {
      decide(i, pos, equity) {
        startEq ??= equity;
        if (!safe && equity >= 2 * startEq) safe = true;
        if (pos) return HOLD;
        const side = pick(i);
        if (!side) return HOLD;
        const px = s.c[i];
        if (!safe) {
          return {
            action: "open",
            side,
            leverage: maxLev,
            marginFrac: 0.1,
            stopPrice: stopFor(side, px, Math.min(0.01, liq * 0.8)),
            trail: { pct: 0.03, activatePct: 0.02 },
            maxHoldBars: null,
            reason: `moonshot ${maxLev}x`,
          };
        }
        return {
          action: "open",
          side,
          leverage: 3,
          marginFrac: 0.3,
          stopPrice: stopFor(side, px, 0.02),
          trail: { pct: 0.04, activatePct: 0.03 },
          maxHoldBars: null,
          reason: "banked, 3x",
        };
      },
    };
  },
};

/* ─────────────────────────  Degen (Papertrade 1000x)  ───────────────────────── */

export const degen: AgentSpec = {
  id: "degen",
  name: "Degen",
  blurb: "One $10 ticket a day at 1000x on Papertrade, with the hourly trend, aiming for +0.3%.",
  timeframe: "1h",
  venue: "papertrade",
  symbols: ["BTC", "ETH"],
  warmup: 80,
  prepare(s) {
    const fast = emaSeries(s.c, 24);
    const slow = emaSeries(s.c, 72);
    return {
      decide(i, pos, equity) {
        if (pos || new Date(s.t[i]).getUTCHours() !== 23) return HOLD;
        const side: Side = fast[i] > slow[i] ? "long" : "short";
        const px = s.c[i];
        return {
          action: "open",
          side,
          leverage: 1000,
          marginUsd: Math.min(10, equity),
          takePrice: takeFor(side, px, 0.003),
          maxHoldBars: 24,
          reason: "daily ticket",
        };
      },
    };
  },
};

/* ─────────────────────────────  Roster  ───────────────────────────── */

/** The arena's headline agents. */
export function arenaRoster(): AgentSpec[] {
  return [hodl, pooterV5(), bracket, runner, pyramid, fader, scalper, memory, conviction(), moonshot, degen];
}

/** Variants that answer "what if": leverage, direction and the max-hold cap. */
export function experimentRoster(): AgentSpec[] {
  return [
    pooterV5({ leverage: 3 }),
    pooterV5({ leverage: 10 }),
    pooterV5({ leverage: 40 }),
    pooterV5({ direction: "both" }),
    pooterV5({ maxHoldBars: null }),
    conviction({ leverage: 5 }),
    conviction({ leverage: 10 }),
    conviction({ leverage: 20 }),
    runnerAgent({ riskFrac: 0.05 }),
    runnerAgent({ riskFrac: 0.1 }),
    runnerAgent({ riskFrac: 0.05, pyramidAdds: 3 }),
    runnerAgent({ riskFrac: 0.1, pyramidAdds: 3 }),
  ];
}
