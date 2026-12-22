/**
 * hl-port.ts — the exchange operations the Phase 1 safeguards need, behind an
 * interface so tests can run them against an in-memory exchange.
 *
 * Reads throw when the main perp dex cannot be read. A builder dex that fails
 * is listed in `failedDexes`: its positions and orders are unknown, not absent.
 */

import type { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ApiRequestError } from "@nktkas/hyperliquid";
import { formatPrice, formatSize } from "@nktkas/hyperliquid/utils";
import {
  executeHyperliquidOrderLive,
  prepareHyperliquidEntry,
  fetchHyperliquidMarkets,
  getHyperliquidClients,
  normalizeHyperliquidSymbol,
  resolveHyperliquidAccountAddress,
  type HyperliquidMarketSnapshot,
} from "./hyperliquid";
import type { Cloid } from "./agent-cloid";
import type { LedgerUpdate } from "./equity-nav";
import type { TraderExecutionConfig } from "./types";

export type Market = HyperliquidMarketSnapshot;

export interface PortOrder {
  symbol: string;
  dex: string | null;
  oid: number;
  cloid: string | null;
  isBuy: boolean;
  /** Remaining size. */
  size: number;
  limitPx: number;
  isTrigger: boolean;
  triggerPx: number | null;
  /** True for a stop, false for a take-profit or a plain order. */
  isStop: boolean;
  reduceOnly: boolean;
  timestamp: number;
}

export interface PortPosition {
  symbol: string;
  dex: string | null;
  isShort: boolean;
  /** Absolute size; `sizeStr` is the exchange's own decimal string. */
  size: number;
  sizeStr: string;
  entryPx: number;
  markPx: number;
  notionalUsd: number;
  leverage: number;
  maxLeverage: number;
  isolated: boolean;
  liquidationPx: number | null;
}

export interface PortLedger {
  accountValueUsd: number;
  withdrawableUsd: number;
}

export interface AccountRead {
  positions: PortPosition[];
  /** Margin ledgers by dex; the main dex is "". */
  ledgers: Map<string, PortLedger>;
  failedDexes: string[];
  /** Exchange time of the main-dex read, ms. */
  time: number;
}

export interface OrdersRead {
  orders: PortOrder[];
  failedDexes: string[];
}

export interface MarketFill {
  size: number;
  avgPx: number;
  oid?: number;
}

export interface PortFill {
  tid: number;
  oid: number;
  cloid: string | null;
  symbol: string;
  isBuy: boolean;
  px: number;
  size: number;
  time: number;
  /** Realised PnL of the closed part, before fees; 0 on opening fills. */
  closedPnl: number;
  fee: number;
  feeToken: string;
  /** True when this side crossed the spread (taker). */
  taker: boolean;
  /** "Open Long", "Close Short", "Long > Short", … */
  dir: string;
  liquidated: boolean;
}

export type PostOnlyResult =
  | { status: "resting"; oid: number }
  /** It would have crossed the spread; try again at the new price. */
  | { status: "would-cross" }
  | { status: "rejected"; error: string };

export interface OrderStatus {
  /** `ended`: filled, cancelled or rejected, so it can no longer fill. */
  state: "open" | "ended" | "unknown";
  oid: number;
  /** Unfilled size; only meaningful while open. */
  remaining: number;
}

export interface HlPort {
  bestBidAsk(market: Market): Promise<{ bid: number; ask: number }>;
  /** Set leverage and builder-dex margin for an entry, as a market order would. */
  prepareEntry(market: Market, leverage: number, notionalUsd: number): Promise<void>;
  /** Post-only limit order. Throws only when it is unknown whether the order exists. */
  placePostOnly(args: { market: Market; isBuy: boolean; size: number; px: number; cloid: Cloid }): Promise<PostOnlyResult>;
  orderStatus(id: number | Cloid): Promise<OrderStatus>;
  /** USDC held in the spot ledger. */
  spotUsdc(): Promise<number>;
  /** Deposits, withdrawals and transfers with startTime <= time <= endTime (ms). */
  ledgerUpdates(startTime: number, endTime: number): Promise<LedgerUpdate[]>;
  /** Own fills since `startTime` (ms), oldest first. */
  fillsSince(startTime: number): Promise<PortFill[]>;
  readAccount(): Promise<AccountRead>;
  readOpenOrders(): Promise<OrdersRead>;
  market(symbol: string, opts?: { fresh?: boolean }): Promise<Market | null>;
  /** Resolves when the exchange accepts the stop; throws when it is refused or the outcome is unknown. */
  placeStop(args: {
    market: Market;
    isBuy: boolean;
    size: number;
    triggerPx: number;
    slippageBps: number;
    cloid: Cloid;
  }): Promise<void>;
  cancel(market: Market, oid: number): Promise<void>;
  /** Reduce-only market order. Never opens or flips a position. */
  marketClose(args: {
    market: Market;
    isBuy: boolean;
    size: number;
    slippageBps: number;
    cloid: Cloid;
  }): Promise<MarketFill>;
}

