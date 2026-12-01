// Read-side market state. Pure: takes a decoded pm-AMM Market account and
// returns plain JSON-safe values. No RPC here.
//
// Price (paper §dynamic pm-AMM): P(YES) = Φ((y − x) / L_eff), with
// L_eff = L_0 · sqrt(T − t). Reserves and L_0 are I80F48 fixed-point.

import { decodeName, type MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";
import type { MarketOutcome } from "./outcome";

export interface MarketState {
  address: string;
  name: string;
  authority: string;
  collateralMint: string;
  /** Unix seconds. */
  startTs: number;
  endTs: number;
  /** YES price in [0, 1]; null when the pool has no liquidity. */
  yesPrice: number | null;
  /** Pool reserves in mUSDC-denominated outcome tokens (human units). */
  reserveYes: number;
  reserveNo: number;
  /** Effective liquidity now, in raw 6-dp units (for swap previews). */
  lEff: number;
  resolved: boolean;
  outcome: MarketOutcome | null;
  tradingOpen: boolean;
}

/** On-chain `winning_side`: 0 = unresolved, 1 = YES, 2 = NO. */
export function outcomeFromWinningSide(
  resolved: boolean,
  winningSide: number,
): MarketOutcome | null {
  if (!resolved) return null;
  if (winningSide === 1) return "yes";
  if (winningSide === 2) return "no";
  return null;
}

export function marketStateFromAccount(
  address: string,
  account: MarketAccount,
  nowSecs: number,
): MarketState {
  const startTs = Number(account.startTs.toString());
  const endTs = Number(account.endTs.toString());
  const lZero = i80f48ToNumber(account.lZero);
  const x = i80f48ToNumber(account.reserveYes);
  const y = i80f48ToNumber(account.reserveNo);
  const remaining = Math.max(0, endTs - nowSecs);
  const lEff = lZero * Math.sqrt(remaining);
  const outcome = outcomeFromWinningSide(account.resolved, account.winningSide);

  let yesPrice: number | null = null;
  if (outcome) yesPrice = outcome === "yes" ? 1 : 0;
  else if (lEff > 0) yesPrice = priceFromReserves(x, y, lEff);

  return {
    address,
    name: decodeName(account.name),
    authority: account.authority.toBase58(),
    collateralMint: account.collateralMint.toBase58(),
    startTs,
    endTs,
    yesPrice,
    reserveYes: x / 1e6,
    reserveNo: y / 1e6,
    lEff,
    resolved: account.resolved,
    outcome,
    tradingOpen: !account.resolved && remaining > 0 && lZero > 0,
  };
}
