/**
 * BTC "runner" mode — a separate trend-following slot inside the live
 * trader (docs/TRADER_RUNNER.md).
 *
 * One slot per runner symbol, outside TRADER_MAX_OPEN_POSITIONS and the
 * portfolio cap. Entry is the arena Runner's 4h breakout; the only exits are
 * an ATR trailing stop on closed 4h bars and a hard catastrophe stop on the
 * live price. No take-profit, no max hold.
 *
 * Isolation from the normal engine:
 * - runner state lives in its own store (Redis key / file), never in the
 *   engine's PositionStore, so no engine exit path can iterate it;
 * - Hyperliquid nets one position per coin per account, so while a LIVE
 *   runner holds (or is opening) a coin, that coin is "reserved": the engine
 *   neither adopts it from the HL snapshot, nor manages, sweeps or enters it,
 *   and the scalper skips it (see `isRunnerReserved`);
 * - the runner itself never enters a coin that already has any venue
 *   position (engine, scalper or manual), and only ever closes the coin it
 *   holds.
 * Paper runner positions reserve nothing: they never touch the venue.
 *
 * Network, venue and database access are injected (runner-hl.ts wires the
 * real ones) so the cycle is testable with fakes.
 */

import { promises as fs } from "node:fs";
import { dirname } from "node:path";
import { underlyingOf } from "./engine-symbol";
import type { TraderRunnerConfig } from "./config";
import {
  breakoutSignal,
  catastropheHit,
  closedBars,
  computeRunnerIndicators,
  initialTrail,
  latestClosedBarStart,
  pyramidAdd,
  ratchetTrail,
  runnerPnlUsd,
  sizeRunnerEntry,
  trailExitOnClose,
  RUNNER_WARMUP_BARS,
  type RunnerBar,
  type RunnerSide,
  type TrailState,
} from "./runner-strategy";

export const RUNNER_SIGNAL_SOURCE = "runner";
const RUNNER_ID_PREFIX = "runner:";
/** Bars requested per fetch: warmup + EMA200 settling. */
const RUNNER_FETCH_BARS = 500;
/** Taker fee per side used for paper PnL (HL base tier). */
const RUNNER_PAPER_FEE_RATE = 0.00045;
const MAX_EVENTS = 300;
const MAX_CLOSED = 200;
const VENUE_MISSES_BEFORE_CLOSE = 2;

/* ─────────────────────────────── types ─────────────────────────────── */

export interface RunnerPosition {
  id: string;
  signalSource: typeof RUNNER_SIGNAL_SOURCE;
  symbol: string;
  side: RunnerSide;
  /** true = paper (never sent to the venue) */
  paper: boolean;
  openedAt: number;
  /** size-weighted average entry */
  entryPrice: number;
  /** coins */
  size: number;
  notionalUsd: number;
  unitNotionalUsd: number;
  leverage: number;
  atrAtEntry: number;
  peak: number;
  stop: number;
  catastropheStop: number;
  adds: number;
  lastFill: number;
  /** open time of the last closed bar folded into the trail */
  lastBarTime: number;
  entryReason: string;
  feesUsd: number;
  cloid?: string;
}

export interface RunnerClosedTrade extends RunnerPosition {
  closedAt: number;
  exitPrice: number;
  exitReason: RunnerExitReason;
  pnlUsd: number;
  detail: string;
}

export type RunnerExitReason = "trail" | "channel" | "catastrophe" | "venue-closed";

interface RunnerSlot {
  symbol: string;
  /** open time of the last closed 4h bar this slot processed */
  lastBarTime: number | null;
  position: RunnerPosition | null;
  /** set while a live entry order is in flight; cleared on fill or failure */
  pendingSince: number | null;
}

type RunnerEventKind = "entry" | "add" | "trail" | "exit" | "skip" | "error" | "adopt";

interface RunnerEvent {
  at: number;
  symbol: string;
  kind: RunnerEventKind;
  paper: boolean;
  price?: number;
  stop?: number;
  pnlUsd?: number;
  detail: string;
}

interface RunnerStateFile {
  version: 1;
  slots: Record<string, RunnerSlot>;
  closed: RunnerClosedTrade[];
  events: RunnerEvent[];
}

