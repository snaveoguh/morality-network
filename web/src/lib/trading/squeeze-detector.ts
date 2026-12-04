/**
 * squeeze-detector.ts — flags markets where a short squeeze (sharp move up)
 * or a long flush (sharp move down) is building, so the trader stops opening
 * trades on the crowded side and tightens stops on positions caught there.
 *
 * A squeeze needs two things at once:
 *   1. Crowding: one side is paying to hold. Hyperliquid funding is HOURLY,
 *      and its baseline is +0.00125%/h (≈11%/yr) when perps trade at index,
 *      so "crowded long" is funding well above that and "crowded short" is
 *      funding below it.
 *   2. Fuel: a stack of that side's liquidations close to the price, from the
 *      estimated liquidation map (`../liquidation-map`). If price reaches
 *      them, forced closes push it further the same way.
 * Rising open interest (more positions piling in) and price already moving
 * towards the stack add to the score but are not required.
 *
 * Every input is public Hyperliquid data; there are no LLM calls. The
 * liquidation map is itself an estimate, so this is a risk filter, not a
 * signal to trade on.
 *
 * Modes (TRADER_SQUEEZE_MODE):
 *   off    — not evaluated
 *   shadow — evaluated and logged, no effect on trading
 *   guard  — (default) block entries on the crowded side and tighten stops
 *            on open positions on the crowded side
 */

import { buildLiquidationMap, type Candle } from "../liquidation-map";

/* ═══════════════════════════  Config  ═══════════════════════════ */

export type SqueezeMode = "off" | "shadow" | "guard";

export interface SqueezeConfig {
  mode: SqueezeMode;
  /** Score (0–1) at or above which a side is flagged. */
  threshold: number;
  /** How far from the price (fraction) a liquidation stack counts as "near". */
  nearPct: number;
  /** Price-space distance (fraction) for the tightened stop. */
  tightStopPct: number;
}

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const v = Number(raw);
  return Number.isFinite(v) ? v : fallback;
}

export function getSqueezeConfig(): SqueezeConfig {
  const rawMode = (process.env.TRADER_SQUEEZE_MODE ?? "guard").trim().toLowerCase();
  const mode: SqueezeMode = rawMode === "off" || rawMode === "shadow" ? rawMode : "guard";
  return {
    mode,
    threshold: num("TRADER_SQUEEZE_THRESHOLD", 0.5),
    nearPct: num("TRADER_SQUEEZE_NEAR_PCT", 0.03),
    tightStopPct: num("TRADER_SQUEEZE_TIGHT_STOP_PCT", 0.01),
  };
}

/* ═══════════════════════════  Pure scoring  ═══════════════════════════ */

/** Hyperliquid's hourly funding when the perp trades at index (≈11%/yr). */
export const HL_BASELINE_FUNDING_HOURLY = 0.0000125;

export interface SqueezeInput {
  symbol: string;
  price: number;
  /** Hourly funding rate as a fraction. */
  fundingHourly: number;
  /** Open interest × price, one side. */
  oiUsd: number;
  /** Estimated short liquidations between price and price × (1 + nearPct). */
  nearShortLiqUsd: number;
  /** Estimated long liquidations between price × (1 − nearPct) and price. */
  nearLongLiqUsd: number;
  /** Fractional OI change over the last 1–4h, or null if unknown. */
  oiChange: number | null;
  /** Fractional price change over the last ~4h, or null if unknown. */
  priceChange: number | null;
}

export interface SqueezeAssessment {
  symbol: string;
  /** Risk of a squeeze UP (crowded shorts, short liquidations overhead). */
  upScore: number;
  /** Risk of a flush DOWN (crowded longs, long liquidations underneath). */
  downScore: number;
  /** Which side, if any, is flagged at the threshold. */
  flagged: "up" | "down" | null;
  reasons: string[];
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);

/** Minimum crowding and fuel for a side to be flagged at all. */
const MIN_CROWD = 0.2;
const MIN_FUEL = 0.3;

