/**
 * Agent arena — shared types. The same agent definitions drive the historical
 * backtest (scripts/arena/backtest.ts) and the live paper runner, so nothing
 * here may touch the network, the database or an SDK.
 */

export type Timeframe = "1m" | "15m" | "1h" | "4h";
export type Side = "long" | "short";
export type VenueId = "hyperliquid" | "dxap" | "papertrade" | "spot";

export const TIMEFRAME_MS: Record<Timeframe, number> = {
  "1m": 60_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
};

/** Column-oriented OHLCV bars, oldest first. `funding` is the sum of perp
 *  funding rates that settled inside each bar (positive = longs pay). */
export interface Series {
  symbol: string;
  tf: Timeframe;
  n: number;
  t: Float64Array;
  o: Float64Array;
  h: Float64Array;
  l: Float64Array;
  c: Float64Array;
  v: Float64Array;
  funding: Float64Array;
}

export interface OpenPosition {
  side: Side;
  entryPrice: number;
  entryIndex: number;
  entryTime: number;
  qty: number;
  notional: number;
  margin: number;
  leverage: number;
  stopPrice: number | null;
  takePrice: number | null;
  trail: { pct: number; activatePct: number } | null;
  /** best price seen since entry (high for longs, low for shorts) */
  peak: number;
  maxHoldBars: number | null;
  /** units added after the first entry */
  adds: number;
  /** fill price of the most recent entry or add */
  lastFill: number;
  fundingPaid: number;
  feesPaid: number;
  reason: string;
}

export interface OpenDecision {
  action: "open";
  side: Side;
  leverage: number;
  /** fraction of current equity posted as isolated margin (0-1) */
  marginFrac?: number;
  /** fixed USD margin instead of a fraction (lottery-style agents) */
  marginUsd?: number;
  stopPrice?: number | null;
  takePrice?: number | null;
  trail?: { pct: number; activatePct: number } | null;
  maxHoldBars?: number | null;
  reason: string;
}

/** Add to an open position at the next bar's open, at the position's
 *  leverage. The new stop (if given) applies to the whole position. */
export interface AddDecision {
  action: "add";
  marginFrac: number;
  stopPrice?: number | null;
  reason: string;
}

export type Decision =
  | { action: "hold" }
  | { action: "close"; reason: string }
  | OpenDecision
  | AddDecision;

export interface AgentRuntime {
  /** Called at the close of bar i. Must only read data at indices <= i. */
  decide(i: number, pos: OpenPosition | null, equity: number): Decision;
}

export interface AgentSpec {
  id: string;
  name: string;
  /** one-line personality shown on the leaderboard */
  blurb: string;
  timeframe: Timeframe;
  venue: VenueId;
  /** symbols this agent may trade (venue limits still apply) */
  symbols: string[];
  /** first bar index the agent is allowed to act on */
  warmup: number;
  prepare(s: Series): AgentRuntime;
}

export type ExitKind = "stop" | "trail" | "take" | "liquidation" | "signal" | "max-hold" | "end";

export interface ClosedTrade {
  agentId: string;
  symbol: string;
  side: Side;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  leverage: number;
  margin: number;
  notional: number;
  /** net PnL in USD after fees, funding and venue haircuts */
  pnl: number;
  /** net PnL as a fraction of margin */
  roe: number;
  feesPaid: number;
  fundingPaid: number;
  exit: ExitKind;
  bars: number;
  reason: string;
}

export interface EquityPoint {
  t: number;
  equity: number;
}