interface RunnerSymbolReport {
  symbol: string;
  action: "none" | "entry" | "add" | "trail" | "exit" | "skip" | "error";
  detail: string;
}

export interface RunnerCycleReport {
  enabled: boolean;
  paper: boolean;
  symbols: RunnerSymbolReport[];
  open: Array<Pick<RunnerPosition, "id" | "symbol" | "side" | "paper" | "entryPrice" | "size" | "notionalUsd" | "stop" | "catastropheStop" | "peak" | "adds">>;
  errors: string[];
}

export interface RunnerMarketPort {
  /** 4h candles, oldest first; may include the still-forming bar */
  fetchBars(symbol: string, count: number): Promise<RunnerBar[]>;
  midPrice(symbol: string): Promise<number | null>;
}

export interface RunnerFill {
  price: number;
  size: number;
  notionalUsd: number;
  cloid?: string;
  closedPnlUsd?: number;
}

export interface RunnerVenuePosition {
  side: RunnerSide;
  size: number;
  entryPrice: number;
}

export interface RunnerExecutor {
  readonly paper: boolean;
  /** venue position on this coin; null = flat; "unknown" = snapshot failed */
  venuePosition(symbol: string): Promise<RunnerVenuePosition | null | "unknown">;
  open(symbol: string, side: RunnerSide, notionalUsd: number, leverage: number): Promise<RunnerFill>;
  close(symbol: string, side: RunnerSide, size: number): Promise<RunnerFill>;
}

/** Records LIVE runner trades (pooter.trade_decisions). Never called for paper. */
export interface RunnerJournal {
  open(position: RunnerPosition): Promise<void>;
  close(trade: RunnerClosedTrade): Promise<void>;
}

/* ───────────────────────── reservations / guards ───────────────────────── */

let reservedUnderlyings = new Set<string>();

export function isRunnerReserved(symbol: string | null | undefined): boolean {
  if (!symbol) return false;
  return reservedUnderlyings.has(underlyingOf(symbol));
}

/** Test hook. */
export function __setRunnerReservationsForTest(symbols: string[]): void {
  reservedUnderlyings = new Set(symbols.map((s) => underlyingOf(s)));
}

/** A position record that belongs to the runner (by tag or id prefix). */
function isRunnerPosition(p: { id?: string | null; signalSource?: string | null }): boolean {
  return (p.id ?? "").startsWith(RUNNER_ID_PREFIX) || p.signalSource === RUNNER_SIGNAL_SOURCE;
}

/**
 * The one predicate every normal-engine path uses to keep its hands off:
 * true for runner-tagged records and for any position on a coin a live
 * runner has reserved.
 */
export function isRunnerManaged(
  p: { id?: string | null; signalSource?: string | null; marketSymbol?: string | null },
  reserved: ReadonlySet<string> = reservedUnderlyings,
): boolean {
  if (isRunnerPosition(p)) return true;
  return !!p.marketSymbol && reserved.has(underlyingOf(p.marketSymbol));
}

/**
 * Coins a live runner holds or is opening. If the state could not be read
 * and the runner may be live, every runner symbol is reserved.
 */
export function computeRunnerReservations(
  state: RunnerStateFile,
  loadOk: boolean,
  config: Pick<TraderRunnerConfig, "dryRun" | "symbols">,
): Set<string> {
  const next = new Set<string>();
  if (!loadOk && !config.dryRun) {
    for (const sym of config.symbols) next.add(underlyingOf(sym));
  }
  for (const slot of Object.values(state.slots)) {
    if ((slot.position && !slot.position.paper) || slot.pendingSince) next.add(underlyingOf(slot.symbol));
  }
  return next;
}

/**
 * Load reservations before any other system (the scalper at worker start)
 * looks at HL positions. A TrendRunner keeps them current afterwards.
 */
export async function primeRunnerReservations(
  config: TraderRunnerConfig,
  store: RunnerStateStore = new FileOrRedisRunnerStore(config.storePath),
): Promise<ReadonlySet<string>> {
  if (!config.enabled) return reservedUnderlyings;
  const { state, ok } = await store.load();
  for (const sym of computeRunnerReservations(state, ok, config)) reservedUnderlyings.add(sym);
  return reservedUnderlyings;
}

