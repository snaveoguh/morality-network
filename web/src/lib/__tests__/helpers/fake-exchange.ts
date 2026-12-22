import type { Cloid } from "../../trading/agent-cloid";
import type { LedgerUpdate } from "../../trading/equity-nav";
import type {
  AccountRead,
  HlPort,
  Market,
  MarketFill,
  OrdersRead,
  PortFill,
  PortOrder,
  PortPosition,
  PostOnlyResult,
  OrderStatus,
} from "../../trading/hl-port";
import { toPriceString, toSizeString } from "../../trading/hl-port";

type Method = keyof HlPort;
interface Fault {
  /** The request reached the exchange and took effect; only the answer was lost. */
  applied: boolean;
  message: string;
}

/** In-memory Hyperliquid: positions, resting orders and fills, with fault injection. */
export class FakeExchange implements HlPort {
  now = 1_800_000_000_000;
  accountValueUsd = 1_000;
  spotUsd = 0;
  ledger: LedgerUpdate[] = [];
  markets = new Map<string, Market>();
  positions = new Map<string, PortPosition>();
  orders: PortOrder[] = [];
  fills: PortFill[] = [];
  failedDexes: string[] = [];
  calls: string[] = [];
  /** Called before every operation; lets a test change the world mid-flow. */
  onCall: (method: Method) => void = () => {};
  /** Half the spread as a fraction of price. */
  halfSpread = 0.0001;
  /** Every plain order ever placed, by oid; `ended` once it can no longer fill. */
  history = new Map<number, { cloid: string | null; ended: boolean }>();
  /** Hide the most recent fills from fillsSince, as a lagging index would. */
  hiddenFills = 0;
  protected faults = new Map<Method, Fault[]>();
  protected nextId = 1;

  constructor() {
    this.addMarket("BTC", 100_000, { marketId: 0, szDecimals: 5, maxLeverage: 40 });
    this.addMarket("ETH", 4_000, { marketId: 1, szDecimals: 4, maxLeverage: 25 });
    this.addMarket("DOGE", 0.25, { marketId: 2, szDecimals: 0, maxLeverage: 10 });
  }

  addMarket(symbol: string, priceUsd: number, extra: Partial<Market> = {}): void {
    this.markets.set(symbol, {
      symbol,
      marketId: this.markets.size,
      priceUsd,
      szDecimals: 2,
      maxLeverage: 20,
      dayNotionalVolumeUsd: null,
      openInterest: null,
      ...extra,
    });
  }

  failNext(method: Method, times = 1, fault: Partial<Fault> = {}): void {
    const queue = this.faults.get(method) ?? [];
    for (let i = 0; i < times; i += 1) queue.push({ applied: false, message: `${method} failed`, ...fault });
    this.faults.set(method, queue);
  }

  setPrice(symbol: string, priceUsd: number): void {
    const market = this.markets.get(symbol)!;
    this.markets.set(symbol, { ...market, priceUsd });
    const position = this.positions.get(symbol);
    if (position) {
      this.positions.set(symbol, { ...position, markPx: priceUsd, notionalUsd: position.size * priceUsd });
    }
  }

  setPosition(symbol: string, signedSize: number, entryPx: number, extra: Partial<PortPosition> = {}): void {
    if (signedSize === 0) {
      this.positions.delete(symbol);
      return;
    }
    const market = this.markets.get(symbol)!;
    const size = Number(toSizeString(Math.abs(signedSize), market));
    this.positions.set(symbol, {
      symbol,
      dex: symbol.includes(":") ? symbol.split(":")[0] : null,
      isShort: signedSize < 0,
      size,
      sizeStr: String(size),
      entryPx,
      markPx: market.priceUsd!,
      notionalUsd: size * market.priceUsd!,
      leverage: 5,
      maxLeverage: market.maxLeverage ?? 20,
      isolated: false,
      liquidationPx: null,
      ...extra,
    });
  }