export function assessSqueeze(input: SqueezeInput, threshold = 0.5): SqueezeAssessment {
  const f = input.fundingHourly;
  // 0 at baseline funding; 1 at baseline ± 0.01%/h (≈ ±88%/yr away).
  const crowdLong = clamp01((f - HL_BASELINE_FUNDING_HOURLY) / 0.0001);
  const crowdShort = clamp01((HL_BASELINE_FUNDING_HOURLY - f) / 0.0001);

  // Fuel: share of OI liquidatable within nearPct. 15% of OI = full score.
  const oi = input.oiUsd > 0 ? input.oiUsd : 0;
  const fuelUp = oi > 0 ? clamp01(input.nearShortLiqUsd / oi / 0.15) : 0;
  const fuelDown = oi > 0 ? clamp01(input.nearLongLiqUsd / oi / 0.15) : 0;

  // OI building: +5% over the window = full score. Unknown counts as 0.
  const build = input.oiChange === null ? 0 : clamp01(input.oiChange / 0.05);

  // Price already moving towards the stack: 2% over ~4h = full score.
  const pc = input.priceChange ?? 0;
  const momUp = clamp01(pc / 0.02);
  const momDown = clamp01(-pc / 0.02);

  const score = (crowd: number, fuel: number, mom: number) =>
    crowd < MIN_CROWD || fuel < MIN_FUEL ? 0 : 0.35 * crowd + 0.35 * fuel + 0.15 * build + 0.15 * mom;

  const upScore = Number(score(crowdShort, fuelUp, momUp).toFixed(3));
  const downScore = Number(score(crowdLong, fuelDown, momDown).toFixed(3));

  let flagged: "up" | "down" | null = null;
  if (upScore >= threshold || downScore >= threshold) {
    flagged = upScore >= downScore ? "up" : "down";
  }

  const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
  const reasons = [
    `funding ${pct(f, 4)}/h (${pct(f * 24 * 365)}/yr)`,
    `short liqs within +near ${oi > 0 ? pct(input.nearShortLiqUsd / oi) : "n/a"} of OI, long liqs within −near ${oi > 0 ? pct(input.nearLongLiqUsd / oi) : "n/a"}`,
    `OI change ${input.oiChange === null ? "n/a" : pct(input.oiChange, 2)}`,
    `price change ${input.priceChange === null ? "n/a" : pct(input.priceChange, 2)}`,
  ];

  return { symbol: input.symbol, upScore, downScore, flagged, reasons };
}

/** True when a position or entry in `direction` sits on the crowded side. */
export function isOnCrowdedSide(a: SqueezeAssessment, direction: "long" | "short"): boolean {
  return (a.flagged === "up" && direction === "short") || (a.flagged === "down" && direction === "long");
}

/**
 * The tightened stop for a position on the crowded side, as a leveraged
 * stopLossPct (the engine divides it by leverage), or null if it would not
 * be tighter than the current one. Never loosens a stop.
 */
export function tightenedStopLossPct(args: {
  direction: "long" | "short";
  entryPriceUsd: number;
  currentPriceUsd: number;
  leverage: number;
  currentStopLossPct: number;
  tightStopPct: number;
}): number | null {
  const { direction, entryPriceUsd, currentPriceUsd, leverage, currentStopLossPct, tightStopPct } = args;
  if (!(entryPriceUsd > 0) || !(currentPriceUsd > 0)) return null;
  const lev = leverage > 0 ? leverage : 1;
  const stopPrice =
    direction === "short" ? currentPriceUsd * (1 + tightStopPct) : currentPriceUsd * (1 - tightStopPct);
  // Adverse price distance from entry, the engine's stopPriceMove.
  const move =
    direction === "short" ? stopPrice / entryPriceUsd - 1 : 1 - stopPrice / entryPriceUsd;
  const next = move * lev;
  return next < currentStopLossPct - 1e-9 ? Number(next.toFixed(6)) : null;
}

/* ═══════════════════════════  Live data  ═══════════════════════════ */

const HL_INFO = "https://api.hyperliquid.xyz/info";
const CTX_TTL_MS = 60_000;
const CANDLE_TTL_MS = 10 * 60_000;
const LOOKBACK_MS = 7 * 24 * 3_600_000;
const OI_HISTORY_MS = 6 * 3_600_000;

interface AssetCtx {
  price: number;
  openInterest: number;
  funding: number;
  maxLeverage: number;
}

async function hlInfo<T>(body: unknown): Promise<T> {
  const res = await fetch(HL_INFO, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`Hyperliquid info ${res.status}`);
  return (await res.json()) as T;
}

/** "xyz:TSLA" → "xyz"; "BTC" → undefined (main dex). */
export function dexOf(symbol: string): string | undefined {
  const i = symbol.indexOf(":");
  return i > 0 ? symbol.slice(0, i) : undefined;
}

const ctxCache = new Map<string, { at: number; promise: Promise<Map<string, AssetCtx>> }>();
const oiHistory = new Map<string, Array<{ t: number; oi: number }>>();

function recordOi(symbol: string, oi: number, t: number): void {
  const list = oiHistory.get(symbol) ?? [];
  if (list.length === 0 || t - list[list.length - 1].t >= 50_000) list.push({ t, oi });
  while (list.length && t - list[0].t > OI_HISTORY_MS) list.shift();
  oiHistory.set(symbol, list);
}

/** OI change vs the oldest reading 1–4h ago, or null without enough history. */
function oiChangeFor(symbol: string, oiNow: number, now: number): number | null {
  const list = oiHistory.get(symbol);
  if (!list || !(oiNow > 0)) return null;
  const base = list.find((r) => now - r.t <= 4 * 3_600_000 && now - r.t >= 3_600_000);
  return base && base.oi > 0 ? oiNow / base.oi - 1 : null;
}

/**
 * Asset contexts for one dex, cached for a minute. Every fetch also records
 * open interest for every market on that dex, so OI history builds up for
 * all watch markets, not just the ones that get scored.
 */