/* ─────────────────────────────── store ─────────────────────────────── */

export function emptyRunnerState(): RunnerStateFile {
  return { version: 1, slots: {}, closed: [], events: [] };
}

interface RunnerStateStore {
  /** ok=false means the state could not be read (NOT "no state yet") */
  load(): Promise<{ state: RunnerStateFile; ok: boolean }>;
  save(state: RunnerStateFile): Promise<void>;
}

function redisKeyFor(path: string): string {
  const base = path.split("/").pop() ?? "runner";
  return `pooter:${base.replace(/\.json$/i, "").replace(/^pooter-trader-/, "")}`;
}

/** Upstash REST (same env as the position store), filesystem fallback. */
export class FileOrRedisRunnerStore implements RunnerStateStore {
  private readonly key: string;
  constructor(private readonly path: string) {
    this.key = redisKeyFor(path);
  }

  private get redis(): { url: string; token: string } | null {
    const url = process.env.UPSTASH_REDIS_REST_URL ?? "";
    const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? "";
    return url && token ? { url, token } : null;
  }

  async load(): Promise<{ state: RunnerStateFile; ok: boolean }> {
    const redis = this.redis;
    if (redis) {
      try {
        const res = await fetch(`${redis.url}/get/${this.key}`, {
          headers: { Authorization: `Bearer ${redis.token}` },
          cache: "no-store",
        });
        if (!res.ok) return { state: emptyRunnerState(), ok: false };
        const body = (await res.json()) as { result?: string | null };
        if (!body.result) return { state: emptyRunnerState(), ok: true };
        return { state: normalizeState(JSON.parse(body.result)), ok: true };
      } catch {
        return { state: emptyRunnerState(), ok: false };
      }
    }
    try {
      const raw = await fs.readFile(this.path, "utf-8");
      return { state: normalizeState(JSON.parse(raw)), ok: true };
    } catch (err) {
      const missing = (err as NodeJS.ErrnoException)?.code === "ENOENT";
      return { state: emptyRunnerState(), ok: missing };
    }
  }

  async save(state: RunnerStateFile): Promise<void> {
    const payload = JSON.stringify(state);
    const redis = this.redis;
    if (redis) {
      const res = await fetch(redis.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${redis.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(["SET", this.key, payload]),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`runner state save failed: redis ${res.status}`);
      return;
    }
    await fs.mkdir(dirname(this.path), { recursive: true });
    await fs.writeFile(this.path, payload, "utf-8");
  }
}

export class MemoryRunnerStore implements RunnerStateStore {
  state: RunnerStateFile = emptyRunnerState();
  failLoad = false;
  async load() {
    return { state: JSON.parse(JSON.stringify(this.state)) as RunnerStateFile, ok: !this.failLoad };
  }
  async save(state: RunnerStateFile) {
    this.state = JSON.parse(JSON.stringify(state)) as RunnerStateFile;
  }
}

function normalizeState(raw: unknown): RunnerStateFile {
  const s = (raw ?? {}) as Partial<RunnerStateFile>;
  return {
    version: 1,
    slots: s.slots && typeof s.slots === "object" ? s.slots : {},
    closed: Array.isArray(s.closed) ? s.closed : [],
    events: Array.isArray(s.events) ? s.events : [],
  };
}

/* ─────────────────────────────── runner ─────────────────────────────── */

interface TrendRunnerDeps {
  market: RunnerMarketPort;
  paperExecutor: RunnerExecutor;
  /** null when the normal trader is in dry-run: live entries impossible */
  liveExecutor: RunnerExecutor | null;
  store: RunnerStateStore;
  journal?: RunnerJournal | null;
  /** leverage clamp (genericOrderLeverage), fed the catastrophe-stop distance */
  clampLeverage: (symbol: string, requested: number, stopPricePct: number) => Promise<number> | number;
  now?: () => number;
  log?: (msg: string) => void;
}

export class TrendRunner {
  private state: RunnerStateFile = emptyRunnerState();
  private loaded = false;
  private loadOk = false;
  private venueMisses = new Map<string, number>();
  private readonly now: () => number;
  private readonly log: (msg: string) => void;

