import type { AgentSnapshot } from "@/lib/agents/core/types";
import type { OperatorAuthState } from "@/lib/operator-auth";

/**
 * What a non-operator may see of the trading bot's own account: nothing.
 * Balance, wallet, PnL, win rate, fees, positions, trades and vault figures
 * are operator only (Hugo, 2026-12-29; reverses "viewing is public",
 * 2026-12-04). Market data and signals stay public and do not pass through
 * here.
 */

/** Responses that depend on who is asking must never sit in a shared cache. */
export const OPERATOR_VARYING_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
} as const;

/**
 * Reduced body for the metrics routes. Same top-level keys as the operator
 * response so existing callers degrade to "no data", plus `restricted` and a
 * reason so a page can offer sign-in versus switch-wallet.
 */
export function restrictedMetricsBody(auth: OperatorAuthState) {
  return {
    restricted: true as const,
    message: "The trading account is visible to the site operator only.",
    performance: null,
    parallel: [],
    vaultRails: [],
    vault: null,
    config: null,
    access: {
      operator: false,
      holder: false,
      fullAccess: false,
      via: null,
      accountMatched: false,
      reason: auth.address ? ("not-operator" as const) : ("signin" as const),
      address: auth.address,
    },
  };
}

const TRADING_AGENT_IDS = new Set(["trader", "scalper"]);
// Other agents count trader feedback in their stats (the coordinator tracks
// the loss streak, for example).
const ACCOUNT_STAT_KEY =
  /pnl|profit|loss|win_?rate|balance|equity|deployed|position|circuitbreaker|tradepaused|^trader/i;

/** Agent status without the bot's account figures. */
export function publicAgentSnapshot<T extends Pick<AgentSnapshot, "id" | "stats" | "errors">>(
  agent: T,
): T {
  // Trader errors quote order sizes, balances and addresses.
  if (TRADING_AGENT_IDS.has(agent.id)) return { ...agent, stats: {}, errors: [] };
  return {
    ...agent,
    stats: Object.fromEntries(
      Object.entries(agent.stats ?? {}).filter(([key]) => !ACCOUNT_STAT_KEY.test(key)),
    ),
  };
}
