// ============================================================================
// ASK — market assets and their technicals, computed in code.
//
// For "what's the S&P 500 outlook? any resistance levels?" the model gets
// numbers worked out here from Hyperliquid candles, never its own guesses:
// last price, 1/7/30-day change, 20/50/200-day moving averages, RSI(14),
// swing-high resistances and swing-low supports, and the 30-day range.
// Pure and deterministic; the fetching lives in lib/ask-markets.ts.
//
// Hyperliquid note: on the main dex `SPX` is the SPX6900 memecoin, not the
// S&P 500. Indices, gold, oil and stocks are HIP-3 perps on the `xyz` dex.
// ============================================================================

import type { Candle } from "@/lib/liquidation-map";
import { findPriceLevels } from "@/lib/price-levels";

export interface MarketAsset {
  label: string;
  /** Hyperliquid coins to try in order (first with candles wins). */
  hl: string[];
  /** Symbols in pooter.signals (the trader's engine symbols). */
  signals: string[];
  match: RegExp;
}

const stock = (ticker: string, label: string, names: string): MarketAsset => ({
  label,
  hl: [`xyz:${ticker}`],
  signals: [`xyz:${ticker}`],
  match: new RegExp(`(?:^|[^a-z0-9])\\$?(?:${ticker.toLowerCase()}|${names})(?![a-z0-9])`, "i"),
});

export const MARKET_ASSETS: readonly MarketAsset[] = [
  {
    label: "S&P 500",
    hl: ["xyz:SP500"],
    signals: ["SPX"],
    match: /s\s?&\s?p(?:\s?500)?|s and p\b|\bsp\s?500\b|\bspx\b|\bspy\b|\bus stocks\b/i,
  },
  {
    label: "Nasdaq 100 (XYZ100)",
    hl: ["xyz:XYZ100"],
    signals: ["XYZ100", "NDX"],
    match: /\bnasdaq(?:[\s-]?100)?\b|\bndx\b|\bqqq\b|\bxyz100\b/i,
  },
  {
    label: "Gold",
    hl: ["xyz:GOLD", "PAXG"],
    signals: ["PAXG", "xyz:GOLD"],
    match: /\bgold\b|\bxau\b|\bpaxg\b/i,
  },
  { label: "Silver", hl: ["xyz:SILVER"], signals: ["xyz:SILVER"], match: /\bsilver\b|\bxag\b/i },
  {
    label: "Oil (WTI crude)",
    hl: ["xyz:CL", "xyz:OIL", "xyz:WTI"],
    signals: ["OIL"],
    match: /\boil\b|\bcrude\b|\bwti\b|\bbrent\b/i,
  },
  stock("TSLA", "Tesla (TSLA)", "tesla"),
  stock("NVDA", "Nvidia (NVDA)", "nvidia"),
  stock("AAPL", "Apple (AAPL)", "apple"),
  stock("MSFT", "Microsoft (MSFT)", "microsoft"),
  stock("GOOGL", "Alphabet (GOOGL)", "google|alphabet"),
  stock("META", "Meta (META)", "meta platforms|facebook"),
  stock("AMZN", "Amazon (AMZN)", "amazon"),
  stock("MSTR", "Strategy (MSTR)", "microstrategy"),
  stock("COIN", "Coinbase (COIN)", "coinbase"),
  { label: "Bitcoin (BTC)", hl: ["BTC"], signals: ["BTC"], match: /\bbtc\b|\bbitcoin\b|\bxbt\b/i },
  { label: "Ether (ETH)", hl: ["ETH"], signals: ["ETH"], match: /\beth\b|\bether(?:eum)?\b/i },
  { label: "Solana (SOL)", hl: ["SOL"], signals: ["SOL"], match: /\bsol\b|\bsolana\b/i },
  { label: "Hyperliquid (HYPE)", hl: ["HYPE"], signals: ["HYPE"], match: /\$hype\b|\bhype (?:token|coin|price)\b/i },
];

const MAX_ASSETS = 3;

/** Indices, commodities, stocks and majors named in the question, in order of appearance. */
export function marketAssetsInQuestion(question: string): MarketAsset[] {
  return MARKET_ASSETS.map((a) => ({ a, at: question.search(a.match) }))
    .filter((x) => x.at >= 0)
    .sort((x, y) => x.at - y.at)
    .slice(0, MAX_ASSETS)
    .map((x) => x.a);
}