  constructor(
    private readonly config: TraderRunnerConfig,
    private readonly deps: TrendRunnerDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((m) => console.log(m));
  }

  /** New entries go live only when asked for AND a live executor exists. */
  get paperMode(): boolean {
    return this.config.dryRun || !this.deps.liveExecutor;
  }

  getState(): RunnerStateFile {
    return this.state;
  }

  /** Load state; safe to call repeatedly (retries until a load succeeds). */
  async init(): Promise<void> {
    if (this.loaded && this.loadOk) return;
    const { state, ok } = await this.deps.store.load();
    this.loaded = true;
    this.loadOk = ok;
    if (ok) this.state = state;
    else this.log(`[runner] state load FAILED — reserving all runner symbols until it succeeds`);
    this.refreshReservations();
  }

  /**
   * Live runner coins (and in-flight entries) are reserved. If the state
   * could not be read and the runner might be live, reserve every runner
   * symbol: better to pause the engine on BTC than let it manage a runner
   * position it does not understand.
   */
  private refreshReservations(): void {
    reservedUnderlyings = computeRunnerReservations(this.state, this.loadOk, this.config);
  }

  private executorFor(paper: boolean): RunnerExecutor | null {
    return paper ? this.deps.paperExecutor : this.deps.liveExecutor;
  }

  private event(e: Omit<RunnerEvent, "at">): void {
    const full: RunnerEvent = { at: this.now(), ...e };
    this.state.events.push(full);
    if (this.state.events.length > MAX_EVENTS) this.state.events.splice(0, this.state.events.length - MAX_EVENTS);
    const px = e.price != null ? ` @ ${e.price.toFixed(2)}` : "";
    const stop = e.stop != null ? ` stop=${e.stop.toFixed(2)}` : "";
    const pnl = e.pnlUsd != null ? ` pnl=$${e.pnlUsd.toFixed(2)}` : "";
    this.log(`[runner]${e.paper ? "[paper]" : "[LIVE]"} ${e.symbol} ${e.kind}${px}${stop}${pnl} — ${e.detail}`);
  }

  private async persist(): Promise<void> {
    this.refreshReservations();
    await this.deps.store.save(this.state);
  }

  /**
   * One pass over every runner symbol. Never throws: errors are reported and
   * the normal trader cycle carries on.
   */
  async runCycle(opts: { liveReady: boolean } = { liveReady: true }): Promise<RunnerCycleReport> {
    const report: RunnerCycleReport = {
      enabled: this.config.enabled,
      paper: this.paperMode,
      symbols: [],
      open: [],
      errors: [],
    };
    if (!this.config.enabled) return report;
    try {
      await this.init();
    } catch (err) {
      report.errors.push(`init:${err instanceof Error ? err.message : String(err)}`);
      return report;
    }
    if (!this.loadOk) {
      report.errors.push("state-load-failed");
      return report;
    }
    if (!this.config.dryRun && !this.deps.liveExecutor) {
      report.errors.push("live-requested-but-trader-dry-run:paper-only");
    }

    for (const symbol of this.config.symbols) {
      let symReport: RunnerSymbolReport;
      try {
        symReport = await this.stepSymbol(symbol, opts.liveReady);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        symReport = { symbol, action: "error", detail: msg };
        report.errors.push(`${symbol}:${msg}`);
        this.event({ symbol, kind: "error", paper: this.paperMode, detail: msg });
      }
      report.symbols.push(symReport);
      try {
        await this.persist();
      } catch (err) {
        report.errors.push(`persist:${err instanceof Error ? err.message : String(err)}`);
      }
    }

    for (const slot of Object.values(this.state.slots)) {
      const p = slot.position;
      if (!p) continue;
      report.open.push({
        id: p.id,
        symbol: p.symbol,
        side: p.side,
        paper: p.paper,
        entryPrice: p.entryPrice,
        size: p.size,
        notionalUsd: p.notionalUsd,
        stop: p.stop,
        catastropheStop: p.catastropheStop,
        peak: p.peak,
        adds: p.adds,
      });
    }
    return report;
  }

