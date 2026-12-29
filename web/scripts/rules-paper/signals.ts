/**
 * The bot's own technical signal, replayed. This calls the live
 * `fetchTechnicalSignal` unchanged and answers its candle request from stored
 * bars, so there is no second copy of the formula to drift. Replacing the
 * global fetch also means nothing in the run can reach a network.
 */

import { fetchTechnicalSignal } from "../../src/lib/trading/technical";
import type { TraderExecutionConfig } from "../../src/lib/trading/types";
import type { Bars } from "./data";
import type { Side } from "./engine";

export interface Signal {
  /** open time of the first bar after the signal's last closed bar */
  t: number;
  side: Side;
  confidence: number;
  strength: number;
}

const CANDLES = 100; // engine.ts asks for 100 × 15m

let serve: Array<Record<string, number>> = [];

export function cutNetwork(): void {
  globalThis.fetch = (async () => new Response(JSON.stringify(serve))) as typeof fetch;
}

export async function technicalSignals(market: string, b: Bars): Promise<Signal[]> {
  cutNetwork();
  const config = { hyperliquid: { apiUrl: "http://offline.invalid" } } as unknown as TraderExecutionConfig;
  const rows = Array.from({ length: b.n }, (_, i) => ({ t: b.t[i], o: b.o[i], h: b.h[i], l: b.l[i], c: b.c[i], v: b.v[i] }));
  const out: Signal[] = [];
  for (let i = CANDLES - 1; i < b.n; i++) {
    serve = rows.slice(i - CANDLES + 1, i + 1); // closed bars only
    const s = await fetchTechnicalSignal(config, market, { interval: "15m", count: CANDLES });
    if (s.direction !== "neutral") {
      out.push({ t: b.t[i] + b.dur, side: s.direction, confidence: s.confidence, strength: s.strength });
    }
  }
  return out;
}
