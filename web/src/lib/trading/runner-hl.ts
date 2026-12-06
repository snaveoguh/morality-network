/**
 * Hyperliquid + Postgres wiring for the BTC runner (runner.ts). Kept apart
 * from runner.ts so the runner's cycle can be unit-tested with fakes.
 */

import type { Address } from "viem";
import { createTradeDecision, newCloid, recordTradeDecisionClose } from "../db/trade-decisions";
import type { TraderRunnerConfig } from "./config";
import {
  executeHyperliquidOrderLive,
  fetchCandles,
  fetchHyperliquidLivePositionsSnapshot,
  fetchHyperliquidMarketBySymbol,
} from "./hyperliquid";
import { genericOrderLeverage } from "./leverage";
import {
  FileOrRedisRunnerStore,
  TrendRunner,
  type RunnerExecutor,
  type RunnerJournal,
  type RunnerMarketPort,
  type RunnerVenuePosition,
} from "./runner";
import type { RunnerSide } from "./runner-strategy";
import type { TraderExecutionConfig } from "./types";

/** "0.01234" with szDecimals 5 → "1234" (exact, no float). */
function decimalStringToRaw(value: string, decimals: number): string {
  const [whole, frac = ""] = value.replace(/^-/, "").split(".");
  const raw = `${whole}${frac.padEnd(decimals, "0").slice(0, decimals)}`.replace(/^0+(?=\d)/, "");
  return raw || "0";
}

function createHyperliquidRunnerMarket(config: TraderExecutionConfig): RunnerMarketPort {
  return {
    async fetchBars(symbol, count) {
      const candles = await fetchCandles(config, symbol, "4h", count);
      return candles.map((c) => ({ t: c.timestamp, o: c.open, h: c.high, l: c.low, c: c.close }));
    },
    async midPrice(symbol) {
      const market = await fetchHyperliquidMarketBySymbol(config, symbol);
      const px = market?.priceUsd ?? null;
      return px && Number.isFinite(px) && px > 0 ? px : null;
    },
  };
}

/** Fills at the current HL mid; never touches the venue. */
function createPaperRunnerExecutor(market: RunnerMarketPort): RunnerExecutor {
  return {
    paper: true,
    async venuePosition() {
      return null;
    },
    async open(symbol, _side, notionalUsd) {
      const price = await market.midPrice(symbol);
      if (!price) throw new Error(`paper open: no price for ${symbol}`);
      return { price, size: notionalUsd / price, notionalUsd };
    },
    async close(symbol, _side, size) {
      const price = await market.midPrice(symbol);
      if (!price) throw new Error(`paper close: no price for ${symbol}`);
      return { price, size, notionalUsd: size * price };
    },
  };
}

function createLiveRunnerExecutor(
  config: TraderExecutionConfig,
  accountAddress: Address,
  slippageBps: number,
): RunnerExecutor {
  const findLive = async (symbol: string) => {
    const snap = await fetchHyperliquidLivePositionsSnapshot(config, accountAddress);
    return snap.positions.find((p) => p.symbol.toUpperCase() === symbol.toUpperCase()) ?? null;
  };
  const sideToOrder = (side: RunnerSide, closing: boolean): "buy" | "sell" =>
    (side === "long") !== closing ? "buy" : "sell";

  return {
    paper: false,
    async venuePosition(symbol): Promise<RunnerVenuePosition | null | "unknown"> {
      try {
        const live = await findLive(symbol);
        if (!live) return null;
        const size = Math.abs(Number(live.size));
        if (!(size > 0)) return null;
        return { side: live.isShort ? "short" : "long", size, entryPrice: live.entryPriceUsd };
      } catch {
        return "unknown";
      }
    },
    async open(symbol, side, notionalUsd, leverage) {
      const market = await fetchHyperliquidMarketBySymbol(config, symbol);
      if (!market) throw new Error(`runner: HL market ${symbol} not found`);
      const cloid = newCloid() as `0x${string}`;
      const order = await executeHyperliquidOrderLive({
        config,
        market,
        side: sideToOrder(side, false),
        leverage,
        slippageBps,
        notionalUsd,
        cloid,
      });
      return { price: order.fillPriceUsd, size: order.size, notionalUsd: order.notionalUsd, cloid };
    },
    async close(symbol, side) {
      // Close exactly what the venue holds on this coin: while the runner holds
      // it the coin is reserved, so all of it is the runner's.
      const live = await findLive(symbol);
      if (!live) throw new Error(`runner: no live ${symbol} position to close`);
      const market = await fetchHyperliquidMarketBySymbol(config, symbol);
      if (!market) throw new Error(`runner: HL market ${symbol} not found`);
      const order = await executeHyperliquidOrderLive({
        config,
        market,
        side: sideToOrder(side, true),
        leverage: live.leverage ?? 1,
        slippageBps,
        reduceOnly: true,
        sizeRaw: decimalStringToRaw(live.size, live.szDecimals),
      });
      return { price: order.fillPriceUsd, size: order.size, notionalUsd: order.notionalUsd };
    },
  };
}

