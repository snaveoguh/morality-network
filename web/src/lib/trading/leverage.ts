/**
 * Leverage for an ordinary (non-conviction) entry: the requested value capped
 * by TRADER_MAX_LEVERAGE and the market's own HL max (SPX 5, BTC 40). With
 * price-space stops it is also capped so the rough isolated liquidation
 * distance (half of 1/leverage) is at least 1.5x the stop, i.e. the stop
 * fires before liquidation: a 2.7% stop allows 12x, a 1% stop 33x.
 * Exported for tests.
 */
export function genericOrderLeverage(args: {
  requested: number;
  configMax: number;
  marketMax: number | null | undefined;
  stopPricePct: number | null;
}): number {
  let lev = Math.min(args.requested, args.configMax);
  if (args.marketMax && args.marketMax > 0) lev = Math.min(lev, args.marketMax);
  if (args.stopPricePct && args.stopPricePct > 0) {
    lev = Math.min(lev, 1 / (3 * args.stopPricePct));
  }
  return Math.max(1, Math.floor(lev));
}
