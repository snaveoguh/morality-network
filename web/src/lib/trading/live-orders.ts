/**
 * live-orders.ts — the one path every live Hyperliquid entry and exit takes
 * (engine, scalper and scout), so a safeguard added here covers all three.
 *
 * With every flag off, both functions below are exactly `executeHyperliquidOrderLive`.
 */

import { randomUUID } from "node:crypto";
import { keccak256, toHex } from "viem";
import { withAccountLock } from "./account-lock";
import { newAgentCloid, type Cloid, type CloidOwner } from "./agent-cloid";
import { sendTraderAlert, type AlertSink } from "./alerts";
import { newCloid } from "../db/trade-decisions";
import { clearStops, failClosed, flattenSymbol, protectFill, type StopDeps } from "./exchange-stops";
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
import { EntrySkipped, heldSize, makerEntry, MIN_ORDER_USD, type RestingStop } from "./maker-entry";
import { createRiskGuard, type EntryGate } from "./risk-guard";
import type { EntryExecution, TraderExecutionConfig } from "./types";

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
  /** How the entry was filled; set in maker mode. */
  execution?: EntryExecution;
}

interface Entered {
  order: LiveEntry;
  /** Stop placed while the entry was still filling. */
  stop: RestingStop | null;
  stopError: string | null;
}

export interface LiveEntryDeps {
  port?: HlPort;
  alert?: AlertSink;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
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
  const execute = (override: { notionalUsd?: number; cloid?: Cloid } = {}) =>
    executeHyperliquidOrderLive({
      config: args.config,
      market: args.market,
      side: args.side,
      leverage,
      slippageBps: args.slippageBps,
      notionalUsd: args.notionalUsd,
      cloid: args.cloid,
      ...override,
    });

  const stopsOn = guards.exchangeStops === "on";
  const maker = guards.entryMode === "maker";
  if (!stopsOn && !guards.liquidationCheck && !guards.killSwitch && !maker) return execute();

  const port = deps.port ?? createHlPort(args.config);
  const alert = deps.alert ?? sendTraderAlert;
  const stopDeps: StopDeps = { port, alert, slippageBps: guards.stopSlippageBps, sleep: deps.sleep, now: deps.now };
  const isShort = args.side === "sell";
  const checkHalt = async (): Promise<EntryGate> =>
    guards.killSwitch
      ? (deps.entryGate ?? (() => createRiskGuard(args.config, { port }).entryGate()))()
      : { allowed: true };

  return withAccountLock(async () => {
    const gate = await checkHalt();
    if (!gate.allowed) throw new Error(`entry blocked: ${gate.reason}`);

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

    const entered: Entered = maker ? await enterAsMaker() : { order: await execute(), stop: null, stopError: null };
    const { order } = entered;

    if (stopsOn) {
      const protection = entered.stopError
        ? await failClosed(stopDeps, args.market.symbol, args.owner, entered.stopError)
        : await protectFill(stopDeps, {
            market: args.market,
            isShort,
            size: order.size,
            entryPx: order.fillPriceUsd,
            stopPricePct: args.stopPricePct,
            owner: args.owner,
            previous: entered.stop,
          });
      if (!protection.protected) {
        order.unwound = {
          flat: protection.flat,
          exitPriceUsd: protection.exitPx,
          reason: `stop could not be placed: ${protection.error}`,
        };
        if (protection.flat && entered.stop) await clearStops(stopDeps, args.market.symbol);
        return order;
      }
    }

    if (guards.liquidationCheck) await checkReportedLiquidation(order);
    return order;
  });

  /**
   * Post-only first, then by configuration a market order for the rest. The
   * market order keeps the price limit of the original signal, so waiting
   * never buys at a worse price than a plain market entry would have accepted.
   */
  async function enterAsMaker(): Promise<Entered> {
    const { market } = args;
    const isBuy = args.side === "buy";
    await port.prepareEntry(market, leverage, args.notionalUsd);
    const before = await heldSize(stopDeps, market, isBuy);
    const made = await makerEntry(stopDeps, {
      market,
      isBuy,
      notionalUsd: args.notionalUsd,
      owner: args.owner,
      timeoutMs: guards.makerTimeoutMs,
      stopPricePct: stopsOn ? args.stopPricePct : null,
    });

    let { filled: size, avgPx } = made;
    let cloid = made.cloid;
    let oid = made.oid ?? undefined;
    let takerSize = 0;
    let note = made.detail;

    if (!made.certain) {
      await alert({
        kind: "entry-uncertain",
        severity: "critical",
        title: `${market.symbol}: the outcome of an entry order is not certain`,
        detail: `${made.detail}. No second order was sent. Check open orders and the position on Hyperliquid.`,
      });
    }

    const remainderUsd = made.remainder * market.priceUsd!;
    const wantsFallback =
      guards.makerFallback === "market" &&
      made.certain &&
      !made.aborted &&
      !made.stopError &&
      remainderUsd >= MIN_ORDER_USD;
    // Waiting takes long enough for someone to have halted trading meanwhile.
    if (wantsFallback && (await checkHalt()).allowed) {
      const fallbackCloid = newAgentCloid(args.owner, "entry");
      let taken: { size: number; px: number } | null = null;
      try {
        const order = await execute({ notionalUsd: remainderUsd, cloid: fallbackCloid });
        taken = { size: order.size, px: order.fillPriceUsd };
        oid ??= order.orderId;
        if (size === 0) oid = order.orderId;
      } catch (error) {
        note = `market fallback failed: ${error instanceof Error ? error.message : String(error)}`;
        // The failure may be only the answer. What the account holds decides.
        const held = await heldSize(stopDeps, market, isBuy).catch(() => null);
        if (!held) {
          await alert({
            kind: "entry-uncertain",
            severity: "critical",
            title: `${market.symbol}: the outcome of an entry order is not certain`,
            detail: `${note}, and the position could not be read. Check it on Hyperliquid.`,
          });
        }
        const extra = held ? held.size - before.size - size : 0;
        if (extra > 10 ** -market.szDecimals / 2) taken = { size: extra, px: market.priceUsd! };
        else if (size === 0) throw error;
      }
      if (taken) {
        avgPx = (avgPx * size + taken.px * taken.size) / (size + taken.size);
        if (size === 0) cloid = fallbackCloid;
        size += taken.size;
        takerSize = taken.size;
      }
    }

    if (size === 0) {
      const text = `${market.symbol} maker entry not filled: ${note || "no fill"}`;
      if (!made.certain) throw new Error(text);
      throw new EntrySkipped(text);
    }

    const sizeRaw = BigInt(Math.round(size * 10 ** market.szDecimals)).toString();
    const order: LiveEntry = {
      id: randomUUID(),
      symbol: market.symbol,
      marketId: market.marketId,
      side: args.side,
      leverage: Math.max(1, Math.floor(leverage)),
      notionalUsd: size * avgPx,
      fillPriceUsd: avgPx,
      size,
      sizeRaw,
      txHash: keccak256(toHex(`live:${market.symbol}:${oid ?? cloid}`)),
      timestamp: Date.now(),
      orderId: oid,
      cloid: cloid ?? undefined,
      execution: { makerSize: size - takerSize, takerSize, waitedMs: made.waitedMs, detail: note },
    };
    console.log(
      `[maker] ${market.symbol} ${args.side}: ${order.execution!.makerSize} maker, ${takerSize} taker after ${Math.round(made.waitedMs / 1_000)}s (${note})`,
    );
    return { order, stop: made.stop, stopError: made.stopError };
  }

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
