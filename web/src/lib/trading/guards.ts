/**
 * guards.ts — Phase 1 safety flags (docs/trading-review/PHASE1_ROLLOUT.md).
 *
 * Every flag defaults to the behaviour that existed before it, so a merge
 * alone changes nothing live. A value that is set but not understood keeps the
 * default and warns: a typo must never look like a protection that is on.
 */

/**
 * The most leverage any agent may use once TRADER_LEVERAGE_CAP_ENABLED is on.
 * TRADER_LEVERAGE_CAP can lower it; nothing in the environment can raise it.
 */
export const HARD_MAX_LEVERAGE = 5;

export type ExchangeStopsMode = "off" | "observe" | "on";

export interface TraderGuards {
  /**
   * TRADER_EXCHANGE_STOPS. `observe` reads the exchange and logs what `on`
   * would do, without sending any order. `on` also makes the software stop
   * apply during the minimum-hold period.
   */
  exchangeStops: ExchangeStopsMode;
  /** TRADER_STOP_SLIPPAGE_BPS — worst fill accepted once a stop triggers. */
  stopSlippageBps: number;
  /** TRADER_CLOID_TAGS — tag entry orders with a recognisable client order ID. */
  cloidTags: boolean;
  /** Leverage ceiling, or null while TRADER_LEVERAGE_CAP_ENABLED is off. */
  leverageCap: number | null;
  /** TRADER_LIQ_CHECK_ENABLED — liquidation must be at least twice as far as the stop. */
  liquidationCheck: boolean;
  /** TRADER_KILL_SWITCH_ENABLED — persisted loss limits, halts and close-all. */
  killSwitch: boolean;
  /** TRADER_DAILY_LOSS_LIMIT_PCT — fraction of equity lost since the UTC day began. */
  dailyLossLimitPct: number;
  /** TRADER_MAX_DRAWDOWN_PCT — fraction of equity lost since the peak. */
  maxDrawdownPct: number;
  /** TRADER_WATCHDOG_ENABLED — worker heartbeat, and downtime alerts from the web service. */
  watchdog: boolean;
  /** TRADER_ENTRY_MODE — `maker` rests a post-only order before considering a market order. */
  entryMode: "taker" | "maker";
  /** TRADER_MAKER_TIMEOUT_MS — how long the post-only order may rest. */
  makerTimeoutMs: number;
  /** TRADER_MAKER_FALLBACK — what to do with the unfilled part after the timeout. */
  makerFallback: "market" | "skip";
  /** TRADER_RECORD_FILLS — store every fill with maker/taker in pooter.hl_fills. */
  recordFills: boolean;
  /** TRADER_SIZING_FIXES_ENABLED — Kelly gets the stop as a price distance; conviction obeys the caps. */
  sizingFixes: boolean;
}

export const DEFAULT_GUARDS: Readonly<TraderGuards> = Object.freeze({
  exchangeStops: "off",
  stopSlippageBps: 1_000,
  cloidTags: false,
  leverageCap: null,
  liquidationCheck: false,
  killSwitch: false,
  dailyLossLimitPct: 0.03,
  maxDrawdownPct: 0.15,
  watchdog: false,
  entryMode: "taker",
  makerTimeoutMs: 45_000,
  makerFallback: "skip",
  recordFills: false,
  sizingFixes: false,
});

type Env = Record<string, string | undefined>;

const warned = new Set<string>();
function warnInvalid(key: string, fallback: unknown): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[guards] ${key} has an unrecognised value; using the default (${String(fallback)})`);
}

function readBool(env: Env, key: string, fallback: boolean): boolean {
  const raw = env[key]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  warnInvalid(key, fallback);
  return fallback;
}

function readNumber(env: Env, key: string, fallback: number, isValid: (value: number) => boolean): number {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && isValid(parsed)) return parsed;
  warnInvalid(key, fallback);
  return fallback;
}

function readChoice<T extends string>(env: Env, key: string, choices: readonly T[], fallback: T): T {
  const raw = env[key]?.trim().toLowerCase();
  if (!raw) return fallback;
  const match = choices.find((choice) => choice === raw);
  if (match) return match;
  warnInvalid(key, fallback);
  return fallback;
}

function readStopsMode(env: Env): ExchangeStopsMode {
  const raw = env.TRADER_EXCHANGE_STOPS?.trim().toLowerCase();
  if (raw === "observe") return "observe";
  return readBool(raw ? env : {}, "TRADER_EXCHANGE_STOPS", false) ? "on" : "off";
}

export function readGuards(env: Env = process.env): TraderGuards {
  return {
    exchangeStops: readStopsMode(env),
    stopSlippageBps: readNumber(
      env,
      "TRADER_STOP_SLIPPAGE_BPS",
      DEFAULT_GUARDS.stopSlippageBps,
      (v) => v >= 50 && v <= 5_000,
    ),
    cloidTags: readBool(env, "TRADER_CLOID_TAGS", DEFAULT_GUARDS.cloidTags),
    leverageCap: readBool(env, "TRADER_LEVERAGE_CAP_ENABLED", false)
      ? Math.floor(readNumber(env, "TRADER_LEVERAGE_CAP", HARD_MAX_LEVERAGE, (v) => v >= 1 && v <= HARD_MAX_LEVERAGE))
      : null,
    liquidationCheck: readBool(env, "TRADER_LIQ_CHECK_ENABLED", DEFAULT_GUARDS.liquidationCheck),
    killSwitch: readBool(env, "TRADER_KILL_SWITCH_ENABLED", DEFAULT_GUARDS.killSwitch),
    // Fractions: 3 instead of 0.03 would switch the limit off, so it is refused.
    dailyLossLimitPct: readNumber(env, "TRADER_DAILY_LOSS_LIMIT_PCT", DEFAULT_GUARDS.dailyLossLimitPct, (v) => v > 0 && v < 1),
    maxDrawdownPct: readNumber(env, "TRADER_MAX_DRAWDOWN_PCT", DEFAULT_GUARDS.maxDrawdownPct, (v) => v > 0 && v < 1),
    watchdog: readBool(env, "TRADER_WATCHDOG_ENABLED", DEFAULT_GUARDS.watchdog),
    entryMode: readChoice(env, "TRADER_ENTRY_MODE", ["taker", "maker"], DEFAULT_GUARDS.entryMode),
    // Entries wait one after another inside a 120 s cycle, so the wait is bounded.
    makerTimeoutMs: readNumber(env, "TRADER_MAKER_TIMEOUT_MS", DEFAULT_GUARDS.makerTimeoutMs, (v) => v >= 1_000 && v <= 120_000),
    makerFallback: readChoice(env, "TRADER_MAKER_FALLBACK", ["market", "skip"], DEFAULT_GUARDS.makerFallback),
    recordFills: readBool(env, "TRADER_RECORD_FILLS", DEFAULT_GUARDS.recordFills),
    sizingFixes: readBool(env, "TRADER_SIZING_FIXES_ENABLED", DEFAULT_GUARDS.sizingFixes),
  };
}

/** Apply the leverage cap; returns the value unchanged while the cap is off. */
export function capLeverage(leverage: number, guards: Pick<TraderGuards, "leverageCap">): number {
  return guards.leverageCap === null ? leverage : Math.min(leverage, guards.leverageCap);
}

/** Guards for a config; a config built without them behaves as if every flag is off. */
export function guardsOf(config: { guards?: TraderGuards }): TraderGuards {
  return config.guards ?? DEFAULT_GUARDS;
}
