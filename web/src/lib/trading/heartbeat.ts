/**
 * heartbeat.ts — the worker's side of the watchdog: say it is alive after every
 * trader cycle, and after a restart say how long it was not. watchdog.ts reads it.
 */

import { sendTraderAlert } from "./alerts";
import { guardsOf } from "./guards";
import { riskAccountKey } from "./risk-guard";
import { postgresRiskStore } from "./risk-store";
import type { TraderExecutionConfig } from "./types";
import { duration, HEARTBEAT_STALE_MS, type WatchdogDeps } from "./watchdog";


/** Without an account or key the config holds a random throwaway address, which must not get a row. */
function enabled(config: TraderExecutionConfig): boolean {
  const guards = guardsOf(config);
  const knownAccount = config.hyperliquid.accountAddress || process.env.AGENT_PRIVATE_KEY || process.env.PRIVATE_KEY;
  return Boolean((guards.killSwitch || guards.watchdog) && knownAccount);
}

export async function recordHeartbeat(config: TraderExecutionConfig, deps: WatchdogDeps = {}): Promise<void> {
  if (!enabled(config)) return;
  await (deps.store ?? postgresRiskStore).patch(riskAccountKey(config), {
    heartbeatAt: new Date((deps.now ?? Date.now)()),
  });
}

/** At worker start: say how long positions were unattended. */
export async function reportDowntime(config: TraderExecutionConfig, deps: WatchdogDeps = {}): Promise<number | null> {
  if (!enabled(config)) return null;
  const state = await (deps.store ?? postgresRiskStore).load(riskAccountKey(config));
  if (!state?.heartbeatAt) return null;
  const gap = (deps.now ?? Date.now)() - state.heartbeatAt.getTime();
  if (gap < HEARTBEAT_STALE_MS) return null;
  await (deps.alert ?? sendTraderAlert)({
    kind: "worker-down",
    severity: "critical",
    title: `Trading worker is back after ${duration(gap)}`,
    detail: "Positions were unattended for that time, apart from stops on the exchange.",
  });
  return gap;
}
