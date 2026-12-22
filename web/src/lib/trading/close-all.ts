/**
 * close-all.ts — cancel resting entries and close every position.
 *
 * Requested through /api/trading/kill-switch and executed by the worker, which
 * holds the trading key. Independent of TRADER_DRY_RUN: dry run stops new
 * trades and leaves positions open, this closes them.
 */

import { abortEntries, withAccountLock } from "./account-lock";
import { parseAgentCloid } from "./agent-cloid";
import { sendTraderAlert, type AlertSink } from "./alerts";
import { flattenSymbol, type StopDeps } from "./exchange-stops";
import { guardsOf } from "./guards";
import { createHlPort, type HlPort } from "./hl-port";
import { riskAccountKey } from "./risk-guard";
import { postgresRiskStore, type RiskStore } from "./risk-store";
import type { TraderExecutionConfig } from "./types";

/** A request older than this was made for a situation that has passed. Trading stays halted. */
const REQUEST_TTL_MS = 30 * 60_000;
/** A claim this old belonged to a worker that died part-way. */
const RECLAIM_MS = 2 * 60_000;

export interface CloseAllResult {
  flat: boolean;
  closed: string[];
  remaining: string[];
  errors: string[];
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function closeAllPositions(deps: StopDeps): Promise<CloseAllResult> {
  // A maker entry may be holding the lock while it waits for a fill.
  abortEntries();
  return withAccountLock(async () => {
    const result: CloseAllResult = { flat: false, closed: [], remaining: [], errors: [] };
    const { port } = deps;

    const cancelWhere = async (which: "entries" | "agent-stops") => {
      const { orders, failedDexes } = await port.readOpenOrders();
      if (failedDexes.length > 0) result.errors.push(`orders unreadable on ${failedDexes.join(", ")}`);
      for (const order of orders) {
        const selected = which === "entries" ? !order.reduceOnly : parseAgentCloid(order.cloid)?.role === "stop";
        if (!selected) continue;
        try {
          const market = await port.market(order.symbol);
          if (!market) throw new Error("market unavailable");
          await port.cancel(market, order.oid);
        } catch (error) {
          result.errors.push(`${order.symbol} order ${order.oid}: ${message(error)}`);
        }
      }
    };

    try {
      // Every resting order that could open a position, ours or not.
      await cancelWhere("entries");
    } catch (error) {
      result.errors.push(`orders not cancelled: ${message(error)}`); // closing matters more
    }

    try {
      const account = await port.readAccount();
      for (const { symbol } of account.positions) {
        const closed = await flattenSymbol(deps, symbol, "operator", "kill");
        if (closed.flat) result.closed.push(symbol);
      }
      const after = await port.readAccount();
      result.remaining = [...after.positions.map((p) => p.symbol), ...after.failedDexes.map((dex) => `${dex}:?`)];
      result.flat = result.remaining.length === 0;
    } catch (error) {
      result.errors.push(message(error));
      return result;
    }

    if (result.flat) {
      // An entry could have filled between the first cancel and the closes, so
      // look again before calling it done, then drop the stops nobody needs.
      try {
        const { orders } = await port.readOpenOrders();
        if (orders.some((order) => !order.reduceOnly)) {
          await cancelWhere("entries");
          result.flat = (await port.readAccount()).positions.length === 0;
        }
        if (result.flat) await cancelWhere("agent-stops");
      } catch (error) {
        result.flat = false;
        result.errors.push(`final check failed: ${message(error)}`);
      }
    }
    return result;
  });
}

let missingKeyWarned = false;

/**
 * Worker poll: run a pending close-all. Failures go back to `requested`, so
 * the next poll tries again until the account is flat or the request expires.
 */
export async function pollCloseAll(
  config: TraderExecutionConfig,
  deps: { port?: HlPort; store?: RiskStore; alert?: AlertSink; sleep?: StopDeps["sleep"]; now?: () => number } = {},
): Promise<CloseAllResult | null> {
  const guards = guardsOf(config);
  if (!guards.killSwitch || config.executionVenue !== "hyperliquid-perp") return null;
  if (!process.env.AGENT_PRIVATE_KEY && !process.env.PRIVATE_KEY) {
    // Dry run without a key uses a random one: it could never close anything.
    if (!missingKeyWarned) console.warn("[close-all] no trading key on this service; close-all requests are ignored here");
    missingKeyWarned = true;
    return null;
  }

  const store = deps.store ?? postgresRiskStore;
  const alert = deps.alert ?? sendTraderAlert;
  const key = riskAccountKey(config);
  const now = (deps.now ?? Date.now)();
  const state = await store.load(key);
  if (state?.closeAllStatus !== "requested" && state?.closeAllStatus !== "running") return null;

  if (now - (state.closeAllRequestedAt?.getTime() ?? 0) > REQUEST_TTL_MS) {
    await store.patch(key, { closeAllStatus: "expired", closeAllDetail: "not completed within 30 minutes" });
    await alert({
      kind: "close-all",
      severity: "critical",
      title: "Close-all expired without finishing",
      detail: "Trading stays halted. Check Hyperliquid and request it again if positions are still open.",
    });
    return null;
  }
  if (!(await store.claimCloseAll(key, new Date(now), new Date(now - RECLAIM_MS)))) return null;

  const live = { ...config, dryRun: false };
  let result: CloseAllResult;
  try {
    result = await closeAllPositions({
      port: deps.port ?? createHlPort(live),
      alert,
      slippageBps: guards.stopSlippageBps,
      sleep: deps.sleep,
    });
  } catch (error) {
    result = { flat: false, closed: [], remaining: [], errors: [message(error)] };
  }

  const detail = result.flat
    ? `closed: ${result.closed.join(", ") || "nothing was open"}`
    : `still open: ${result.remaining.join(", ") || "unknown"}. ${result.errors.slice(0, 3).join("; ")}`;
  await store.patch(key, { closeAllStatus: result.flat ? "done" : "requested", closeAllDetail: detail });
  await alert({
    kind: "close-all",
    severity: result.flat ? "warning" : "critical",
    title: result.flat ? "Close-all finished, account is flat" : "Close-all has NOT finished, retrying",
    detail,
  });
  return result;
}
