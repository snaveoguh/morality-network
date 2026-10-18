/**
 * Arena simulation engine. One agent, one symbol, one bar series, one venue.
 *
 * Timing: the agent decides at the close of bar i; opens fill at the open of
 * bar i+1. Stops, trails, take-profits and liquidations are checked against
 * each bar's high/low, pessimistically (adverse levels before favourable ones,
 * and the trail only ratchets after the bar's checks). Signal and max-hold
 * exits fill at the bar close. Funding settles per bar on open notional.
 */

import type {
  AddDecision,
  AgentSpec,
  ClosedTrade,
  Decision,
  EquityPoint,
  ExitKind,
  OpenDecision,
  OpenPosition,
  Series,
} from "./types";
import { VENUES, sideSign, type VenueModel } from "./venues";

export interface SimOptions {
  startEquity?: number;
  /** sample the equity curve every N bars (default: one point per day) */
  sampleEvery?: number;
  /** stop trading once equity falls below this (default $1) */
  bustBelow?: number;
  /** finer bars (e.g. 1m) of the same market, used to resolve stops, trails,
   *  targets and liquidations inside each coarse bar */
  fine?: Series;
}

export interface SimResult {
  agentId: string;
  symbol: string;
  venue: string;
  startEquity: number;
  endEquity: number;
  trades: ClosedTrade[];
  curve: EquityPoint[];
  busted: boolean;
  bustTime: number | null;
}