  private slotFor(symbol: string): RunnerSlot {
    const existing = this.state.slots[symbol];
    if (existing) return existing;
    const slot: RunnerSlot = { symbol, lastBarTime: null, position: null, pendingSince: null };
    this.state.slots[symbol] = slot;
    return slot;
  }

  private async stepSymbol(symbol: string, liveReady: boolean): Promise<RunnerSymbolReport> {
    const slot = this.slotFor(symbol);
    const now = this.now();

    // 1. Live reconciliation: the runner owns its coin's venue position.
    const reconciled = await this.reconcileLive(slot);
    if (reconciled) return reconciled;

    // 2. Hard catastrophe stop on the live price, every cycle.
    if (slot.position) {
      const mid = await this.deps.market.midPrice(symbol);
      if (mid && catastropheHit(slot.position, mid)) {
        await this.exit(slot, mid, "catastrophe", `live price ${mid.toFixed(2)} through catastrophe stop ${slot.position.catastropheStop.toFixed(2)}`);
        return { symbol, action: "exit", detail: "catastrophe" };
      }
    }

    // 3. Cheap path: nothing to do until a new 4h bar has closed.
    const latest = latestClosedBarStart(now);
    if (slot.lastBarTime !== null && slot.lastBarTime >= latest) {
      return { symbol, action: "none", detail: "no new 4h bar" };
    }

    const bars = closedBars(await this.deps.market.fetchBars(symbol, RUNNER_FETCH_BARS), now);
    const last = bars[bars.length - 1];
    if (!last || last.t < latest) {
      // venue hasn't served the newest closed bar yet; retry next cycle
      return { symbol, action: "none", detail: "latest 4h bar not available yet" };
    }
    if (bars.length < RUNNER_WARMUP_BARS + 1) {
      slot.lastBarTime = last.t;
      return { symbol, action: "skip", detail: `warmup: ${bars.length} closed bars` };
    }
    const ind = computeRunnerIndicators(bars, this.config.channelExitBars);
    const lastIdx = bars.length - 1;

    // 4. Manage an open position across every bar closed since it was last updated.
    let action: RunnerSymbolReport["action"] = "none";
    let detail = "flat, no breakout";
    let exitedThisBar = false;
    if (slot.position) {
      const pos = slot.position;
      const startIdx = bars.findIndex((b) => b.t > pos.lastBarTime);
      detail = "holding";
      if (startIdx >= 0) {
        for (let i = startIdx; i <= lastIdx; i++) {
          const trail: TrailState = { side: pos.side, peak: pos.peak, stop: pos.stop, catastropheStop: pos.catastropheStop };
          const channel = pos.side === "long" ? ind.exitLo?.[i - 1] : ind.exitHi?.[i - 1];
          const hit = trailExitOnClose(trail, bars[i], channel ?? null);
          if (hit) {
            const mid = (await this.deps.market.midPrice(symbol)) ?? bars[lastIdx].c;
            await this.exit(
              slot,
              mid,
              hit,
              hit === "trail"
                ? `4h close ${bars[i].c.toFixed(2)} through trail ${pos.stop.toFixed(2)}`
                : `4h close ${bars[i].c.toFixed(2)} beyond ${this.config.channelExitBars}-bar channel ${channel?.toFixed(2)}`,
            );
            action = "exit";
            detail = hit;
            exitedThisBar = true;
            break;
          }
          const next = ratchetTrail(trail, bars[i], ind.atr[i], this.config.atrMult, this.config.catastropheAtr);
          const moved = next.stop !== pos.stop;
          pos.peak = next.peak;
          pos.stop = next.stop;
          pos.catastropheStop = next.catastropheStop;
          pos.lastBarTime = bars[i].t;
          if (moved) {
            action = "trail";
            detail = `trail → ${pos.stop.toFixed(2)}`;
            this.event({
              symbol,
              kind: "trail",
              paper: pos.paper,
              price: bars[i].c,
              stop: pos.stop,
              detail: `peak ${pos.peak.toFixed(2)}, ATR ${ind.atr[i].toFixed(2)}, catastrophe ${pos.catastropheStop.toFixed(2)}`,
            });
          }
        }
      }

      // 4b. Optional pyramid add on the newest bar.
      if (slot.position && this.config.pyramid) {
        const added = await this.maybeAdd(slot, bars[lastIdx], ind.atr[lastIdx]);
        if (added) {
          action = "add";
          detail = added;
        }
      }
    }

    // 5. Entry when flat (not on the bar that just closed a trade).
    if (!slot.position && !exitedThisBar) {
      const sig = breakoutSignal(bars, { allowShorts: this.config.allowShorts, indicators: ind });
      if (sig) {
        const res = await this.enter(slot, sig.side, sig.atr, sig.reason, last.t, liveReady);
        action = res.action;
        detail = res.detail;
      }
    }

    slot.lastBarTime = last.t;
    return { symbol, action, detail };
  }