const num = (value: unknown): number => {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};
const positiveOrNull = (value: unknown): number | null => {
  const parsed = num(value);
  return parsed > 0 ? parsed : null;
};
const dexOf = (symbol: string): string | null => {
  const colon = symbol.indexOf(":");
  return colon > 0 ? symbol.slice(0, colon) : null;
};

/** Price string the exchange accepts for this market. */
export function toPriceString(px: number, market: Pick<Market, "szDecimals">): string {
  return formatPrice(px, market.szDecimals, "perp");
}

/** Size string the exchange accepts, truncated to the market's lot size. */
export function toSizeString(size: number, market: Pick<Market, "szDecimals">): string {
  // Round binary noise away first (0.29999999999999998), or truncation loses a lot.
  return formatSize(size.toFixed(market.szDecimals + 2), market.szDecimals);
}

/** Throw on any status that is not an acceptance. The SDK throws on most errors already. */
function assertStopAccepted(response: unknown): void {
  const status = (response as { response?: { data?: { statuses?: unknown[] } } })?.response?.data?.statuses?.[0];
  if (status === "waitingForTrigger" || status === "waitingForFill") return;
  if (status && typeof status === "object") {
    if ("resting" in status || "filled" in status) return;
    if ("error" in status) throw new Error(`stop rejected: ${String((status as { error: unknown }).error)}`);
  }
  throw new Error("stop response not recognised");
}