export function simulate(spec: AgentSpec, s: Series, opts: SimOptions = {}): SimResult {
  const venue = VENUES[spec.venue];
  const start = opts.startEquity ?? 1000;
  const bustBelow = opts.bustBelow ?? 1;
  const sampleEvery = opts.sampleEvery ?? Math.max(1, Math.round(86_400_000 / (s.t[1] - s.t[0] || 86_400_000)));
  const rt = spec.prepare(s);

  let equity = start;
  let pos = null as OpenPosition | null;
  let pending = null as OpenDecision | null;
  let pendingAdd = null as AddDecision | null;
  const trades: ClosedTrade[] = [];
  const curve: EquityPoint[] = [];
  let busted = false;
  let bustTime: number | null = null;

  const close = (i: number, exitPrice: number, kind: ExitKind) => {
    const p = pos!;
    // `net` is the change to equity at close; the entry fee already left
    // equity at open, so the trade's reported PnL subtracts it again.
    let net: number;
    let fee = 0;
    if (kind === "liquidation") {
      net = -p.margin * venue.liquidationLoss;
    } else {
      const fill = exitPrice * (1 - sideSign(p.side) * venue.slippage);
      const raw = p.qty * (fill - p.entryPrice) * sideSign(p.side);
      const adj = raw > 0 ? venue.adjustWin(s.symbol, raw, p.entryPrice, fill) : raw;
      fee = p.qty * fill * venue.feeRate;
      // isolated margin: you can never lose more than you posted
      net = Math.max(-p.margin, adj - fee - p.fundingPaid);
      exitPrice = fill;
    }
    equity += net;
    trades.push({
      agentId: spec.id,
      symbol: s.symbol,
      side: p.side,
      entryTime: p.entryTime,
      exitTime: s.t[i],
      entryPrice: p.entryPrice,
      exitPrice,
      leverage: p.leverage,
      margin: p.margin,
      notional: p.notional,
      pnl: net - p.feesPaid,
      roe: (net - p.feesPaid) / p.margin,
      feesPaid: p.feesPaid + fee,
      fundingPaid: p.fundingPaid,
      exit: kind,
      bars: i - p.entryIndex,
      reason: p.reason,
    });
    pos = null;
  };

  const open = (i: number, d: OpenDecision) => {
    const lev = Math.max(1, Math.min(d.leverage, venue.maxLeverage(s.symbol)));
    let margin = d.marginUsd ?? equity * Math.max(0, Math.min(1, d.marginFrac ?? 0));
    margin = Math.min(margin, equity);
    if (!(margin > 0.01)) return;
    const fill = s.o[i] * (1 + sideSign(d.side) * venue.slippage);
    const notional = margin * lev;
    const qty = notional / fill;
    const fee = notional * venue.feeRate;
    // entry fee is paid out of equity immediately; it is reported on the trade
    equity -= fee;
    pos = {
      side: d.side,
      entryPrice: fill,
      entryIndex: i,
      entryTime: s.t[i],
      qty,
      notional,
      margin,
      leverage: lev,
      stopPrice: d.stopPrice ?? null,
      takePrice: d.takePrice ?? null,
      trail: d.trail ?? null,
      peak: fill,
      maxHoldBars: d.maxHoldBars ?? null,
      adds: 0,
      lastFill: fill,
      fundingPaid: 0,
      feesPaid: fee,
      reason: d.reason,
    };
  };

  // scale in at the bar open; the entry becomes the size-weighted average,
  // so the liquidation price moves toward the market as the position grows
  const add = (i: number, p: OpenPosition, d: AddDecision) => {
    const free = equity - p.margin;
    const margin = Math.min(equity * Math.max(0, Math.min(1, d.marginFrac)), free);
    if (!(margin > 0.01)) return;
    const fill = s.o[i] * (1 + sideSign(p.side) * venue.slippage);
    const notional = margin * p.leverage;
    const qty = notional / fill;
    const fee = notional * venue.feeRate;
    equity -= fee;
    p.entryPrice = (p.entryPrice * p.qty + fill * qty) / (p.qty + qty);
    p.qty += qty;
    p.notional += notional;
    p.margin += margin;
    p.feesPaid += fee;
    p.adds += 1;
    p.lastFill = fill;
    if (d.stopPrice != null) p.stopPrice = d.stopPrice;
  };

  const fine = opts.fine && opts.fine.n > 0 ? opts.fine : null;
  const barMs = s.n > 1 ? s.t[1] - s.t[0] : 0;
  let fp = 0;
  // walk the fine bars inside coarse bar i; falls back to the path model
  // when the fine series has a gap there
  const fineExit = (p: OpenPosition, i: number) => {
    const f = fine!;
    const from = s.t[i];
    const to = from + barMs;
    while (fp < f.n && f.t[fp] < from) fp++;
    if (fp >= f.n || f.t[fp] >= to) return pathExit(p, s.o[i], s.h[i], s.l[i], s.c[i], s.symbol, venue);
    for (let j = fp; j < f.n && f.t[j] < to; j++) {
      const e = barExit(p, f.o[j], f.h[j], f.l[j], s.symbol, venue);
      if (e) return e;
      ratchet(p, f.h[j], f.l[j]);
    }
    return null;
  };

  for (let i = spec.warmup; i < s.n; i++) {
    if (busted) break;

    if (pending && !pos) {
      open(i, pending);
    }
    pending = null;
    if (pendingAdd && pos) {
      add(i, pos, pendingAdd);
    }
    pendingAdd = null;

    if (pos) {
      const exit = fine ? fineExit(pos, i) : pathExit(pos, s.o[i], s.h[i], s.l[i], s.c[i], s.symbol, venue);
      if (exit) close(i, exit.price, exit.kind);
    }

    if (pos) {
      if (venue.chargesFunding && s.funding[i] !== 0) {
        pos.fundingPaid += pos.qty * s.c[i] * s.funding[i] * sideSign(pos.side);
      }

      if (pos.maxHoldBars != null && i - pos.entryIndex >= pos.maxHoldBars) {
        close(i, s.c[i], "max-hold");
      }
    }

    const decision: Decision = i < s.n - 1 ? rt.decide(i, pos, equity) : { action: "hold" };
    if (decision.action === "close" && pos) {
      pos.reason = pos.reason || decision.reason;
      close(i, s.c[i], "signal");
    } else if (decision.action === "open" && !pos) {
      pending = decision;
    } else if (decision.action === "add" && pos) {
      pendingAdd = decision;
    }

    if ((i - spec.warmup) % sampleEvery === 0 || i === s.n - 1) {
      curve.push({ t: s.t[i], equity: equity + (pos ? unrealised(pos, s.c[i], venue, s.symbol) : 0) });
    }

    if (!pos && equity < bustBelow) {
      busted = true;
      bustTime = s.t[i];
    }
  }

  if (pos) close(s.n - 1, s.c[s.n - 1], "end");

  return {
    agentId: spec.id,
    symbol: s.symbol,
    venue: venue.label,
    startEquity: start,
    endEquity: equity,
    trades,
    curve,
    busted,
    bustTime,
  };
}