  private async enter(
    slot: RunnerSlot,
    side: RunnerSide,
    atr: number,
    reason: string,
    barTime: number,
    liveReady: boolean,
  ): Promise<{ action: RunnerSymbolReport["action"]; detail: string }> {
    const symbol = slot.symbol;
    const paper = this.paperMode;
    const executor = this.executorFor(paper);
    if (!executor) return { action: "skip", detail: "no executor" };
    if (!(this.config.riskUsd > 0)) return { action: "skip", detail: "TRADER_RUNNER_RISK_USD is 0" };

    if (!paper) {
      if (!liveReady) {
        this.event({ symbol, kind: "skip", paper, detail: `breakout ${side} skipped: trader not live-ready` });
        return { action: "skip", detail: "trader not live-ready" };
      }
      const venue = await executor.venuePosition(symbol);
      if (venue === "unknown") return { action: "skip", detail: "venue snapshot unavailable" };
      if (venue) {
        // HL nets per coin: never stack onto an engine/scalper/manual position.
        this.event({ symbol, kind: "skip", paper, detail: `breakout ${side} skipped: venue already holds ${venue.side} ${venue.size} ${symbol} (not the runner's)` });
        return { action: "skip", detail: "coin busy on venue" };
      }
    }

    const price = await this.deps.market.midPrice(symbol);
    if (!price) return { action: "skip", detail: "no price" };
    const catastrophePct = ((this.config.atrMult + this.config.catastropheAtr) * atr) / price;
    const leverage = await this.deps.clampLeverage(
      symbol,
      Math.min(this.config.leverage, this.config.maxLeverage),
      catastrophePct,
    );
    const sizing = sizeRunnerEntry({
      price,
      atr,
      atrMult: this.config.atrMult,
      catastropheAtr: this.config.catastropheAtr,
      riskUsd: this.config.riskUsd,
      // without the pyramid, the first unit may use the whole cap
      maxNotionalUsd: this.config.maxNotionalUsd,
      requestedLeverage: leverage,
      clampLeverage: (req) => req,
    });
    if (!sizing) {
      this.event({ symbol, kind: "skip", paper, price, detail: `breakout ${side} skipped: size below venue minimum` });
      return { action: "skip", detail: "size below minimum" };
    }

    if (!paper) {
      slot.pendingSince = this.now();
      await this.persist(); // reserve the coin before the order goes out
    }
    // On a live failure pendingSince stays set: next cycle's reconcile adopts a
    // partial fill or clears the reservation if the venue is flat.
    const fill = await executor.open(symbol, side, sizing.notionalUsd, sizing.leverage);
    slot.pendingSince = null;

    const trail = initialTrail(side, fill.price, atr, this.config.atrMult, this.config.catastropheAtr);
    const openedAt = this.now();
    const position: RunnerPosition = {
      id: `${RUNNER_ID_PREFIX}${symbol}:${openedAt}`,
      signalSource: RUNNER_SIGNAL_SOURCE,
      symbol,
      side,
      paper,
      openedAt,
      entryPrice: fill.price,
      size: fill.size,
      notionalUsd: fill.notionalUsd,
      unitNotionalUsd: fill.notionalUsd,
      leverage: sizing.leverage,
      atrAtEntry: atr,
      peak: trail.peak,
      stop: trail.stop,
      catastropheStop: trail.catastropheStop,
      adds: 0,
      lastFill: fill.price,
      lastBarTime: barTime,
      entryReason: reason,
      feesUsd: paper ? fill.notionalUsd * RUNNER_PAPER_FEE_RATE : 0,
      cloid: fill.cloid,
    };
    slot.position = position;
    this.event({
      symbol,
      kind: "entry",
      paper,
      price: fill.price,
      stop: position.stop,
      detail: `${side} $${fill.notionalUsd.toFixed(2)} @${sizing.leverage}x (risk at trail ≈ $${(fill.notionalUsd * sizing.trailPct).toFixed(2)}, catastrophe ${position.catastropheStop.toFixed(2)}) — ${reason}`,
    });
    if (!paper && this.deps.journal) {
      await this.deps.journal.open(position).catch((err) =>
        this.log(`[runner] trade_decisions open write failed: ${err instanceof Error ? err.message : err}`),
      );
    }
    return { action: "entry", detail: `${side} ${fill.size} @ ${fill.price.toFixed(2)}` };
  }

