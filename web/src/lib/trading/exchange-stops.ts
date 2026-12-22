/**
 * exchange-stops.ts — every open position has exactly one correct reduce-only
 * stop resting on Hyperliquid, so it stays protected while the worker is down.
 *
 * The exchange is the source of truth: each pass reads open orders and
 * positions from it, never from the local store. Rules:
 *   - place the new stop and see it resting before cancelling the old one;
 *   - a stop that cannot be placed after bounded retries closes the position;
 *   - only orders carrying an agent stop tag are ever replaced or cancelled.
 *
 * Callers hold the account lock (account-lock.ts).
 */

import { newAgentCloid, parseAgentCloid, type CloidOwner } from "./agent-cloid";
import type { AlertSink } from "./alerts";
import type { HlPort, Market, PortOrder, PortPosition } from "./hl-port";

const PLACE_ATTEMPTS = 3;
const CLOSE_ATTEMPTS = 3;
const BACKOFF_MS = 500;
/** Prices are rounded to five significant figures, which moves them by up to 1 bp. */
const TRIGGER_TOLERANCE = 0.0005;
const SIZE_TOLERANCE = 1e-9;
/** An unmatched stop this young may belong to a position the exchange has not reported yet. */
const ORPHAN_MIN_AGE_MS = 60_000;

