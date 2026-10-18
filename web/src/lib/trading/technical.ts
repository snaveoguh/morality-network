/**
 * technical.ts — Pure TypeScript technical indicator computation.
 *
 * Fetches candles from Hyperliquid and computes:
 *   RSI(14), Ichimoku Cloud, MACD(12/26/9), EMA crossovers (9/21/55),
 *   Bollinger Bands(20,2), Volume/VWAP.
 *
 * Returns a weighted composite TechnicalSignal used by composite-signal.ts.
 */

import { fetchCandles, getHyperliquidClients } from "./hyperliquid";
import type { TraderExecutionConfig } from "./types";

import { computeTechnicalFromCandles } from "./technical-core";
import type { TechnicalSignal } from "./technical-core";

export * from "./technical-core";

/* ═══════════════════  Main export  ═══════════════════ */

export async function fetchTechnicalSignal(
  config: TraderExecutionConfig,
  symbol: string,
  opts?: { interval?: "1m" | "5m" | "15m" | "1h" | "4h"; count?: number },
): Promise<TechnicalSignal> {
  const interval = opts?.interval ?? "15m";
  const count = opts?.count ?? 100;

  const candles = await fetchCandles(config, symbol, interval, count);
  if (candles.length < 55) {
    return {
      symbol,
      timestamp: Date.now(),
      direction: "neutral",
      strength: 0,
      confidence: 0,
      indicators: {
        rsi14: 50,
        ichimoku: { tenkanSen: 0, kijunSen: 0, senkouSpanA: 0, senkouSpanB: 0, chikouSpan: 0, cloudColor: "neutral" as any, priceVsCloud: "inside" },
        macd: { macd: 0, signal: 0, histogram: 0, crossover: "none" },
        ema: { ema9: 0, ema21: 0, ema55: 0, shortCrossLong: "none", trendAlignment: "mixed" },
        bollinger: { upper: 0, middle: 0, lower: 0, percentB: 0.5, bandwidth: 0 },
        volume: { vwap: 0, volumeSMA20: 0, currentVolume: 0, volumeRatio: 1, isHighVolume: false },
      },
      reasons: ["Insufficient candle data"],
      candleCount: candles.length,
      interval,
    };
  }

  const core = computeTechnicalFromCandles(candles);

  return {
    symbol,
    timestamp: Date.now(),
    ...core,
    candleCount: candles.length,
    interval,
  };
}
