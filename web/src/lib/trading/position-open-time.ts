import type { Address } from "viem";
import { getHyperliquidClients } from "./hyperliquid";
import type { TraderExecutionConfig } from "./types";

/**
 * When did the position we hold now open?
 *
 * Hyperliquid stamps every fill with the position size just before it
 * (`startPosition`). A position therefore opened at the latest fill that
 * started from flat (or from the other side, for a flip). Adding to a
 * position does not reset the time, and closing then reopening in the same
 * market does. Anything that cannot be proved from the fills is left out, so
 * the caller shows a dash instead of a guess.
 */

export interface PositionFill {
  coin: string;
  time: number;
  /** Signed size after this fill: positive long, negative short. */
  end: number;
  /** Signed size before this fill. */
  start: number;
}

export interface HeldPosition {
  symbol: string;
  isShort: boolean;
  /** Absolute or signed size as Hyperliquid reports it. */
  size: string | number;
}

const PAGE_SIZE = 2000; // Hyperliquid's cap per response
const MAX_PAGES = 5; // it serves the most recent 10,000 fills only
const LOOKBACK_MS = 90 * 24 * 60 * 60 * 1000;

function sameSize(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-6);
}

function isFlat(size: number): boolean {
  return Math.abs(size) < 1e-12;
}

export function parsePositionFill(raw: unknown): PositionFill | null {
  const fill = raw as Record<string, unknown>;
  const coin = String(fill.coin ?? "").toUpperCase();
  const time = Number(fill.time);
  const start = Number.parseFloat(String(fill.startPosition));
  const size = Number.parseFloat(String(fill.sz));
  const sign = fill.side === "B" ? 1 : fill.side === "A" ? -1 : 0;
  if (!coin || !(time > 0) || !Number.isFinite(start) || !(size > 0) || sign === 0) return null;
  const end = start + sign * size;
  return { coin, time, start, end: Math.abs(end) <= size * 1e-9 ? 0 : end };
}

/** Map of upper-case symbol → epoch ms. Unprovable positions are absent. */
export function derivePositionOpenTimes(
  fills: PositionFill[],
  positions: HeldPosition[],
): Map<string, number> {
  const result = new Map<string, number>();
  for (const position of positions) {
    const symbol = position.symbol.toUpperCase();
    const side = position.isShort ? -1 : 1;
    const held = side * Math.abs(Number(position.size));
    const own = fills.filter((f) => f.coin === symbol);
    if (own.length === 0 || !Number.isFinite(held) || held === 0) continue;

    // The history must end at the size held now; otherwise fills are missing.
    const lastTime = Math.max(...own.map((f) => f.time));
    if (!own.some((f) => f.time === lastTime && sameSize(f.end, held))) continue;

    const opens = own.filter(
      (f) => f.end * side > 0 && (isFlat(f.start) || f.start * side < 0),
    );
    if (opens.length === 0) continue; // opened before the history we can read
    result.set(symbol, Math.max(...opens.map((f) => f.time)));
  }
  return result;
}

export async function fetchPositionOpenTimes(
  config: TraderExecutionConfig,
  address: Address,
  positions: HeldPosition[],
): Promise<Map<string, number>> {
  if (positions.length === 0) return new Map();
  const { infoClient } = getHyperliquidClients(config);
  const fills: PositionFill[] = [];
  let startTime = Date.now() - LOOKBACK_MS;
  for (let page = 0; page < MAX_PAGES; page++) {
    // Oldest first, so a truncated page is missing the newest fills.
    const response = await infoClient.userFillsByTime({ user: address, startTime });
    const batch: unknown[] = Array.isArray(response) ? response : [];
    for (const raw of batch) {
      const fill = parsePositionFill(raw);
      if (fill) fills.push(fill);
    }
    if (batch.length < PAGE_SIZE) return derivePositionOpenTimes(fills, positions);
    const newest = Math.max(...batch.map((raw) => Number((raw as { time?: unknown }).time) || 0));
    if (newest <= startTime) break;
    startTime = newest; // repeats fills sharing this timestamp; harmless here
  }
  return new Map(); // never reached the newest fill
}

const RECORD_TOLERANCE_MS = 10 * 60 * 1000;

/**
 * The saved decision (rationale, signal) behind a live position. A row that
 * was never marked closed can outlive its trade, so require the same side
 * and, when the open time is known, a row written around or after it.
 */
export function pickDecisionForPosition<
  T extends { market_symbol: string; direction: string; opened_at: Date },
>(
  rows: T[],
  position: { symbol: string; isShort: boolean },
  openedAt: number | null,
): T | undefined {
  const direction = position.isShort ? "short" : "long";
  return rows
    .filter(
      (row) =>
        row.market_symbol.toUpperCase() === position.symbol.toUpperCase() &&
        row.direction === direction &&
        (openedAt === null || row.opened_at.getTime() >= openedAt - RECORD_TOLERANCE_MS),
    )
    .sort((a, b) => b.opened_at.getTime() - a.opened_at.getTime())[0];
}
