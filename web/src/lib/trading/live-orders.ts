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
import { protectFill, type StopDeps } from "./exchange-stops";
import { guardsOf } from "./guards";
import { createHlPort, type HlPort } from "./hl-port";
import {
  executeHyperliquidOrderLive,
  type HyperliquidMarketSnapshot,
  type HyperliquidOrderIntent,
} from "./hyperliquid";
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
  const execute = () =>
    executeHyperliquidOrderLive({
      config: args.config,
      market: args.market,
      side: args.side,
      leverage: args.leverage,
      slippageBps: args.slippageBps,
      notionalUsd: args.notionalUsd,
      cloid: args.cloid,
    });

  if (guards.exchangeStops !== "on") return execute();

  const port = deps.port ?? createHlPort(args.config);
  const stopDeps: StopDeps = {
    port,
    alert: deps.alert ?? sendTraderAlert,
    slippageBps: guards.stopSlippageBps,
    sleep: deps.sleep,
  };

  return withAccountLock(async () => {
    const order: LiveEntry = await execute();
    const protection = await protectFill(stopDeps, {
      market: args.market,
      isShort: args.side === "sell",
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
    }
    return order;
  });
}