function unrealised(p: OpenPosition, price: number, venue: VenueModel, symbol: string): number {
  const raw = p.qty * (price - p.entryPrice) * sideSign(p.side);
  const adj = raw > 0 ? venue.adjustWin(symbol, raw, p.entryPrice, price) : raw;
  return Math.max(-p.margin, adj - p.fundingPaid);
}

function ratchet(p: OpenPosition, hi: number, lo: number): void {
  if (p.side === "long") p.peak = Math.max(p.peak, hi);
  else p.peak = Math.min(p.peak, lo);
}

/**
 * Neutral intrabar path for a coarse bar: a green bar is assumed to trade
 * open → low → high → close, a red bar open → high → low → close. Each leg is
 * checked in order and the trail ratchets between legs.
 */
function pathExit(
  p: OpenPosition, o: number, h: number, l: number, c: number, symbol: string, venue: VenueModel,
): { price: number; kind: ExitKind } | null {
  // each leg as [open, high, low]
  const legs: Array<[number, number, number]> = c >= o
    ? [[o, o, l], [l, h, l], [h, h, c]]
    : [[o, h, o], [h, h, l], [l, c, l]];
  for (const [lo_, hi_, lw_] of legs) {
    const e = barExit(p, lo_, hi_, lw_, symbol, venue);
    if (e) return e;
    ratchet(p, hi_, lw_);
  }
  return null;
}

function barExit(
  p: OpenPosition, o: number, hi: number, lo: number, symbol: string, venue: VenueModel,
): { price: number; kind: ExitKind } | null {
  const liqMove = venue.liquidationMove(symbol, p.leverage);
  // trail level from the peak reached before this bar
  let trailLevel: number | null = null;
  if (p.trail) {
    const gained = p.side === "long" ? p.peak / p.entryPrice - 1 : 1 - p.peak / p.entryPrice;
    if (gained >= p.trail.activatePct) {
      trailLevel = p.side === "long" ? p.peak * (1 - p.trail.pct) : p.peak * (1 + p.trail.pct);
    }
  }

  if (p.side === "long") {
    const liq = Number.isFinite(liqMove) ? p.entryPrice * (1 - liqMove) : -Infinity;
    const stop = Math.max(p.stopPrice ?? -Infinity, trailLevel ?? -Infinity);
    const adverse = Math.max(liq, stop);
    if (lo <= adverse) {
      if (liq >= stop) return { price: liq, kind: "liquidation" };
      // a gap through the stop fills at the open, which may also be past liq
      const fill = Math.min(o, stop);
      if (fill <= liq) return { price: liq, kind: "liquidation" };
      return { price: fill, kind: trailLevel != null && trailLevel >= (p.stopPrice ?? -Infinity) ? "trail" : "stop" };
    }
    if (p.takePrice != null && hi >= p.takePrice) return { price: Math.max(o, p.takePrice), kind: "take" };
  } else {
    const liq = Number.isFinite(liqMove) ? p.entryPrice * (1 + liqMove) : Infinity;
    const stop = Math.min(p.stopPrice ?? Infinity, trailLevel ?? Infinity);
    const adverse = Math.min(liq, stop);
    if (hi >= adverse) {
      if (liq <= stop) return { price: liq, kind: "liquidation" };
      const fill = Math.max(o, stop);
      if (fill >= liq) return { price: liq, kind: "liquidation" };
      return { price: fill, kind: trailLevel != null && trailLevel <= (p.stopPrice ?? Infinity) ? "trail" : "stop" };
    }
    if (p.takePrice != null && lo <= p.takePrice) return { price: Math.min(o, p.takePrice), kind: "take" };
  }
  return null;
}