  private async maybeAdd(slot: RunnerSlot, bar: RunnerBar, atr: number): Promise<string | null> {
    const pos = slot.position;
    if (!pos) return null;
    const decision = pyramidAdd({
      side: pos.side,
      close: bar.c,
      atr,
      lastFill: pos.lastFill,
      adds: pos.adds,
      currentStop: pos.stop,
      unitNotionalUsd: pos.unitNotionalUsd,
      totalNotionalUsd: pos.notionalUsd,
      maxNotionalUsd: this.config.maxNotionalUsd,
    });
    if (!decision) return null;
    const executor = this.executorFor(pos.paper);
    if (!executor) return null;
    const fill = await executor.open(pos.symbol, pos.side, decision.notionalUsd, pos.leverage);
    const size = pos.size + fill.size;
    pos.entryPrice = (pos.entryPrice * pos.size + fill.price * fill.size) / size;
    pos.size = size;
    pos.notionalUsd += fill.notionalUsd;
    pos.adds += 1;
    pos.lastFill = fill.price;
    pos.stop = decision.stop;
    const cat = pos.side === "long" ? decision.stop - this.config.catastropheAtr * atr : decision.stop + this.config.catastropheAtr * atr;
    pos.catastropheStop = pos.side === "long" ? Math.max(pos.catastropheStop, cat) : Math.min(pos.catastropheStop, cat);
    if (pos.paper) pos.feesUsd += fill.notionalUsd * RUNNER_PAPER_FEE_RATE;
    const detail = `add #${pos.adds} $${fill.notionalUsd.toFixed(2)}, total $${pos.notionalUsd.toFixed(2)}`;
    this.event({ symbol: pos.symbol, kind: "add", paper: pos.paper, price: fill.price, stop: pos.stop, detail });
    return detail;
  }

  private async exit(slot: RunnerSlot, price: number, reason: RunnerExitReason, detail: string): Promise<void> {
    const pos = slot.position;
    if (!pos) return;
    const executor = this.executorFor(pos.paper);
    let exitPrice = price;
    let pnlUsd: number;
    if (reason === "venue-closed") {
      pnlUsd = runnerPnlUsd(pos.side, pos.entryPrice, exitPrice, pos.size);
    } else {
      if (!executor) throw new Error(`no ${pos.paper ? "paper" : "live"} executor to close ${pos.symbol}`);
      const fill = await executor.close(pos.symbol, pos.side, pos.size);
      exitPrice = fill.price;
      if (pos.paper) pos.feesUsd += pos.size * fill.price * RUNNER_PAPER_FEE_RATE;
      pnlUsd = fill.closedPnlUsd ?? runnerPnlUsd(pos.side, pos.entryPrice, exitPrice, pos.size) - pos.feesUsd;
    }
    const closed: RunnerClosedTrade = { ...pos, closedAt: this.now(), exitPrice, exitReason: reason, pnlUsd, detail };
    this.state.closed.push(closed);
    if (this.state.closed.length > MAX_CLOSED) this.state.closed.splice(0, this.state.closed.length - MAX_CLOSED);
    slot.position = null;
    this.venueMisses.delete(slot.symbol);
    this.event({ symbol: pos.symbol, kind: "exit", paper: pos.paper, price: exitPrice, pnlUsd, detail: `${reason}: ${detail}` });
    if (!pos.paper && this.deps.journal) {
      await this.deps.journal.close(closed).catch((err) =>
        this.log(`[runner] trade_decisions close write failed: ${err instanceof Error ? err.message : err}`),
      );
    }
  }

