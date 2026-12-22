import type { PortFill } from "../../trading/hl-port";
import type { RiskPatch, RiskState, RiskStore } from "../../trading/risk-store";

const EMPTY: Omit<RiskState, "accountKey"> = {
  halted: false, haltKind: null, haltReason: null, haltedAt: null,
  nav: null, peakNav: null, dayStartNav: null, navDay: null, lastEquityUsd: null, checkpointMs: null,
  pendingGain: false, rebaseline: false, breakerPauseUntilMs: null, breakerServedAtMs: null,
  heartbeatAt: null, downtimeAlertedAt: null,
  closeAllStatus: null, closeAllRequestedAt: null, closeAllClaimedAt: null, closeAllDetail: null,
};

/** Stands in for Postgres: outlives the engine, so tests can "restart" the worker. */
export class MemoryRiskStore implements RiskStore {
  rows = new Map<string, RiskState>();
  fills = new Map<number, PortFill>();
  down = false;

  private guard(): void {
    if (this.down) throw new Error("database down");
  }
  async load(key: string) {
    this.guard();
    const row = this.rows.get(key);
    return row ? { ...row } : null;
  }
  async list() {
    this.guard();
    return [...this.rows.values()];
  }
  async patch(key: string, patch: RiskPatch) {
    this.guard();
    this.rows.set(key, { ...EMPTY, accountKey: key, ...this.rows.get(key), ...patch });
  }
  async claimCloseAll(key: string, now: Date, reclaimBefore: Date) {
    this.guard();
    const row = this.rows.get(key);
    const free = row?.closeAllStatus === "requested" || (row?.closeAllStatus === "running" && row.closeAllClaimedAt! < reclaimBefore);
    if (free) await this.patch(key, { closeAllStatus: "running", closeAllClaimedAt: now });
    return free;
  }
  async claimDowntimeAlert(key: string, now: Date, repeatBefore: Date) {
    this.guard();
    const row = this.rows.get(key)!;
    const last = row.downtimeAlertedAt;
    if (last && last >= row.heartbeatAt! && last >= repeatBefore) return false;
    await this.patch(key, { downtimeAlertedAt: now });
    return true;
  }
  async insertFills(_key: string, fills: PortFill[]) {
    this.guard();
    const fresh = fills.filter((fill) => !this.fills.has(fill.tid));
    for (const fill of fresh) this.fills.set(fill.tid, fill);
    return fresh;
  }
  async latestFillMs() {
    this.guard();
    return this.fills.size ? Math.max(...[...this.fills.values()].map((fill) => fill.time)) : null;
  }
}