export interface StopDeps {
  port: HlPort;
  alert: AlertSink;
  slippageBps: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface FlattenResult {
  /** True only when a successful read shows no position. */
  flat: boolean;
  size: number;
  avgPx: number | null;
}

export interface StopReconcileReport {
  /** False when any position may be unprotected or unknown: open nothing new. */
  ok: boolean;
  placed: string[];
  cancelled: string[];
  closed: string[];
  problems: string[];
  /** What was done, or in observe mode what would have been done. */
  actions: string[];
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function stopTriggerPx(entryPx: number, isShort: boolean, stopPricePct: number): number {
  return entryPx * (isShort ? 1 + stopPricePct : 1 - stopPricePct);
}

function isAgentStop(order: PortOrder): boolean {
  return order.isTrigger && parseAgentCloid(order.cloid)?.role === "stop";
}

function isCorrectSide(order: PortOrder, position: PortPosition): boolean {
  return order.reduceOnly && order.isStop && order.isBuy === position.isShort;
}

/** A stop that is right-sided and at least as large as the position protects all of it. */
function covers(order: PortOrder, position: PortPosition): boolean {
  return isCorrectSide(order, position) && order.size >= position.size - SIZE_TOLERANCE;
}

function isCorrect(order: PortOrder, position: PortPosition, triggerPx: number): boolean {
  return (
    isCorrectSide(order, position) &&
    Math.abs(order.size - position.size) <= SIZE_TOLERANCE &&
    order.triggerPx !== null &&
    Math.abs(order.triggerPx - triggerPx) / triggerPx <= TRIGGER_TOLERANCE
  );
}

/**
 * Close whatever is open on `symbol` with reduce-only market orders, and check
 * by reading the position back. Used when a stop cannot be placed and by close-all.
 */
export async function flattenSymbol(
  deps: StopDeps,
  symbol: string,
  owner: CloidOwner,
  role: "exit" | "kill",
): Promise<FlattenResult> {
  const sleep = deps.sleep ?? defaultSleep;
  let size = 0;
  let quote = 0;
  const result = (flat: boolean): FlattenResult => ({ flat, size, avgPx: size > 0 ? quote / size : null });

  for (let attempt = 0; attempt <= CLOSE_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await sleep(BACKOFF_MS * attempt);
    try {
      const account = await deps.port.readAccount();
      const position = account.positions.find((p) => p.symbol === symbol);
      if (!position) {
        const dex = symbol.includes(":") ? symbol.split(":")[0] : null;
        if (dex && account.failedDexes.includes(dex)) continue; // unknown, not flat
        return result(true);
      }
      if (attempt === CLOSE_ATTEMPTS) break; // last pass only verifies
      const market = await deps.port.market(symbol, { fresh: true });
      if (!market) continue;
      const fill = await deps.port.marketClose({
        market,
        isBuy: position.isShort,
        size: position.size,
        slippageBps: Math.min(1_000, Math.max(500, 500 * (attempt + 1))),
        cloid: newAgentCloid(owner, role),
      });
      size += fill.size;
      quote += fill.size * fill.avgPx;
    } catch (error) {
      console.error(`[stops] close attempt ${attempt + 1} for ${symbol} failed: ${message(error)}`);
    }
  }
  return result(false);
}

/**
 * Place a stop with bounded retries. A failed call may still have reached the
 * exchange, so before each retry (and at the end) the open orders are checked
 * for this cloid; that is what keeps a timeout from producing two stops.
 */
export async function placeStopWithRetry(
  deps: StopDeps,
  args: { market: Market; isShort: boolean; size: number; triggerPx: number; owner: CloidOwner },
): Promise<{ ok: true; cloid: string } | { ok: false; error: string }> {
  const sleep = deps.sleep ?? defaultSleep;
  const cloid = newAgentCloid(args.owner, "stop");
  let lastError = "unknown error";

  for (let attempt = 0; attempt < PLACE_ATTEMPTS; attempt += 1) {
    try {
      await deps.port.placeStop({
        market: args.market,
        isBuy: args.isShort,
        size: args.size,
        triggerPx: args.triggerPx,
        slippageBps: deps.slippageBps,
        cloid,
      });
      return { ok: true, cloid };
    } catch (error) {
      lastError = message(error);
      await sleep(BACKOFF_MS * 2 ** attempt);
      try {
        const { orders } = await deps.port.readOpenOrders();
        if (orders.some((order) => order.cloid === cloid)) return { ok: true, cloid };
      } catch {
        // Unknown outcome; retrying with the same cloid is the safest option left.
      }
    }
  }
  return { ok: false, error: lastError };
}

export type ProtectResult =
  | { protected: true }
  | { protected: false; flat: boolean; exitPx: number | null; error: string };

/** Stop for a fresh fill. If it cannot be placed, the position is closed. */
export async function protectFill(
  deps: StopDeps,
  args: {
    market: Market;
    isShort: boolean;
    size: number;
    entryPx: number;
    stopPricePct: number;
    owner: CloidOwner;
    /** Stop already resting for part of this fill. */
    previous?: { cloid: string; size: number; triggerPx: number } | null;
  },
): Promise<ProtectResult> {
  const triggerPx = stopTriggerPx(args.entryPx, args.isShort, args.stopPricePct);
  const previous = args.previous ?? null;
  if (
    previous &&
    Math.abs(previous.size - args.size) <= SIZE_TOLERANCE &&
    Math.abs(previous.triggerPx - triggerPx) / triggerPx <= TRIGGER_TOLERANCE
  ) {
    return { protected: true };
  }
  const placed = await replaceStop(deps, { ...args, triggerPx, previous });
  if (placed.ok) return { protected: true };
  return failClosed(deps, args.market.symbol, args.owner, placed.error);
}

/**
 * Swap a position's stop for one of a new size or price. The new one is placed
 * first and the old one goes only once the new one is visibly resting.
 */
export async function replaceStop(
  deps: StopDeps,
  args: {
    market: Market;
    isShort: boolean;
    size: number;
    triggerPx: number;
    owner: CloidOwner;
    previous: { cloid: string } | null;
  },
): Promise<{ ok: true; stop: { cloid: string; size: number; triggerPx: number } } | { ok: false; error: string }> {
  const placed = await placeStopWithRetry(deps, args);
  if (!placed.ok) return placed;
  if (args.previous) {
    try {
      const { orders } = await deps.port.readOpenOrders();
      const old = orders.find((order) => order.cloid === args.previous!.cloid);
      if (old && orders.some((order) => order.cloid === placed.cloid)) await deps.port.cancel(args.market, old.oid);
    } catch (error) {
      // Two reduce-only stops are safe; the next reconciliation drops the extra one.
      console.warn(`[stops] old ${args.market.symbol} stop not cancelled yet: ${message(error)}`);
    }
  }
  return { ok: true, stop: { cloid: placed.cloid, size: args.size, triggerPx: args.triggerPx } };
}

export async function failClosed(
  deps: StopDeps,
  symbol: string,
  owner: CloidOwner,
  error: string,
): Promise<{ protected: false; flat: boolean; exitPx: number | null; error: string }> {
  const closed = await flattenSymbol(deps, symbol, owner, "exit");
  await deps.alert({
    kind: "stop-failed",
    severity: "critical",
    title: closed.flat
      ? `${symbol}: stop could not be placed, position closed`
      : `${symbol}: stop could not be placed and the position could NOT be closed`,
    detail: closed.flat ? error : `${error}. Close it by hand on Hyperliquid now.`,
  });
  return { protected: false, flat: closed.flat, exitPx: closed.avgPx, error };
}

export async function reconcileStops(
  deps: StopDeps,
  opts: {
    mode: "observe" | "on";
    /** Stop distance as a fraction of price for a position; null when it has none. */
    stopPricePctFor: (position: PortPosition) => number | null;
    /** Cancel agent entry orders older than this (a crash can leave one resting). */
    staleEntryMs?: number;
    /** Override the age an unmatched stop must reach; 0 right after a close made under the lock. */
    orphanMinAgeMs?: number;
  },
): Promise<StopReconcileReport> {
  const now = deps.now ?? Date.now;
  const observe = opts.mode === "observe";
  const report: StopReconcileReport = {
    ok: true,
    placed: [],
    cancelled: [],
    closed: [],
    problems: [],
    actions: [],
  };
  const act = (text: string) => {
    report.actions.push(text);
    console.log(`[stops]${observe ? " (observe)" : ""} ${text}`);
  };
  const fail = (text: string) => {
    report.ok = false;
    report.problems.push(text);
  };

  let orders: PortOrder[];
  let positions: PortPosition[];
  const failed = new Set<string>();
  // An age limit of 0 means "any age", also when the exchange clock is ahead of ours.
  const youngerThan = (order: PortOrder, limitMs: number) => limitMs > 0 && now() - order.timestamp < limitMs;
  try {
    // Orders first: a position that opens in between is then seen without its
    // stop, which is safe; the reverse could hide a position.
    const orderRead = await deps.port.readOpenOrders();
    const account = await deps.port.readAccount();
    orders = orderRead.orders;
    positions = account.positions;
    for (const dex of [...orderRead.failedDexes, ...account.failedDexes]) failed.add(dex);
  } catch (error) {
    fail(`could not read the account: ${message(error)}`);
    await deps.alert({
      kind: "reconcile-failed",
      severity: "critical",
      title: "Stops could not be checked: Hyperliquid read failed",
      detail: message(error),
      dedupeKey: "reconcile-read",
    });
    return report;
  }
  for (const dex of failed) fail(`${dex} dex could not be read; its positions are unverified`);
  if (failed.size > 0) {
    await deps.alert({
      kind: "reconcile-failed",
      severity: "warning",
      title: `Stops could not be checked on: ${[...failed].join(", ")}`,
      dedupeKey: "reconcile-dex",
    });
  }

  const cancel = async (order: PortOrder, why: string): Promise<void> => {
    act(`cancel ${order.symbol} order ${order.oid} (${why})`);
    if (observe) return;
    try {
      const market = await deps.port.market(order.symbol);
      if (!market) throw new Error("market unavailable");
      await deps.port.cancel(market, order.oid);
      report.cancelled.push(order.symbol);
    } catch (error) {
      // It may have filled or gone already. A leftover is retried next pass and
      // is reduce-only, so it cannot open a position.
      report.problems.push(`${order.symbol} order ${order.oid} not cancelled: ${message(error)}`);
    }
  };

  // An entry order left resting by a crashed worker could fill unprotected.
  for (const order of orders) {
    if (parseAgentCloid(order.cloid)?.role !== "entry" || order.reduceOnly) continue;
    if (!youngerThan(order, opts.staleEntryMs ?? 180_000)) await cancel(order, "stale agent entry");
  }

  for (const position of positions) {
    const { symbol } = position;
    if (position.dex && failed.has(position.dex)) continue; // open orders unknown
    const stops = orders.filter((order) => order.symbol === symbol && isAgentStop(order));
    try {
      await reconcilePosition(position, stops);
    } catch (error) {
      fail(`${symbol}: ${message(error)}`);
      await deps.alert({
        kind: "stop-failed",
        severity: "critical",
        title: `${symbol}: stop check failed`,
        detail: message(error),
      });
    }
  }

  const openSymbols = new Set(positions.map((p) => p.symbol));
  for (const order of orders) {
    if (!isAgentStop(order) || openSymbols.has(order.symbol)) continue;
    if (order.dex && failed.has(order.dex)) continue;
    if (youngerThan(order, opts.orphanMinAgeMs ?? ORPHAN_MIN_AGE_MS)) continue;
    await cancel(order, "no position");
  }
  return report;

  async function reconcilePosition(position: PortPosition, stops: PortOrder[]): Promise<void> {
    const { symbol, isShort } = position;

    // The scalper and scout choose their own stop price at entry; keep it and
    // only correct the size. Engine stops follow the configured distance.
    // Newest first: an older one may be left over from the previous trade.
    const own = [...stops]
      .sort((a, b) => b.timestamp - a.timestamp)
      .find((order) => {
        const owner = parseAgentCloid(order.cloid)?.owner;
        return (owner === "scalper" || owner === "scout") && order.triggerPx !== null && isCorrectSide(order, position);
      });
    const owner = own ? parseAgentCloid(own.cloid)!.owner : "engine";
    const pct = opts.stopPricePctFor(position);
    const target = own?.triggerPx ?? (pct && pct > 0 && pct < 1 ? stopTriggerPx(position.entryPx, isShort, pct) : null);
    if (!target) {
      fail(`${symbol}: no stop distance configured`);
      return;
    }

    if (position.liquidationPx !== null) {
      const beyond = isShort ? target >= position.liquidationPx : target <= position.liquidationPx;
      if (beyond) {
        await deps.alert({
          kind: "liquidation-distance",
          severity: "critical",
          title: `${symbol}: the stop is beyond the liquidation price`,
          detail: `Stop ${target.toPrecision(6)}, liquidation ${position.liquidationPx.toPrecision(6)}. Reduce the position or add margin.`,
        });
      }
    }

    const correct = stops.filter((order) => isCorrect(order, position, target)).sort((a, b) => a.oid - b.oid);
    if (correct.length > 0) {
      for (const order of stops) {
        if (order.oid !== correct[0].oid) await cancel(order, "duplicate or outdated stop");
      }
      return;
    }

    const throughStop = isShort ? position.markPx >= target : position.markPx <= target;
    if (throughStop) {
      act(`close ${symbol}: price is already through the stop`);
      if (observe) return;
      const closed = await flattenSymbol(deps, symbol, owner, "exit");
      if (closed.flat) {
        report.closed.push(symbol);
        for (const order of stops) await cancel(order, "position closed");
        return;
      }
      fail(`${symbol}: past its stop and not closed`);
      await deps.alert({
        kind: "stop-failed",
        severity: "critical",
        title: `${symbol}: past its stop and could NOT be closed`,
        detail: "Close it by hand on Hyperliquid now.",
      });
      return;
    }

    act(`${stops.length > 0 ? "replace" : "place"} ${symbol} stop: size ${position.sizeStr}, trigger ${target.toPrecision(6)}`);
    if (observe) return;

    const market = await deps.port.market(symbol);
    const placed = market
      ? await placeStopWithRetry(deps, { market, isShort, size: position.size, triggerPx: target, owner })
      : ({ ok: false, error: "market data unavailable" } as const);

    if (!placed.ok) {
      if (stops.some((order) => covers(order, position))) {
        fail(`${symbol}: stop not updated (${placed.error}); the previous stop still covers the position`);
        await deps.alert({
          kind: "stop-failed",
          severity: "warning",
          title: `${symbol}: stop could not be updated, the previous stop is still in place`,
          detail: placed.error,
        });
        return;
      }
      const closed = await failClosed(deps, symbol, owner, placed.error);
      if (closed.flat) {
        report.closed.push(symbol);
        for (const order of stops) await cancel(order, "position closed");
      } else {
        fail(`${symbol}: unprotected and not closed`);
      }
      return;
    }

    report.placed.push(symbol);
    if (stops.length === 0) return;
    // Only drop the old stop once the new one is visibly resting.
    const { orders: after } = await deps.port.readOpenOrders();
    if (after.some((order) => order.cloid === placed.cloid)) {
      for (const order of stops) await cancel(order, "replaced");
    } else {
      report.problems.push(`${symbol}: new stop not visible yet; keeping the old one until the next pass`);
    }
  }
}

/**
 * Cancel the agent stops left on a symbol that was just flattened. Best effort:
 * they are reduce-only, and the next reconciliation removes any that remain.
 */
export async function clearStops(deps: StopDeps, symbol: string): Promise<void> {
  try {
    const market = await deps.port.market(symbol);
    if (!market) return;
    const { orders } = await deps.port.readOpenOrders();
    for (const order of orders) {
      if (order.symbol === symbol && isAgentStop(order)) await deps.port.cancel(market, order.oid);
    }
  } catch (error) {
    console.warn(`[stops] leftover ${symbol} stop not cancelled yet: ${message(error)}`);
  }
}
