/**
 * Venue cost models. Each venue answers three questions the engine asks:
 * what does it cost to get in and out, where does a position get liquidated,
 * and how much of a winning close do you actually keep.
 */

import type { Side, VenueId } from "./types";

export interface VenueModel {
  id: VenueId;
  label: string;
  /** fee per side as a fraction of notional */
  feeRate: number;
  /** assumed market-order slippage per side, fraction of price */
  slippage: number;
  chargesFunding: boolean;
  maxLeverage(symbol: string): number;
  /** adverse price move (fraction) at which the position is liquidated */
  liquidationMove(symbol: string, leverage: number): number;
  /** what a liquidation costs, as a fraction of posted margin */
  liquidationLoss: number;
  /** venue haircut on a profitable close; identity for normal exchanges */
  adjustWin(symbol: string, rawPnl: number, entry: number, exit: number): number;
  symbols: string[] | null;
}

// Hyperliquid max leverage per asset; maintenance margin is half the initial
// margin at max leverage (HL docs), so liquidation sits at 1/lev - 1/(2*max).
const HL_MAX_LEVERAGE: Record<string, number> = { BTC: 40, ETH: 25, SOL: 20 };
const hlMax = (symbol: string) => HL_MAX_LEVERAGE[symbol] ?? 10;

const hyperliquid: VenueModel = {
  id: "hyperliquid",
  label: "Hyperliquid",
  feeRate: 0.00045, // base-tier taker
  slippage: 0.0001,
  chargesFunding: true,
  maxLeverage: hlMax,
  liquidationMove: (symbol, lev) => Math.max(0, 1 / lev - 1 / (2 * hlMax(symbol))),
  liquidationLoss: 1,
  adjustWin: (_s, raw) => raw,
  symbols: null,
};

const dxap: VenueModel = {
  ...hyperliquid,
  id: "dxap",
  label: "DXAP on Hyperliquid",
  feeRate: hyperliquid.feeRate + 0.00025, // DXAP adds 2.5 bps on agent volume
};

// Papertrade: synthetic swaps vs the LP at HL BBO mid. No fees, spread or
// funding; bust 5 bps inside zero-equity; winning closes go through a 0.2 bp
// deadband, the asymmetric impact curve, then a 2% win fee (docs, Oct 2026).
const PT_POSITION_MULTIPLIER: Record<string, number> = { BTC: 814.598, ETH: 483.979 };

function papertradeWin(symbol: string, rawPnl: number, entry: number, exit: number): number {
  if (rawPnl <= 0) return rawPnl;
  const deadband = entry / 50_000;
  const effMove = Math.abs(exit - entry) - deadband;
  if (effMove <= 0) return 0;
  const move = effMove / entry;
  const scaledRaw = rawPnl * (effMove / Math.abs(exit - entry));
  const baseRate = 0.1;
  const rateMultiplier = 15_000;
  const referenceNotional = 100_000;
  const pm = PT_POSITION_MULTIPLIER[symbol] ?? 814.598;
  const term1 = 1 / (move * rateMultiplier);
  const term2 = referenceNotional / (1e6 * move * pm);
  const scale = (1 - baseRate) / (1 + term1 + term2);
  return scaledRaw * scale * 0.98;
}

const papertrade: VenueModel = {
  id: "papertrade",
  label: "Papertrade",
  feeRate: 0,
  slippage: 0,
  chargesFunding: false,
  maxLeverage: () => 1000,
  liquidationMove: (_s, lev) => Math.max(0, 1 / lev - 0.0005),
  liquidationLoss: 1,
  adjustWin: papertradeWin,
  symbols: ["BTC", "ETH"],
};

const spot: VenueModel = {
  id: "spot",
  label: "Spot",
  feeRate: 0.0004,
  slippage: 0.0001,
  chargesFunding: false,
  maxLeverage: () => 1,
  liquidationMove: () => Infinity,
  liquidationLoss: 1,
  adjustWin: (_s, raw) => raw,
  symbols: null,
};

export const VENUES: Record<VenueId, VenueModel> = { hyperliquid, dxap, papertrade, spot };

export function sideSign(side: Side): 1 | -1 {
  return side === "long" ? 1 : -1;
}
