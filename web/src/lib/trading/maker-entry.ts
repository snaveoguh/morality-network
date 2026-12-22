/**
 * maker-entry.ts — rest a post-only entry at the touch instead of crossing the
 * spread, so it pays the maker fee.
 *
 * What can go wrong is not knowing what filled. Rules:
 *   - every partial fill gets its stop while the rest is still waiting;
 *   - after a cancel the order must be seen to have ended, and its fills must
 *     agree with the position, before anyone sends a second order;
 *   - if that cannot be established, `certain` is false and the caller must
 *     not send a fallback order.
 *
 * Callers hold the account lock.
 */

import { entryAbortCount } from "./account-lock";
import { newAgentCloid, type Cloid, type CloidOwner } from "./agent-cloid";
import { replaceStop, stopTriggerPx, type StopDeps } from "./exchange-stops";
import { toPriceString, toSizeString, type Market } from "./hl-port";

const POLL_MS = 2_000;
const PLACE_ATTEMPTS = 5;
const SETTLE_ATTEMPTS = 6;
const SETTLE_DELAY_MS = 1_000;
/** Hyperliquid's minimum order value; a smaller partial waits for more before it gets its stop. */
export const MIN_ORDER_USD = 10;

/** No position was taken, by choice. Not a failure. */
export class EntrySkipped extends Error {
  readonly name = "EntrySkipped";
}

export interface RestingStop {
  cloid: string;
  size: number;
  triggerPx: number;
}

export interface MakerResult {
  filled: number;
  avgPx: number;
  /** Size asked for and not filled. */
  remainder: number;
  oid: number | null;
  cloid: Cloid | null;
  /** False when the order may still be live or its fills could not be confirmed. */
  certain: boolean;
  /** A close-all ended the wait. */
  aborted: boolean;
  stop: RestingStop | null;
  /** Set when a partial fill could not get a stop; the caller must close the position. */
  stopError: string | null;
  waitedMs: number;
  detail: string;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Size held in the direction of this entry; throws when it cannot be known. */
export async function heldSize(deps: StopDeps, market: Market, isBuy: boolean): Promise<{ size: number; entryPx: number }> {
  const account = await deps.port.readAccount();
  const dex = market.symbol.includes(":") ? market.symbol.split(":")[0] : null;
  if (dex && account.failedDexes.includes(dex)) throw new Error(`${dex} positions could not be read`);
  const position = account.positions.find((p) => p.symbol === market.symbol);
  if (!position) return { size: 0, entryPx: 0 };
  return { size: position.isShort === isBuy ? -position.size : position.size, entryPx: position.entryPx };
}

export async function makerEntry(
  deps: StopDeps,
  args: {
    market: Market;
    isBuy: boolean;
    notionalUsd: number;
    owner: CloidOwner;
    timeoutMs: number;
    /** Hard stop distance, or null when exchange-side stops are off. */
    stopPricePct: number | null;
  },
): Promise<MakerResult> {
  const { port } = deps;
  const { market, isBuy, owner } = args;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const startedAt = now();
  const aborts = entryAbortCount();
  const lot = 10 ** -market.szDecimals;

  const before = (await heldSize(deps, market, isBuy)).size;
  const result: MakerResult = {
    filled: 0,
    avgPx: 0,
    remainder: 0,
    oid: null,
    cloid: null,
    certain: true,
    aborted: false,
    stop: null,
    stopError: null,
    waitedMs: 0,
    detail: "",
  };

  // ── Place ──
  let size = 0;
  let px = 0;
  for (let attempt = 0; attempt < PLACE_ATTEMPTS && result.oid === null; attempt += 1) {
    if (attempt > 0) await sleep(250);
    if (entryAbortCount() !== aborts) {
      result.aborted = true;
      return result;
    }
    const book = await port.bestBidAsk(market);
    px = Number(toPriceString(isBuy ? book.bid : book.ask, market));
    size = Number(toSizeString(args.notionalUsd / px, market));
    result.remainder = size;
    if (!(size > 0)) throw new Error("order size rounds down to zero");

    const cloid = newAgentCloid(owner, "entry");
    try {
      const placed = await port.placePostOnly({ market, isBuy, size, px, cloid });
      if (placed.status === "resting") {
        result.oid = placed.oid;
        result.cloid = cloid;
      } else if (placed.status === "rejected") {
        result.detail = placed.error;
        return result; // definitely not on the book
      } else {
        result.detail = "price moved through the order each time it was placed";
      }
    } catch (error) {
      // The answer was lost; the order may be resting.
      result.detail = `placement outcome unknown: ${message(error)}`;
      result.certain = false;
      for (let look = 0; look < SETTLE_ATTEMPTS; look += 1) {
        await sleep(SETTLE_DELAY_MS);
        const seen = await port.orderStatus(cloid).catch(() => null);
        if (seen && seen.state !== "unknown") {
          result.oid = seen.oid;
          result.cloid = cloid;
          result.certain = true;
          break;
        }
      }
      if (result.oid === null) {
        // Not listed. If the account moved anyway, own up to that.
        const held = await heldSize(deps, market, isBuy).catch(() => null);
        if (held && held.size - before > lot / 2) await adopt(held.size - before, px);
        return result;
      }
    }
  }
  if (result.oid === null) return result;
  const oid = result.oid;

  // ── Wait ──
  const deadline = startedAt + args.timeoutMs;
  let ended = false;
  for (let poll = 0; poll < Math.ceil(args.timeoutMs / POLL_MS) && now() < deadline; poll += 1) {
    if (entryAbortCount() !== aborts) {
      result.aborted = true;
      break;
    }
    await sleep(Math.min(POLL_MS, Math.max(0, deadline - now())));
    const status = await port.orderStatus(oid).catch(() => null);
    if (!status || status.state === "unknown") continue;
    if (status.state !== "open") {
      ended = true;
      break;
    }
    const filled = size - status.remaining;
    // A post-only order can only fill at its own price.
    if (filled * px >= MIN_ORDER_USD && !(await protect(filled, px))) break;
  }

  // ── Cancel ──
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS && !ended; attempt += 1) {
    if (attempt > 0) await sleep(SETTLE_DELAY_MS);
    // "Already filled or cancelled" lands here too, so the status decides.
    await port.cancel(market, oid).catch(() => undefined);
    const status = await port.orderStatus(oid).catch(() => null);
    ended = status !== null && status.state !== "open" && status.state !== "unknown";
  }