  addOrder(order: Partial<PortOrder> & { symbol: string }): PortOrder {
    const full: PortOrder = {
      dex: order.symbol.includes(":") ? order.symbol.split(":")[0] : null,
      oid: this.nextId++,
      cloid: null,
      isBuy: false,
      size: 1,
      limitPx: 1,
      isTrigger: false,
      triggerPx: null,
      isStop: false,
      reduceOnly: false,
      timestamp: this.now - 3_600_000,
      ...order,
    };
    this.orders.push(full);
    return full;
  }

  /** Net a fill into the position and record it. */
  applyFill(args: {
    symbol: string;
    isBuy: boolean;
    size: number;
    px: number;
    taker: boolean;
    oid?: number;
    cloid?: string | null;
    liquidated?: boolean;
  }): void {
    const before = this.positions.get(args.symbol);
    const signedBefore = before ? before.size * (before.isShort ? -1 : 1) : 0;
    const signedAfter = signedBefore + args.size * (args.isBuy ? 1 : -1);
    const closing = signedBefore !== 0 && Math.sign(signedBefore) !== (args.isBuy ? 1 : -1);
    const entry = before && !closing
      ? (before.entryPx * before.size + args.px * args.size) / (before.size + args.size)
      : before?.entryPx ?? args.px;
    this.setPosition(args.symbol, Math.abs(signedAfter) < 1e-9 ? 0 : signedAfter, entry);
    const side = closing ? (args.isBuy ? "Short" : "Long") : args.isBuy ? "Long" : "Short";
    this.fills.push({
      tid: this.nextId++,
      oid: args.oid ?? this.nextId++,
      cloid: args.cloid ?? null,
      symbol: args.symbol,
      isBuy: args.isBuy,
      px: args.px,
      size: args.size,
      time: this.now,
      closedPnl: closing ? (args.px - entry) * args.size * (args.isBuy ? -1 : 1) : 0,
      fee: args.px * args.size * (args.taker ? 0.00045 : 0.00015),
      feeToken: "USDC",
      taker: args.taker,
      dir: `${closing ? "Close" : "Open"} ${side}`,
      liquidated: args.liquidated ?? false,
    });
  }

  stopsFor(symbol: string): PortOrder[] {
    return this.orders.filter((o) => o.symbol === symbol && o.isTrigger && o.isStop);
  }

  protected async run<T>(method: Method, effect: () => T): Promise<T> {
    this.calls.push(method);
    this.onCall(method);
    const fault = this.faults.get(method)?.shift();
    if (fault) {
      if (fault.applied) effect();
      throw new Error(fault.message);
    }
    return effect();
  }

  readAccount(): Promise<AccountRead> {
    return this.run("readAccount", () => ({
      positions: [...this.positions.values()].filter((p) => !p.dex || !this.failedDexes.includes(p.dex)).map((p) => ({ ...p })),
      ledgers: new Map([["", { accountValueUsd: this.accountValueUsd, withdrawableUsd: this.accountValueUsd }]]),
      failedDexes: [...this.failedDexes],
      time: this.now,
    }));
  }

  readOpenOrders(): Promise<OrdersRead> {
    return this.run("readOpenOrders", () => ({
      orders: this.orders.map((o) => ({ ...o })),
      failedDexes: [...this.failedDexes],
    }));
  }

  spotUsdc(): Promise<number> {
    return this.run("spotUsdc", () => this.spotUsd);
  }

  ledgerUpdates(startTime: number, endTime: number): Promise<LedgerUpdate[]> {
    return this.run("ledgerUpdates", () => this.ledger.filter((u) => u.time >= startTime && u.time <= endTime));
  }

  fillsSince(startTime: number): Promise<PortFill[]> {
    return this.run("fillsSince", () => this.fills.slice(0, this.fills.length - this.hiddenFills).filter((f) => f.time >= startTime).map((f) => ({ ...f })));
  }

  market(symbol: string): Promise<Market | null> {
    return this.run("market", () => this.markets.get(symbol) ?? null);
  }

