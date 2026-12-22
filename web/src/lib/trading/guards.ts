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
}

export const DEFAULT_GUARDS: Readonly<TraderGuards> = Object.freeze({
  exchangeStops: "off",
  stopSlippageBps: 1_000,
  cloidTags: false,
  leverageCap: null,
  liquidationCheck: false,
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