// ── Maths ───────────────────────────────────────────────────────────────

export function sma(closes: number[], period: number): number | null {
  if (closes.length < period || period <= 0) return null;
  const slice = closes.slice(-period);
  return slice.reduce((s, c) => s + c, 0) / period;
}

/** Wilder's RSI over `period` (default 14). Null without period + 1 closes. */
export function rsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

/** Percent change from the close `days` daily candles before the last one. */
function change(daily: Candle[], price: number, days: number): number | null {
  const ref = daily[daily.length - 1 - days];
  return ref && ref.c > 0 ? ((price - ref.c) / ref.c) * 100 : null;
}

export interface Technicals {
  price: number;
  change1d: number | null;
  change7d: number | null;
  change30d: number | null;
  ma: { period: number; value: number; above: boolean }[];
  rsi14: number | null;
  supports: number[];
  resistances: number[];
  high30d: number | null;
  low30d: number | null;
}

/**
 * Technicals from daily candles (for changes, MAs, RSI and the 30-day range)
 * and intraday candles (4h, for swing levels). The last candle of each may
 * be the one still forming; the price is the latest close.
 */
export function computeTechnicals(daily: Candle[], intraday: Candle[]): Technicals | null {
  const last = intraday[intraday.length - 1] ?? daily[daily.length - 1];
  if (!last || !(last.c > 0) || daily.length < 2) return null;
  const price = last.c;
  const closes = daily.map((c) => c.c);
  closes[closes.length - 1] = price;

  const ma = [20, 50, 200]
    .map((period) => ({ period, value: sma(closes, period) }))
    .filter((m): m is { period: number; value: number } => m.value != null)
    .map((m) => ({ ...m, above: price > m.value }));

  // Swing levels: 4h swings holding 4 candles (16 hours) each way, merged
  // within 0.8%, up to 3 a side within 15% of price. Daily swings fill in
  // when the intraday window is short.
  const source = intraday.length >= 30 ? intraday : daily;
  const levels = findPriceLevels(source, price, {
    swing: source === intraday ? 4 : 3,
    tolerancePct: 0.008,
    perSide: 3,
    rangePct: 0.15,
  });
  const byDistance = (a: number, b: number) => Math.abs(a - price) - Math.abs(b - price);

  const month = daily.slice(-30);
  return {
    price,
    change1d: change(daily, price, 1),
    change7d: change(daily, price, 7),
    change30d: change(daily, price, 30),
    ma,
    rsi14: rsi(closes),
    supports: levels.filter((l) => l.kind === "support").map((l) => l.price).sort(byDistance),
    resistances: levels.filter((l) => l.kind === "resistance").map((l) => l.price).sort(byDistance),
    high30d: month.length ? Math.max(...month.map((c) => c.h)) : null,
    low30d: month.length ? Math.min(...month.map((c) => c.l)) : null,
  };
}

function num(n: number): string {
  const digits = n >= 1000 ? 0 : n >= 10 ? 2 : 4;
  return n.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

function pct(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "n/a";
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

/** One numbered-fact sentence for the model. */
export function technicalsText(label: string, t: Technicals): string {
  const ma = t.ma.length
    ? t.ma.map((m) => `${m.period}-day ${num(m.value)} (price ${m.above ? "above" : "below"})`).join(", ")
    : "not enough history";
  const rsiNote =
    t.rsi14 == null ? "n/a" : `${t.rsi14.toFixed(0)}${t.rsi14 >= 70 ? " (overbought zone)" : t.rsi14 <= 30 ? " (oversold zone)" : ""}`;
  const list = (xs: number[]) => (xs.length ? xs.map(num).join(", ") : "none found nearby");
  return (
    `${label} technicals from Hyperliquid candles (worked out by pooter world, not the model): last ${num(t.price)}; ` +
    `change ${pct(t.change1d)} 1 day, ${pct(t.change7d)} 7 days, ${pct(t.change30d)} 30 days; ` +
    `moving averages ${ma}; RSI(14, daily) ${rsiNote}; ` +
    `resistance (swing highs, nearest first) ${list(t.resistances)}; support (swing lows, nearest first) ${list(t.supports)}; ` +
    `30-day range ${t.low30d != null ? num(t.low30d) : "n/a"} to ${t.high30d != null ? num(t.high30d) : "n/a"}. ` +
    `Levels are where price turned before, not predictions.`
  );
}
