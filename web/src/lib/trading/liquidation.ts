/**
 * liquidation.ts — how far price can move against a new position before
 * Hyperliquid liquidates it, estimated before the order is sent.
 *
 * Maintenance margin is half the initial margin at the market's maximum
 * leverage: l = 1 / (2 × maxLeverage) of notional. An account is liquidated
 * when its equity falls to the maintenance margin of its positions.
 * (https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations)
 *
 * On cross margin the whole account backs every position, so one position's
 * distance looks huge while a move across the book is what actually kills the
 * account. Both are computed and the smaller one is used.
 */

import type { AccountRead, Market } from "./hl-port";

/** The liquidation distance must be at least this many times the stop distance. */
export const MIN_LIQUIDATION_TO_STOP = 2;
/**
 * The estimate must clear the bar by this much, so that fees, slippage and
 * margin tiers do not turn an accepted entry into a breach once it has filled.
 */
const ESTIMATE_HEADROOM = 1.1;
const FEE_ALLOWANCE = 0.001;

export interface LiquidationEstimate {
  /** Adverse move as a fraction of price; the smaller of the two below. */
  distancePct: number;
  /** Only this market moves. */
  singlePct: number;
  /** Every cross position on the ledger moves against us by the same fraction. */
  bookPct: number;
}

const maintenanceRate = (maxLeverage: number | null | undefined) => 1 / (2 * Math.max(1, maxLeverage ?? 1));

export function estimateLiquidation(args: {
  account: AccountRead;
  market: Pick<Market, "symbol" | "maxLeverage" | "onlyIsolated" | "dex">;
  isShort: boolean;
  notionalUsd: number;
  leverage: number;
}): LiquidationEstimate {
  const { account, market, isShort, notionalUsd, leverage } = args;
  const dex = market.dex ?? (market.symbol.includes(":") ? market.symbol.split(":")[0] : "");
  const ledger = account.ledgers.get(dex);
  if (!ledger || account.failedDexes.includes(dex)) throw new Error(`margin state for ${market.symbol} is unavailable`);
  if (!(notionalUsd > 0) || !(leverage >= 1)) throw new Error("invalid notional or leverage");

  const rate = maintenanceRate(market.maxLeverage);
  const single = (equityUsd: number, notional: number) =>
    Math.max(0, (equityUsd / notional - rate) / (isShort ? 1 + rate : 1 - rate));

  if (market.onlyIsolated) {
    const pct = single(notionalUsd / leverage - notionalUsd * FEE_ALLOWANCE, notionalUsd);
    return { distancePct: pct, singlePct: pct, bookPct: pct };
  }

  let equity = ledger.accountValueUsd - notionalUsd * FEE_ALLOWANCE;
  if (dex) {
    // Entries on a builder dex first move their margin over (ensureBuilderDexMargin).
    const required = (notionalUsd / leverage) * 1.1 + 1;
    equity += Math.max(0, required - ledger.withdrawableUsd);
  }

  let sameNotional = notionalUsd;
  let othersMaintenance = 0;
  let bookNotional = notionalUsd;
  let bookMaintenance = notionalUsd * rate;
  for (const position of account.positions) {
    if ((position.dex ?? "") !== dex) continue;
    if (position.isolated) {
      equity -= position.notionalUsd / position.leverage; // its margin backs only itself
      continue;
    }
    const maintenance = position.notionalUsd * maintenanceRate(position.maxLeverage);
    bookNotional += position.notionalUsd;
    bookMaintenance += maintenance;
    if (position.symbol === market.symbol && position.isShort === isShort) sameNotional += position.notionalUsd;
    else othersMaintenance += maintenance;
  }

  const singlePct = single(equity - othersMaintenance, sameNotional);
  // Maintenance grows with price on shorts; (1 + d) on all of it is the cautious side.
  const bookPct = Math.max(0, (equity - bookMaintenance) / (bookNotional + bookMaintenance));
  return { distancePct: Math.min(singlePct, bookPct), singlePct, bookPct };
}

/** Null when the entry is acceptable, otherwise the reason to reject it. */
export function rejectForLiquidation(estimate: LiquidationEstimate, stopPricePct: number): string | null {
  const required = stopPricePct * MIN_LIQUIDATION_TO_STOP;
  if (!(stopPricePct > 0)) return "liquidation-distance: no stop distance to compare with";
  if (estimate.distancePct >= required * ESTIMATE_HEADROOM) return null;
  return (
    `liquidation-distance: about ${(estimate.distancePct * 100).toFixed(1)}% away, ` +
    `needs ${(required * ESTIMATE_HEADROOM * 100).toFixed(1)}% for a ${(stopPricePct * 100).toFixed(1)}% stop`
  );
}

/** Distance to the price Hyperliquid reports. Null when it reports none (well covered on cross margin). */
export function reportedDistancePct(entryPx: number, isShort: boolean, liquidationPx: number | null): number | null {
  if (liquidationPx === null || !(entryPx > 0)) return null;
  return Math.max(0, ((liquidationPx - entryPx) / entryPx) * (isShort ? 1 : -1));
}