export function fetchDexContexts(dex: string | undefined): Promise<Map<string, AssetCtx>> {
  const key = dex ?? "";
  const now = Date.now();
  const hit = ctxCache.get(key);
  if (hit && now - hit.at < CTX_TTL_MS) return hit.promise;
  const promise = (async () => {
    const [meta, ctxs] = await hlInfo<
      [
        { universe: Array<{ name: string; maxLeverage: number; isDelisted?: boolean }> },
        Array<{ markPx: string | null; openInterest: string; funding: string }>,
      ]
    >(dex ? { type: "metaAndAssetCtxs", dex } : { type: "metaAndAssetCtxs" });
    const out = new Map<string, AssetCtx>();
    const t = Date.now();
    meta.universe.forEach((u, i) => {
      const c = ctxs[i];
      if (!c || u.isDelisted) return;
      const price = Number(c.markPx);
      const openInterest = Number(c.openInterest);
      if (!(price > 0) || !(openInterest > 0)) return;
      out.set(u.name.toUpperCase(), { price, openInterest, funding: Number(c.funding), maxLeverage: u.maxLeverage });
      recordOi(u.name.toUpperCase(), openInterest, t);
    });
    return out;
  })();
  ctxCache.set(key, { at: now, promise });
  promise.catch(() => {
    if (ctxCache.get(key)?.promise === promise) ctxCache.delete(key);
  });
  return promise;
}

/** Fetch contexts for every dex the watch list uses (records OI history). */
export async function primeSqueezeContexts(symbols: string[]): Promise<void> {
  const dexes = new Set(symbols.map(dexOf));
  await Promise.all([...dexes].map((d) => fetchDexContexts(d).catch(() => null)));
}

const candleCache = new Map<string, { at: number; candles: Candle[] }>();

async function fetchCandles(symbol: string): Promise<Candle[]> {
  const now = Date.now();
  const hit = candleCache.get(symbol);
  if (hit && now - hit.at < CANDLE_TTL_MS) return hit.candles;
  const raw = await hlInfo<Array<Record<string, string | number>>>({
    type: "candleSnapshot",
    req: { coin: symbol, interval: "1h", startTime: now - LOOKBACK_MS, endTime: now },
  });
  const candles = raw.map((k) => ({
    t: Number(k.t),
    o: Number(k.o),
    h: Number(k.h),
    l: Number(k.l),
    c: Number(k.c),
    v: Number(k.v),
  }));
  candleCache.set(symbol, { at: now, candles });
  return candles;
}

const assessCache = new Map<string, { at: number; result: SqueezeAssessment | null }>();

/**
 * Live squeeze assessment for one Hyperliquid symbol ("BTC", "xyz:TSLA").
 * Returns null when data is missing. Never throws.
 */
export async function getSqueezeAssessment(
  symbol: string,
  config: SqueezeConfig = getSqueezeConfig(),
): Promise<SqueezeAssessment | null> {
  const now = Date.now();
  const hit = assessCache.get(symbol);
  if (hit && now - hit.at < CTX_TTL_MS) return hit.result;
  let result: SqueezeAssessment | null = null;
  try {
    const ctxs = await fetchDexContexts(dexOf(symbol));
    const ctx = ctxs.get(symbol.toUpperCase());
    if (ctx) {
      const candles = await fetchCandles(symbol);
      if (candles.length >= 24) {
        const map = buildLiquidationMap(
          { coin: symbol, price: ctx.price, openInterest: ctx.openInterest, maxLeverage: ctx.maxLeverage, candles },
          { rangePct: Math.max(0.12, config.nearPct * 2) },
        );
        const upEdge = ctx.price * (1 + config.nearPct);
        const downEdge = ctx.price * (1 - config.nearPct);
        let nearShortLiqUsd = 0;
        let nearLongLiqUsd = 0;
        for (const b of map.buckets) {
          if (b.lo >= ctx.price && b.lo < upEdge) nearShortLiqUsd += b.shortUsd;
          if (b.hi <= ctx.price && b.hi > downEdge) nearLongLiqUsd += b.longUsd;
          // The bucket holding the price can carry either side.
          if (b.lo < ctx.price && b.hi > ctx.price) {
            nearShortLiqUsd += b.shortUsd;
            nearLongLiqUsd += b.longUsd;
          }
        }
        const ref = candles[Math.max(0, candles.length - 5)].c;
        result = assessSqueeze(
          {
            symbol,
            price: ctx.price,
            fundingHourly: ctx.funding,
            oiUsd: map.oiUsd,
            nearShortLiqUsd,
            nearLongLiqUsd,
            oiChange: oiChangeFor(symbol.toUpperCase(), ctx.openInterest, now),
            priceChange: ref > 0 ? ctx.price / ref - 1 : null,
          },
          config.threshold,
        );
      }
    }
  } catch (err) {
    console.warn(`[squeeze] assessment failed for ${symbol}:`, err instanceof Error ? err.message : err);
  }
  assessCache.set(symbol, { at: now, result });
  return result;
}

export function describeSqueeze(a: SqueezeAssessment): string {
  const what = a.flagged === "up" ? "SHORT SQUEEZE risk (up)" : a.flagged === "down" ? "LONG FLUSH risk (down)" : "no squeeze";
  return `${a.symbol}: ${what} up=${a.upScore.toFixed(2)} down=${a.downScore.toFixed(2)} | ${a.reasons.join("; ")}`;
}
