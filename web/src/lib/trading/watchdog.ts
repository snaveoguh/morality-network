/**
 * watchdog.ts — notice when the trading worker is down.
 *
 * The worker writes a heartbeat after every trader cycle (heartbeat.ts). The
 * web service checks it, and so can anything outside Railway through
 * /api/trading/watchdog: when all of Railway stopped on 18 December, a check
 * inside Railway would have stopped with it.
 *
 * Loaded at web server start, so it must not import the exchange client.
 */

import { sendTraderAlert, type AlertSink } from "./alerts";
import { postgresRiskStore, type RiskStore } from "./risk-store";

export const HEARTBEAT_STALE_MS = 10 * 60_000;
const REPEAT_ALERT_MS = 6 * 60 * 60_000;
/** An account silent for this long was retired, not interrupted. */
const RETIRED_MS = 7 * 24 * 60 * 60_000;

export interface WatchdogDeps {
  store?: RiskStore;
  alert?: AlertSink;
  now?: () => number;
}

interface HeartbeatStatus {
  accountKey: string;
  ageMs: number;
  stale: boolean;
}

export const duration = (ms: number) =>
  ms < 5_400_000 ? `${Math.round(ms / 60_000)} minutes` : `${(ms / 3_600_000).toFixed(1)} hours`;

export async function checkHeartbeats(deps: WatchdogDeps = {}): Promise<HeartbeatStatus[]> {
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