  placeStop(args: Parameters<HlPort["placeStop"]>[0]): Promise<void> {
    return this.run("placeStop", () => {
      this.addOrder({
        symbol: args.market.symbol,
        cloid: args.cloid,
        isBuy: args.isBuy,
        size: Number(toSizeString(args.size, args.market)),
        isTrigger: true,
        isStop: true,
        reduceOnly: true,
        triggerPx: Number(toPriceString(args.triggerPx, args.market)),
        timestamp: this.now,
      });
    });
  }

  bestBidAsk(market: Market): Promise<{ bid: number; ask: number }> {
    return this.run("bestBidAsk", () => {
      const px = this.markets.get(market.symbol)!.priceUsd!;
      return { bid: px * (1 - this.halfSpread), ask: px * (1 + this.halfSpread) };
    });
  }

  prepareEntry(): Promise<void> {
    return this.run("prepareEntry", () => undefined);
  }

  placePostOnly(args: Parameters<HlPort["placePostOnly"]>[0]): Promise<PostOnlyResult> {
    return this.run("placePostOnly", () => {
      const mid = this.markets.get(args.market.symbol)!.priceUsd!;
      if (args.isBuy ? args.px >= mid * (1 + this.halfSpread) : args.px <= mid * (1 - this.halfSpread)) {
        return { status: "would-cross" as const };
      }
      const order = this.addOrder({
        symbol: args.market.symbol,
        cloid: args.cloid,
        isBuy: args.isBuy,
        size: args.size,
        limitPx: args.px,
        timestamp: this.now,
      });
      this.history.set(order.oid, { cloid: args.cloid, ended: false });
      return { status: "resting" as const, oid: order.oid };
    });
  }

  orderStatus(id: number | Cloid): Promise<OrderStatus> {
    return this.run("orderStatus", () => {
      const entry = [...this.history].find(([oid, row]) => oid === id || row.cloid === id);
      if (!entry) return { state: "unknown" as const, oid: 0, remaining: 0 };
      const [oid, row] = entry;
      const resting = this.orders.find((order) => order.oid === oid);
      return { state: row.ended ? ("ended" as const) : ("open" as const), oid, remaining: resting?.size ?? 0 };
    });
  }

  /** The resting entry order, if any. */
  get entryOrder(): PortOrder | undefined {
    return this.orders.find((order) => this.history.has(order.oid));
  }

  /** Someone trades against the resting entry. */
  fillEntry(size: number): void {
    const order = this.entryOrder;
    if (!order) throw new Error("no resting entry");
    const taken = Math.min(size, order.size);
    order.size = Number((order.size - taken).toFixed(8));
    if (order.size === 0) {
      this.orders = this.orders.filter((o) => o.oid !== order.oid);
      this.history.get(order.oid)!.ended = true;
    }
    this.applyFill({ symbol: order.symbol, isBuy: order.isBuy, size: taken, px: order.limitPx, taker: false, oid: order.oid, cloid: order.cloid });
  }

  cancel(_market: Market, oid: number): Promise<void> {
    return this.run("cancel", () => {
      const placed = this.history.get(oid);
      if (placed) placed.ended = true;
      if (!this.orders.some((o) => o.oid === oid)) throw new Error("order was never placed, already canceled, or filled");
      this.orders = this.orders.filter((o) => o.oid !== oid);
    });
  }

  marketClose(args: { market: Market; isBuy: boolean; size: number; cloid: Cloid }): Promise<MarketFill> {
    return this.run("marketClose", () => {
      const position = this.positions.get(args.market.symbol);
      if (!position || position.isShort !== args.isBuy) throw new Error("reduce only order would increase position");
      const size = Math.min(args.size, position.size);
      const px = this.markets.get(args.market.symbol)!.priceUsd!;
      this.applyFill({ symbol: args.market.symbol, isBuy: args.isBuy, size, px, taker: true, cloid: args.cloid });
      return { size, avgPx: px };
    });
  }
}
