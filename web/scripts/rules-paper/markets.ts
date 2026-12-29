/** Markets in the test. Max leverage from Hyperliquid's public `meta`, Dec 2026. */

/** The bot's default watch list (HYPERLIQUID_WATCH_MARKETS in trading/config.ts). */
export const WATCH_MARKETS = [
  "BTC", "ETH", "SOL", "HYPE", "XRP", "SUI", "DOGE", "LINK", "AVAX", "BNB",
  "PAXG", "TAO", "ZEC", "FET", "BCH", "WLD", "AAVE", "OP", "ARB",
];

/** Markets the bot has traded that are not on the default list. */
export const EXTRA_MARKETS = [
  "TRUMP", "SPX", "WIF", "xyz:SILVER", "xyz:NVDA", "xyz:GOLD", "xyz:TSLA", "xyz:AAPL",
];

const MAX_LEVERAGE: Record<string, number> = {
  BTC: 40, ETH: 25, SOL: 20, XRP: 20, TAO: 5, FET: 5, OP: 5, SPX: 5, WIF: 5,
  "xyz:SILVER": 25, "xyz:GOLD": 25, "xyz:NVDA": 10, "xyz:TSLA": 20, "xyz:AAPL": 20,
};

export const maxLeverage = (market: string): number => MAX_LEVERAGE[market] ?? 10;