export function createHlPort(config: TraderExecutionConfig): HlPort {
  const clients = () => getHyperliquidClients(config);
  const user = resolveHyperliquidAccountAddress(
    config,
    privateKeyToAccount(config.privateKey).address as Address,
  ) as `0x${string}`;
  const builderDexes = config.hyperliquid.builderDexes ?? [];

  const mapPositions = (state: { assetPositions?: unknown[] }): PortPosition[] => {
    const result: PortPosition[] = [];
    for (const row of state.assetPositions ?? []) {
      const p = (row as { position?: Record<string, unknown> }).position;
      if (!p) continue;
      const symbol = normalizeHyperliquidSymbol(String(p.coin ?? ""));
      const szi = num(p.szi);
      if (!symbol || szi === 0) continue;
      const size = Math.abs(szi);
      const notionalUsd = num(p.positionValue);
      const leverage = p.leverage as { type?: string; value?: unknown } | undefined;
      result.push({
        symbol,
        dex: dexOf(symbol),
        isShort: szi < 0,
        size,
        sizeStr: String(p.szi).replace(/^-/, ""),
        entryPx: num(p.entryPx),
        markPx: notionalUsd / size,
        notionalUsd,
        leverage: Math.max(1, num(leverage?.value)),
        maxLeverage: Math.max(1, num(p.maxLeverage)),
        isolated: leverage?.type === "isolated",
        liquidationPx: positiveOrNull(p.liquidationPx),
      });
    }
    return result;
  };

  const mapLedger = (state: {
    marginSummary?: { accountValue?: unknown };
    withdrawable?: unknown;
  }): PortLedger => ({
    accountValueUsd: num(state.marginSummary?.accountValue),
    withdrawableUsd: num(state.withdrawable),
  });

  return {
    async readAccount() {
      const { infoClient } = clients();
      const [main, ...dexStates] = await Promise.all([
        infoClient.clearinghouseState({ user }),
        ...builderDexes.map((dex) => infoClient.clearinghouseState({ user, dex }).catch(() => null)),
      ]);
      const ledgers = new Map<string, PortLedger>([["", mapLedger(main)]]);
      const positions = mapPositions(main);
      const failedDexes: string[] = [];
      dexStates.forEach((state, index) => {
        const dex = builderDexes[index];
        if (!state) {
          failedDexes.push(dex);
          return;
        }
        ledgers.set(dex, mapLedger(state));
        positions.push(...mapPositions(state));
      });
      return { positions, ledgers, failedDexes, time: num(main.time) || Date.now() };
    },

    async readOpenOrders() {
      const { infoClient } = clients();
      const [main, ...dexOrders] = await Promise.all([
        infoClient.frontendOpenOrders({ user }),
        ...builderDexes.map((dex) => infoClient.frontendOpenOrders({ user, dex }).catch(() => null)),
      ]);
      const failedDexes = builderDexes.filter((_, index) => dexOrders[index] === null);
      const seen = new Set<number>();
      const orders: PortOrder[] = [];
      for (const raw of [...main, ...dexOrders.flatMap((rows) => rows ?? [])]) {
        const symbol = normalizeHyperliquidSymbol(raw.coin);
        if (!symbol || seen.has(raw.oid)) continue;
        seen.add(raw.oid);
        orders.push({
          symbol,
          dex: dexOf(symbol),
          oid: raw.oid,
          cloid: raw.cloid ?? null,
          isBuy: raw.side === "B",
          size: num(raw.sz),
          limitPx: num(raw.limitPx),
          isTrigger: raw.isTrigger,
          triggerPx: positiveOrNull(raw.triggerPx),
          isStop: /^stop/i.test(raw.orderType),
          reduceOnly: raw.reduceOnly,
          timestamp: raw.timestamp,
        });
      }
      return { orders, failedDexes };
    },

    async spotUsdc() {
      const state = await clients().infoClient.spotClearinghouseState({ user });
      return num(state.balances.find((balance) => balance.coin === "USDC")?.total);
    },

    async ledgerUpdates(startTime, endTime) {
      if (endTime < startTime) return [];
      return clients().infoClient.userNonFundingLedgerUpdates({ user, startTime, endTime });
    },

    async fillsSince(startTime) {
      const rows = await clients().infoClient.userFillsByTime({ user, startTime: Math.max(0, Math.floor(startTime)) });
      return rows
        .map((raw): PortFill => ({
          tid: raw.tid,
          oid: raw.oid,
          cloid: raw.cloid ?? null,
          symbol: normalizeHyperliquidSymbol(raw.coin) ?? raw.coin,
          isBuy: raw.side === "B",
          px: num(raw.px),
          size: num(raw.sz),
          time: raw.time,
          closedPnl: num(raw.closedPnl),
          fee: num(raw.fee),
          feeToken: raw.feeToken,
          taker: raw.crossed,
          dir: raw.dir,
          liquidated: raw.liquidation?.liquidatedUser?.toLowerCase() === user.toLowerCase(),
        }))
        .sort((a, b) => a.time - b.time);
    },

    async market(symbol, opts) {
      const normalized = normalizeHyperliquidSymbol(symbol);
      if (!normalized) return null;
      const markets = await fetchHyperliquidMarkets(config, { force: opts?.fresh === true });
      return markets.get(normalized) ?? null;
    },

    async placeStop({ market, isBuy, size, triggerPx, slippageBps, cloid }) {
      const worstPx = triggerPx * (isBuy ? 1 + slippageBps / 10_000 : 1 - slippageBps / 10_000);
      const response = await clients().exchangeClient.order({
        orders: [
          {
            a: market.marketId,
            b: isBuy,
            p: toPriceString(worstPx, market),
            s: toSizeString(size, market),
            r: true,
            t: { trigger: { isMarket: true, triggerPx: toPriceString(triggerPx, market), tpsl: "sl" } },
            c: cloid,
          },
        ],
        grouping: "na",
      });
      assertStopAccepted(response);
    },

    async bestBidAsk(market) {
      const book = await clients().infoClient.l2Book({ coin: market.symbol });
      const bid = num(book?.levels[0][0]?.px);
      const ask = num(book?.levels[1][0]?.px);
      if (!(bid > 0) || !(ask > 0)) throw new Error(`no order book for ${market.symbol}`);
      return { bid, ask };
    },

    prepareEntry: (market, leverage, notionalUsd) => prepareHyperliquidEntry(config, market, leverage, notionalUsd),

    async placePostOnly({ market, isBuy, size, px, cloid }) {
      const refused = (text: string): PostOnlyResult =>
        /immediately matched/i.test(text) ? { status: "would-cross" } : { status: "rejected", error: text };
      let response: unknown;
      try {
        response = await clients().exchangeClient.order(
          {
            orders: [
              {
                a: market.marketId,
                b: isBuy,
                p: toPriceString(px, market),
                s: toSizeString(size, market),
                r: false,
                t: { limit: { tif: "Alo" } },
                c: cloid,
              },
            ],
            grouping: "na",
          },
          // A request stuck in the network must not turn into an order later.
          { expiresAfter: Date.now() + 10_000 },
        );
      } catch (error) {
        if (error instanceof ApiRequestError) return refused(error.message);
        throw error;
      }
      const status = (response as { response?: { data?: { statuses?: unknown[] } } })?.response?.data?.statuses?.[0];
      if (status && typeof status === "object") {
        if ("resting" in status) return { status: "resting", oid: (status as { resting: { oid: number } }).resting.oid };
        if ("filled" in status) return { status: "resting", oid: (status as { filled: { oid: number } }).filled.oid };
        if ("error" in status) return refused(String((status as { error: unknown }).error));
      }
      throw new Error("order response not recognised");
    },

    async orderStatus(id) {
      const reply = await clients().infoClient.orderStatus({ user, oid: id });
      if (reply.status !== "order") return { state: "unknown", oid: 0, remaining: 0 };
      const { order, status } = reply.order;
      return { state: status === "open" ? "open" : "ended", oid: order.oid, remaining: num(order.sz) };
    },

    async cancel(market, oid) {
      await clients().exchangeClient.cancel({ cancels: [{ a: market.marketId, o: oid }] });
    },

    async marketClose({ market, isBuy, size, slippageBps, cloid }) {
      const sizeRaw = BigInt(Math.round(Number(toSizeString(size, market)) * 10 ** market.szDecimals)).toString();
      const order = await executeHyperliquidOrderLive({
        config,
        market,
        side: isBuy ? "buy" : "sell",
        leverage: 1, // unused on reduce-only orders
        slippageBps,
        reduceOnly: true,
        sizeRaw,
        cloid,
      });
      return { size: order.size, avgPx: order.fillPriceUsd, oid: order.orderId };
    },
  };
}
