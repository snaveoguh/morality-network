/**
 * risk-store.ts — halt, equity baseline, heartbeat and close-all state in
 * Postgres (migration 021), so a restart or redeploy does not clear them.
 *
 * Every method throws when the database is unavailable. Callers that gate
 * entries must treat that as "not allowed".
 */

import { sql } from "../db";
import type { PortFill } from "./hl-port";

export type HaltKind = "daily-loss" | "drawdown" | "manual" | "close-all";
export type CloseAllStatus = "requested" | "running" | "done" | "failed" | "expired";

export interface RiskState {
  accountKey: string;
  halted: boolean;
  haltKind: HaltKind | null;
  haltReason: string | null;
  haltedAt: Date | null;
  nav: number | null;
  peakNav: number | null;
  dayStartNav: number | null;
  navDay: string | null;
  lastEquityUsd: number | null;
  checkpointMs: number | null;
  /** The last reading showed an unexplained gain that is not applied yet. */
  pendingGain: boolean;
  /** Start the loss counters again at the next reading (set by resume). */
  rebaseline: boolean;
  breakerPauseUntilMs: number | null;
  breakerServedAtMs: number | null;
  heartbeatAt: Date | null;
  downtimeAlertedAt: Date | null;
  closeAllStatus: CloseAllStatus | null;
  closeAllRequestedAt: Date | null;
  closeAllClaimedAt: Date | null;
  closeAllDetail: string | null;
}

export type RiskPatch = Partial<Omit<RiskState, "accountKey">>;

export interface RiskStore {
  load(accountKey: string): Promise<RiskState | null>;
  list(): Promise<RiskState[]>;
  /** Writes only the given fields, so the web and the worker do not overwrite each other. */
  patch(accountKey: string, patch: RiskPatch): Promise<void>;
  /**
   * Take a pending close-all. Only one process gets `true`. A claim that is
   * older than `reclaimBefore` belonged to a worker that died and can be taken again.
   */
  claimCloseAll(accountKey: string, now: Date, reclaimBefore: Date): Promise<boolean>;
  /** True for the one caller that should send the alert. */
  claimDowntimeAlert(accountKey: string, now: Date, repeatBefore: Date): Promise<boolean>;
  /** Insert fills, ignoring known ones; returns the new ones. */
  insertFills(accountKey: string, fills: PortFill[]): Promise<PortFill[]>;
  latestFillMs(accountKey: string): Promise<number | null>;
}

const COLUMNS: Record<keyof Omit<RiskState, "accountKey">, string> = {
  halted: "halted",
  haltKind: "halt_kind",
  haltReason: "halt_reason",
  haltedAt: "halted_at",
  nav: "nav",
  peakNav: "peak_nav",
  dayStartNav: "day_start_nav",
  navDay: "nav_day",
  lastEquityUsd: "last_equity_usd",
  checkpointMs: "checkpoint_ms",
  pendingGain: "pending_gain",
  rebaseline: "rebaseline",
  breakerPauseUntilMs: "breaker_pause_until_ms",
  breakerServedAtMs: "breaker_served_at_ms",
  heartbeatAt: "heartbeat_at",
  downtimeAlertedAt: "downtime_alerted_at",
  closeAllStatus: "close_all_status",
  closeAllRequestedAt: "close_all_requested_at",
  closeAllClaimedAt: "close_all_claimed_at",
  closeAllDetail: "close_all_detail",
};

function toState(row: Record<string, unknown>): RiskState {
  const state: Record<string, unknown> = { accountKey: row.account_key };
  for (const [field, column] of Object.entries(COLUMNS)) state[field] = row[column] ?? null;
  return state as unknown as RiskState;
}

export const postgresRiskStore: RiskStore = {
  async load(accountKey) {
    const rows = await sql`SELECT * FROM pooter.trader_risk_state WHERE account_key = ${accountKey}`;
    return rows[0] ? toState(rows[0]) : null;
  },

  async list() {
    const rows = await sql`SELECT * FROM pooter.trader_risk_state ORDER BY account_key`;
    return rows.map(toState);
  },

  async patch(accountKey, patch) {
    type Row = Record<string, string | number | boolean | Date | null>;
    const row: Row = {};
    for (const [field, value] of Object.entries(patch)) {
      if (value !== undefined) row[COLUMNS[field as keyof typeof COLUMNS]] = value;
    }
    const columns = Object.keys(row);
    if (columns.length === 0) return;
    const insert: Row = { account_key: accountKey, ...row };
    await sql`
      INSERT INTO pooter.trader_risk_state ${sql(insert, ...Object.keys(insert))}
      ON CONFLICT (account_key) DO UPDATE SET ${sql(row, ...columns)}, updated_at = NOW()
    `;
  },

  async claimCloseAll(accountKey, now, reclaimBefore) {
    const rows = await sql`
      UPDATE pooter.trader_risk_state
      SET close_all_status = 'running', close_all_claimed_at = ${now}, updated_at = NOW()
      WHERE account_key = ${accountKey}
        AND (close_all_status = 'requested'
             OR (close_all_status = 'running' AND close_all_claimed_at < ${reclaimBefore}))
      RETURNING account_key
    `;
    return rows.length > 0;
  },

  async claimDowntimeAlert(accountKey, now, repeatBefore) {
    const rows = await sql`
      UPDATE pooter.trader_risk_state
      SET downtime_alerted_at = ${now}
      WHERE account_key = ${accountKey}
        AND (downtime_alerted_at IS NULL
             OR downtime_alerted_at < heartbeat_at
             OR downtime_alerted_at < ${repeatBefore})
      RETURNING account_key
    `;
    return rows.length > 0;
  },

  async insertFills(accountKey, fills) {
    if (fills.length === 0) return [];
    const rows = fills.map((fill) => ({
      account_key: accountKey,
      tid: fill.tid,
      oid: fill.oid,
      cloid: fill.cloid,
      symbol: fill.symbol,
      side: fill.isBuy ? "buy" : "sell",
      px: fill.px,
      size: fill.size,
      liquidity: fill.taker ? "taker" : "maker",
      fee: fill.fee,
      fee_token: fill.feeToken,
      closed_pnl: fill.closedPnl,
      dir: fill.dir,
      liquidated: fill.liquidated,
      filled_at: new Date(fill.time),
    }));
    const inserted = await sql<Array<{ tid: string }>>`
      INSERT INTO pooter.hl_fills ${sql(rows)}
      ON CONFLICT (account_key, tid) DO NOTHING
      RETURNING tid
    `;
    const fresh = new Set(inserted.map((row) => Number(row.tid)));
    return fills.filter((fill) => fresh.has(fill.tid));
  },

  async latestFillMs(accountKey) {
    const rows = await sql<Array<{ latest: Date | null }>>`
      SELECT MAX(filled_at) AS latest FROM pooter.hl_fills WHERE account_key = ${accountKey}
    `;
    return rows[0]?.latest ? rows[0].latest.getTime() : null;
  },
};
