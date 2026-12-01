// Read-side market state. Pure: takes a decoded pm-AMM Market account and
// returns plain JSON-safe values. No RPC here, and only the SDK's chain-free
// math entry point is imported, so the browser can use this for previews.
//
// Price (paper §dynamic pm-AMM): P(YES) = Φ((y − x) / L_eff), with
// L_eff = L_0 · sqrt(T − t). Reserves and L_0 are I80F48 fixed-point.

import type { MarketAccount } from "@pm-amm/sdk";
import { estimateSwapOutput, i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";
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
  /** Pool reserves accrued to now, in outcome tokens (human units). */
  reserveYes: number;
  reserveNo: number;
  /** Effective liquidity now, in raw 6-dp units (for swap previews). */
  lEff: number;
  resolved: boolean;
  outcome: MarketOutcome | null;
  tradingOpen: boolean;
}

/** The on-chain name is a zero-padded 64-byte UTF-8 buffer. */
export function decodeMarketName(bytes: number[] | undefined): string {
  if (!bytes) return "";
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(
    Uint8Array.from(end === -1 ? bytes : bytes.slice(0, end)),
  );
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
  const remaining = Math.max(0, endTs - nowSecs);
  const lEff = lZero * Math.sqrt(remaining);

  // Stored reserves are as of the last accrual. Every instruction accrues
  // first, which shrinks both reserves in step with L_eff (the released part
  // goes to LPs) and leaves the price unchanged. Bring them forward to now
  // so previews match what a trade would actually meet.
  const lastAccrualTs = Number(account.lastAccrualTs.toString());
  const remainingAtAccrual = Math.max(0, endTs - lastAccrualTs);
  const decay =
    remainingAtAccrual > 0 ? Math.sqrt(remaining / remainingAtAccrual) : 0;
  const xStored = i80f48ToNumber(account.reserveYes);
  const yStored = i80f48ToNumber(account.reserveNo);
  const lEffStored = lZero * Math.sqrt(remainingAtAccrual);
  const x = xStored * decay;
  const y = yStored * decay;
  const outcome = outcomeFromWinningSide(account.resolved, account.winningSide);

  let yesPrice: number | null = null;
  if (outcome) yesPrice = outcome === "yes" ? 1 : 0;
  else if (lEffStored > 0) yesPrice = priceFromReserves(xStored, yStored, lEffStored);

  return {
    address,
    name: decodeMarketName(account.name),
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

/** Swap fee on the mUSDC leg, in bps (program constant SWAP_FEE_BPS). */
export const SWAP_FEE_BPS = 200;

/**
 * Preview of buying one side with `usdc` mUSDC: the 2% fee comes off the
 * input, the rest trades against the curve. Float maths for display and for
 * a slippage floor — the program computes the real output.
 */
export function previewBuy(
  state: Pick<MarketState, "reserveYes" | "reserveNo" | "lEff">,
  side: MarketOutcome,
  usdc: number,
): { tokensOut: number; avgPrice: number; priceAfter: number } | null {
  if (!(usdc > 0) || !(state.lEff > 0)) return null;
  const net = usdc * (1 - SWAP_FEE_BPS / 10_000);
  const est = estimateSwapOutput(
    state.reserveYes,
    state.reserveNo,
    state.lEff / 1e6,
    net,
    side,
  );
  if (!Number.isFinite(est.output) || est.output <= 0) return null;
  return {
    tokensOut: est.output,
    avgPrice: usdc / est.output,
    priceAfter: est.priceAfter,
  };
}