  /**
   * Reconcile a LIVE slot with the venue: adopt a fill from an entry that
   * crashed mid-flight, and record positions that vanished (liquidation,
   * manual close). Returns a report when it changed something.
   */
  private async reconcileLive(slot: RunnerSlot): Promise<RunnerSymbolReport | null> {
    const pos = slot.position;
    const live = (pos && !pos.paper) || slot.pendingSince !== null;
    if (!live) return null;
    const executor = this.deps.liveExecutor;
    if (!executor) {
      const msg = "live runner position but trader is in dry-run: cannot manage it — coin stays reserved";
      this.event({ symbol: slot.symbol, kind: "error", paper: false, detail: msg });
      return { symbol: slot.symbol, action: "error", detail: msg };
    }
    const venue = await executor.venuePosition(slot.symbol);
    if (venue === "unknown") return null;

    if (!pos) {
      // An entry was in flight when the process died.
      slot.pendingSince = null;
      if (!venue) return { symbol: slot.symbol, action: "none", detail: "cleared stale pending entry" };
      const price = venue.entryPrice;
      const bars = closedBars(await this.deps.market.fetchBars(slot.symbol, RUNNER_FETCH_BARS), this.now());
      const atr = bars.length ? computeRunnerIndicators(bars).atr[bars.length - 1] : price * 0.015;
      const trail = initialTrail(venue.side, price, atr, this.config.atrMult, this.config.catastropheAtr);
      const openedAt = this.now();
      slot.position = {
        id: `${RUNNER_ID_PREFIX}${slot.symbol}:${openedAt}`,
        signalSource: RUNNER_SIGNAL_SOURCE,
        symbol: slot.symbol,
        side: venue.side,
        paper: false,
        openedAt,
        entryPrice: price,
        size: venue.size,
        notionalUsd: venue.size * price,
        unitNotionalUsd: venue.size * price,
        leverage: Math.min(this.config.leverage, this.config.maxLeverage),
        atrAtEntry: atr,
        peak: trail.peak,
        stop: trail.stop,
        catastropheStop: trail.catastropheStop,
        adds: 0,
        lastFill: price,
        lastBarTime: bars.length ? bars[bars.length - 1].t : latestClosedBarStart(this.now()),
        entryReason: "adopted after an interrupted runner entry",
        feesUsd: 0,
      };
      this.event({ symbol: slot.symbol, kind: "adopt", paper: false, price, stop: trail.stop, detail: "interrupted entry found filled on venue" });
      return { symbol: slot.symbol, action: "entry", detail: "adopted interrupted entry" };
    }

    if (!venue) {
      const misses = (this.venueMisses.get(slot.symbol) ?? 0) + 1;
      this.venueMisses.set(slot.symbol, misses);
      if (misses < VENUE_MISSES_BEFORE_CLOSE) return { symbol: slot.symbol, action: "none", detail: `missing on venue (miss ${misses})` };
      const mid = (await this.deps.market.midPrice(slot.symbol)) ?? pos.entryPrice;
      await this.exit(slot, mid, "venue-closed", "position no longer on Hyperliquid (liquidated or closed by hand)");
      return { symbol: slot.symbol, action: "exit", detail: "venue-closed" };
    }
    this.venueMisses.delete(slot.symbol);
    if (venue.side !== pos.side) {
      const msg = `venue holds ${venue.side} but runner is ${pos.side}: not touching it`;
      this.event({ symbol: slot.symbol, kind: "error", paper: false, detail: msg });
      return { symbol: slot.symbol, action: "error", detail: msg };
    }
    if (Math.abs(venue.size - pos.size) > pos.size * 0.001) {
      this.log(`[runner][LIVE] ${slot.symbol} size ${pos.size} → venue ${venue.size}`);
      pos.size = venue.size;
    }
    return null;
  }
}