  // ── Settle: fills and position must tell the same story ──
  let fromFills = 0;
  let quote = 0;
  let agreed = false;
  let fromPosition = 0;
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS && !agreed; attempt += 1) {
    if (attempt > 0) await sleep(SETTLE_DELAY_MS);
    try {
      const fills = (await port.fillsSince(startedAt - 60_000)).filter((fill) => fill.oid === oid);
      fromFills = fills.reduce((sum, fill) => sum + fill.size, 0);
      quote = fills.reduce((sum, fill) => sum + fill.size * fill.px, 0);
      fromPosition = (await heldSize(deps, market, isBuy)).size - before;
      agreed = Math.abs(fromFills - fromPosition) < lot / 2;
    } catch {
      // Try again; if it never works the outcome stays uncertain.
    }
  }
  const filled = Math.max(fromFills, fromPosition, 0);
  if (filled > lot / 2) await adopt(filled, fromFills > 0 ? quote / fromFills : px);
  result.certain = ended && agreed;
  if (!ended) result.detail = `order ${oid} could not be confirmed cancelled`;
  else if (!agreed) result.detail = `fills (${fromFills}) and position (${fromPosition}) disagree`;
  else if (!result.detail) result.detail = result.aborted ? "stopped by close-all" : `${args.timeoutMs / 1_000}s timeout or filled`;
  result.waitedMs = now() - startedAt;
  return result;

  async function adopt(filledSize: number, avgPx: number): Promise<void> {
    result.filled = Number(filledSize.toFixed(market.szDecimals));
    result.avgPx = avgPx;
    result.remainder = Math.max(0, size - result.filled);
  }

  async function protect(filledSize: number, entryPx: number): Promise<boolean> {
    if (args.stopPricePct === null) return true;
    if (result.stop && Math.abs(result.stop.size - filledSize) < lot / 2) return true;
    const triggerPx = stopTriggerPx(entryPx, !isBuy, args.stopPricePct);
    const placed = await replaceStop(deps, {
      market,
      isShort: !isBuy,
      size: filledSize,
      triggerPx,
      owner,
      previous: result.stop,
    });
    if (placed.ok) {
      result.stop = placed.stop;
      return true;
    }
    result.stopError = placed.error;
    return false;
  }
}
