/**
 * watchdog.ts — notice when the trading worker is down.
 *
 * The worker writes a heartbeat after every trader cycle. The web service
 * checks it, and so can anything outside Railway through
 * /api/trading/watchdog: when all of Railway stopped on 18 December, a check
 * inside Railway would have stopped with it.
 */

import { sendTraderAlert, type AlertSink } from "./alerts";
import { guardsOf } from "./guards";
import { riskAccountKey } from "./risk-guard";
import { postgresRiskStore, type RiskStore } from "./risk-store";
import type { TraderExecutionConfig } from "./types";

export const HEARTBEAT_STALE_MS = 10 * 60_000;
const REPEAT_ALERT_MS = 6 * 60 * 60_000;
/** An account silent for this long was retired, not interrupted. */
const RETIRED_MS = 7 * 24 * 60 * 60_000;

interface Deps {
  store?: RiskStore;
  alert?: AlertSink;
  now?: () => number;
}

export interface HeartbeatStatus {
  accountKey: string;
  ageMs: number;
  stale: boolean;
}

const duration = (ms: number) => (ms < 5_400_000 ? `${Math.round(ms / 60_000)} minutes` : `${(ms / 3_600_000).toFixed(1)} hours`);

/** Without an account or key the config holds a random throwaway address, which must not get a row. */
function enabled(config: TraderExecutionConfig): boolean {
  const guards = guardsOf(config);
  const knownAccount = config.hyperliquid.accountAddress || process.env.AGENT_PRIVATE_KEY || process.env.PRIVATE_KEY;
  return Boolean((guards.killSwitch || guards.watchdog) && knownAccount);
}

export async function recordHeartbeat(config: TraderExecutionConfig, deps: Deps = {}): Promise<void> {
  if (!enabled(config)) return;
  await (deps.store ?? postgresRiskStore).patch(riskAccountKey(config), {
    heartbeatAt: new Date((deps.now ?? Date.now)()),
  });
}

/** At worker start: say how long positions were unattended. */
export async function reportDowntime(config: TraderExecutionConfig, deps: Deps = {}): Promise<number | null> {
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

export async function checkHeartbeats(deps: Deps = {}): Promise<HeartbeatStatus[]> {
  const store = deps.store ?? postgresRiskStore;
  const now = (deps.now ?? Date.now)();
  const statuses: HeartbeatStatus[] = [];
  for (const state of await store.list()) {
    if (!state.heartbeatAt) continue;
    const ageMs = now - state.heartbeatAt.getTime();
    if (ageMs > RETIRED_MS) continue;
    const stale = ageMs > HEARTBEAT_STALE_MS;
    statuses.push({ accountKey: state.accountKey, ageMs, stale });
    if (!stale) continue;
    if (await store.claimDowntimeAlert(state.accountKey, new Date(now), new Date(now - REPEAT_ALERT_MS))) {
      await (deps.alert ?? sendTraderAlert)({
        kind: "worker-down",
        severity: "critical",
        title: `Trading worker has been silent for ${duration(ageMs)}`,
        detail: "Open positions are unattended, apart from stops on the exchange.",
        dedupeKey: `worker-down:${state.accountKey}:${now}`,
      });
    }
  }
  return statuses;
}
