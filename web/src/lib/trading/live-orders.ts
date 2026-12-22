/**
 * live-orders.ts — the one path every live Hyperliquid entry and exit takes
 * (engine, scalper and scout), so a safeguard added here covers all three.
 *
 * With every flag off both functions are exactly `executeHyperliquidOrderLive`.
 */

import { withAccountLock } from "./account-lock";
import { newAgentCloid, type Cloid, type CloidOwner } from "./agent-cloid";
import { sendTraderAlert, type AlertSink } from "./alerts";
import { newCloid } from "../db/trade-decisions";
import { clearStops, flattenSymbol, protectFill, type StopDeps } from "./exchange-stops";
import { capLeverage, guardsOf } from "./guards";
import { createHlPort, type HlPort } from "./hl-port";
import {
  executeHyperliquidOrderLive,
  type HyperliquidMarketSnapshot,
  type HyperliquidOrderIntent,
} from "./hyperliquid";
import {
  estimateLiquidation,
  MIN_LIQUIDATION_TO_STOP,
  rejectForLiquidation,
  reportedDistancePct,
} from "./liquidation";
import { createRiskGuard, type EntryGate } from "./risk-guard";
import type { TraderExecutionConfig } from "./types";

export interface LiveEntryArgs {
  config: TraderExecutionConfig;
  market: HyperliquidMarketSnapshot;
  side: "buy" | "sell";
  leverage: number;
  slippageBps: number;
  notionalUsd: number;
  cloid: Cloid;
  owner: CloidOwner;
  /** Distance of the hard stop as a fraction of price. */
  stopPricePct: number;
}

export interface LiveEntry extends HyperliquidOrderIntent {
  /** Set when a safeguard closed (or failed to close) the position straight after the fill. */
  unwound?: { flat: boolean; exitPriceUsd: number | null; reason: string };
}

export interface LiveEntryDeps {
  port?: HlPort;
  alert?: AlertSink;
  sleep?: (ms: number) => Promise<void>;
  entryGate?: () => Promise<EntryGate>;
}

/** Client order ID for an entry: tagged as ours when the flag asks for it. */
export function entryCloid(config: TraderExecutionConfig, owner: CloidOwner): Cloid {
  return guardsOf(config).cloidTags ? newAgentCloid(owner, "entry") : (newCloid() as Cloid);
}

/**
 * Reduce-only market order. Queued behind other account work and tagged as an
 * agent exit when exchange-side stops are on.
 */
export function closeLivePosition(args: {
  config: TraderExecutionConfig;
  market: HyperliquidMarketSnapshot;
  side: "buy" | "sell";
  leverage: number;
  slippageBps: number;
  sizeRaw: string;
  owner: CloidOwner;
}): Promise<HyperliquidOrderIntent> {
  const guards = guardsOf(args.config);
  const { owner, ...order } = args;
  const locked = guards.exchangeStops === "on";
  const execute = () =>
    executeHyperliquidOrderLive({
      ...order,
      reduceOnly: true,
      ...(locked || guards.cloidTags ? { cloid: newAgentCloid(owner, "exit") } : {}),
    });
  return locked ? withAccountLock(execute) : execute();
}

export async function openLivePosition(args: LiveEntryArgs, deps: LiveEntryDeps = {}): Promise<LiveEntry> {
  const guards = guardsOf(args.config);
  const leverage = capLeverage(args.leverage, guards);
  const execute = () =>
    executeHyperliquidOrderLive({
      config: args.config,
      market: args.market,
      side: args.side,
      leverage,
      slippageBps: args.slippageBps,
      notionalUsd: args.notionalUsd,
      cloid: args.cloid,
    });

  const stopsOn = guards.exchangeStops === "on";
  if (!stopsOn && !guards.liquidationCheck && !guards.killSwitch) return execute();

  const port = deps.port ?? createHlPort(args.config);
  const alert = deps.alert ?? sendTraderAlert;
  const stopDeps: StopDeps = { port, alert, slippageBps: guards.stopSlippageBps, sleep: deps.sleep };
  const isShort = args.side === "sell";

  return withAccountLock(async () => {
    if (guards.killSwitch) {
      const gate = await (deps.entryGate ?? (() => createRiskGuard(args.config, { port }).entryGate()))();
      if (!gate.allowed) throw new Error(`entry blocked: ${gate.reason}`);
    }

    if (guards.liquidationCheck) {
      // A failed read throws: an entry whose liquidation price is unknown is not taken.
      const estimate = estimateLiquidation({
        account: await port.readAccount(),
        market: args.market,
        isShort,
        notionalUsd: args.notionalUsd,
        leverage,
      });
      const rejection = rejectForLiquidation(estimate, args.stopPricePct);
      if (rejection) throw new Error(`${args.market.symbol} ${rejection}`);
    }

    const order: LiveEntry = await execute();

    if (stopsOn) {
      const protection = await protectFill(stopDeps, {
        market: args.market,
        isShort,
        size: order.size,
        entryPx: order.fillPriceUsd,
        stopPricePct: args.stopPricePct,
        owner: args.owner,
      });
      if (!protection.protected) {
        order.unwound = {
          flat: protection.flat,
          exitPriceUsd: protection.exitPx,
          reason: `stop could not be placed: ${protection.error}`,
        };
        return order;
      }
    }

    if (guards.liquidationCheck) await checkReportedLiquidation(order);
    return order;
  });

  /** The estimate was good enough to enter; Hyperliquid's own number decides whether to stay. */
  async function checkReportedLiquidation(order: LiveEntry): Promise<void> {
    const { symbol } = args.market;
    let distance: number | null;
    try {
      const position = (await port.readAccount()).positions.find((p) => p.symbol === symbol);
      distance = position ? reportedDistancePct(position.entryPx, isShort, position.liquidationPx) : null;
    } catch (error) {
      await alert({
        kind: "liquidation-distance",
        severity: "warning",
        title: `${symbol}: liquidation price could not be read after the entry`,
        detail: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (distance === null || distance >= args.stopPricePct * MIN_LIQUIDATION_TO_STOP) return;

    const closed = await flattenSymbol(stopDeps, symbol, args.owner, "exit");
    const reason = `liquidation ${(distance * 100).toFixed(1)}% away, under twice the ${(args.stopPricePct * 100).toFixed(1)}% stop`;
    order.unwound = { flat: closed.flat, exitPriceUsd: closed.avgPx, reason };
    if (closed.flat && stopsOn) await clearStops(stopDeps, symbol);
    await alert({
      kind: "liquidation-distance",
      severity: "critical",
      title: closed.flat ? `${symbol}: entry closed, liquidation too close` : `${symbol}: liquidation too close and NOT closed`,
      detail: reason,
    });
  }
}