function createRunnerJournal(wallet: string): RunnerJournal {
  return {
    async open(p) {
      await createTradeDecision({
        id: p.id,
        cloid: p.cloid ?? null,
        wallet,
        marketSymbol: p.symbol,
        venue: "hyperliquid-perp",
        direction: p.side,
        leverage: p.leverage,
        openedAt: new Date(p.openedAt),
        entryNotionalUsd: p.notionalUsd,
        signalSource: p.signalSource,
        stopLossPct: Math.abs(p.entryPrice - p.stop) / p.entryPrice,
        takeProfitPct: null,
        highWaterMark: p.side === "long" ? p.peak : null,
        lowWaterMark: p.side === "short" ? p.peak : null,
        entryRationale: {
          entryPriceUsd: p.entryPrice,
          signalSymbol: p.symbol,
          signalDirection: p.side,
          runner: true,
          reason: p.entryReason,
          trailStop: p.stop,
          catastropheStop: p.catastropheStop,
        },
      });
    },
    async close(t) {
      const affected = await recordTradeDecisionClose(
        { cloid: t.cloid ?? null, wallet, marketSymbol: t.symbol, openedAt: new Date(t.openedAt) },
        {
          closedAt: new Date(t.closedAt),
          exitReason: `runner-${t.exitReason}`,
          exitRationale: {
            trigger: t.detail,
            priceAtTrigger: t.exitPrice,
            highWaterMark: t.peak,
            holdDurationMs: t.closedAt - t.openedAt,
            pnlUsd: t.pnlUsd,
            pnlSource: "computed",
          },
        },
      );
      if (affected === 0) {
        console.error(`[runner] CLOSE NOT RECORDED in pooter.trade_decisions: ${t.symbol} ${t.id} — reconcile needed`);
      }
    },
  };
}

/**
 * Build the runner for the primary HL engine. Live entries need BOTH
 * TRADER_RUNNER_DRY_RUN=false and a live trader (TRADER_DRY_RUN=false).
 */
export function createTrendRunner(
  traderConfig: TraderExecutionConfig,
  runnerConfig: TraderRunnerConfig,
  accountAddress: Address,
): TrendRunner {
  const market = createHyperliquidRunnerMarket(traderConfig);
  const live = !traderConfig.dryRun;
  return new TrendRunner(runnerConfig, {
    market,
    paperExecutor: createPaperRunnerExecutor(market),
    liveExecutor: live ? createLiveRunnerExecutor(traderConfig, accountAddress, runnerConfig.slippageBps) : null,
    store: new FileOrRedisRunnerStore(runnerConfig.storePath),
    journal: live ? createRunnerJournal(accountAddress) : null,
    async clampLeverage(symbol, requested, stopPricePct) {
      const m = await fetchHyperliquidMarketBySymbol(traderConfig, symbol).catch(() => null);
      return genericOrderLeverage({
        requested,
        configMax: runnerConfig.maxLeverage,
        marketMax: m?.maxLeverage,
        stopPricePct,
      });
    },
  });
}
