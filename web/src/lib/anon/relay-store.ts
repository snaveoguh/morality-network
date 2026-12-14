// Postgres side of the anonymous-comments relayer (migration 019).
// See docs/PRIVACY_SPEC.md §6: the queue holds only signed payloads, the
// counters only salted IP hashes.

import { sql } from "../db";
import {
  checkLimits,
  effectiveHandleDayLimit,
  utcDay,
  utcMinute,
  type LimitVerdict,
  type RateLimits,
} from "./rate-limit";
import type { RelayPayload } from "./typed-data";

const RELAY_LOCK_KEY = 7_201_019; // pg advisory lock id for the batch tick

export interface SpendState {
  spentWei: bigint;
  landed: number;
}

export interface SlowMode {
  extraPowBits: number;
  handlePerDay: number | null;
}

export async function getSpendState(nowMs: number): Promise<SpendState> {
  const rows = await sql<{ spent_wei: string; posts_landed: number }[]>`
    SELECT spent_wei::text AS spent_wei, posts_landed
    FROM pooter.relay_daily_spend WHERE day = ${utcDay(nowMs)}::date
  `;
  if (rows.length === 0) return { spentWei: BigInt(0), landed: 0 };
  return { spentWei: BigInt(rows[0].spent_wei), landed: rows[0].posts_landed };
}

export async function getSlowMode(entityHash: string): Promise<SlowMode> {
  const rows = await sql<{ extra_pow_bits: number; handle_per_day: number | null }[]>`
    SELECT extra_pow_bits, handle_per_day FROM pooter.relay_slow_mode
    WHERE entity_hash = ${entityHash.toLowerCase()}
  `;
  if (rows.length === 0) return { extraPowBits: 0, handlePerDay: null };
  return { extraPowBits: rows[0].extra_pow_bits, handlePerDay: rows[0].handle_per_day };
}

class LimitRejected extends Error {
  constructor(readonly verdict: Exclude<LimitVerdict, { ok: true }>) {
    super(verdict.reason);
  }
}

export type EnqueueResult =
  | { status: "queued" }
  | { status: "duplicate" }
  | { status: "limited"; verdict: Exclude<LimitVerdict, { ok: true }> };

/**
 * Count the post against every limit and queue it, atomically. A limit hit
 * rolls the counters back, so refused posts don't use up anyone's quota.
 * A verbatim resubmit of a queued payload is a no-op and isn't counted.
 */
export async function enqueueWithLimits(input: {
  payload: RelayPayload;
  ipHash: string;
  limits: RateLimits;
  slowMode: SlowMode;
  estPostCostWei: bigint;
  nowMs: number;
}): Promise<EnqueueResult> {
  const { payload, ipHash, limits, slowMode, estPostCostWei, nowMs } = input;
  const day = utcDay(nowMs);
  const dayStart = `${day}T00:00:00.000Z`;
  const minute = utcMinute(nowMs);
  const handle = payload.handle;

  try {
    return await sql.begin(async (tx) => {
      const existing = await tx`
        SELECT 1 FROM pooter.relay_queue WHERE handle = ${handle} AND nonce = ${payload.nonce}
      `;
      if (existing.length > 0) return { status: "duplicate" as const };

      const bump = async (scope: string, key: string, windowStart: string, spend: bigint) => {
        const rows = await tx<{ count: number; spend_wei: string }[]>`
          INSERT INTO pooter.relay_rate_counters (scope, key, window_start, count, spend_wei)
          VALUES (${scope}, ${key}, ${windowStart}::timestamptz, 1, ${spend.toString()}::numeric)
          ON CONFLICT (scope, key, window_start) DO UPDATE
            SET count = pooter.relay_rate_counters.count + 1,
                spend_wei = pooter.relay_rate_counters.spend_wei + EXCLUDED.spend_wei
          RETURNING count, spend_wei::text AS spend_wei
        `;
        return { count: rows[0].count, spendWei: BigInt(rows[0].spend_wei) };
      };

      const handleMinute = await bump("handle_min", handle, minute, BigInt(0));
      const handleDay = await bump("handle_day", handle, dayStart, BigInt(0));
      const ipDay = await bump("ip_day", ipHash, dayStart, estPostCostWei);

      const spendRows = await tx<{ spent_wei: string }[]>`
        SELECT spent_wei::text AS spent_wei FROM pooter.relay_daily_spend WHERE day = ${day}::date
      `;
      const spentTodayWei = spendRows.length ? BigInt(spendRows[0].spent_wei) : BigInt(0);

      const verdict = checkLimits(
        { ...limits, perHandlePerDay: effectiveHandleDayLimit(limits.perHandlePerDay, slowMode.handlePerDay) },
        {
          handleMinute: handleMinute.count,
          handleDay: handleDay.count,
          ipDay: ipDay.count,
          ipSpendWei: ipDay.spendWei,
          spentTodayWei,
        },
      );
      if (!verdict.ok) throw new LimitRejected(verdict);

      await tx`
        INSERT INTO pooter.relay_queue (handle, nonce, payload)
        VALUES (${handle}, ${payload.nonce}, ${tx.json(payload as unknown as Parameters<typeof tx.json>[0])})
        ON CONFLICT (handle, nonce) DO NOTHING
      `;
      return { status: "queued" as const };
    });
  } catch (error) {
    if (error instanceof LimitRejected) return { status: "limited", verdict: error.verdict };
    throw error;
  }
}

// ── Batch submitter ──────────────────────────────────────────────────────────

export interface QueueRow {
  id: string;
  payload: RelayPayload;
  status: "queued" | "sending" | "sent";
  txHash: `0x${string}` | null;
  reservedWei: bigint | null;
  reservedDay: string | null;
}

type RawQueueRow = {
  id: string;
  payload: RelayPayload;
  status: QueueRow["status"];
  tx_hash: string | null;
  reserved_wei: string | null;
  reserved_day: string | null;
};

function toQueueRow(r: RawQueueRow): QueueRow {
  return {
    id: String(r.id),
    payload: r.payload,
    status: r.status,
    txHash: (r.tx_hash as `0x${string}` | null) ?? null,
    reservedWei: r.reserved_wei !== null ? BigInt(r.reserved_wei) : null,
    reservedDay: r.reserved_day,
  };
}

/** Run `fn` only if no other process holds the tick lock. null = skipped. */
export async function withRelayLock<T>(fn: () => Promise<T>): Promise<T | null> {
  const conn = await sql.reserve();
  try {
    const [{ locked }] = await conn<{ locked: boolean }[]>`SELECT pg_try_advisory_lock(${RELAY_LOCK_KEY}) AS locked`;
    if (!locked) return null;
    try {
      return await fn();
    } finally {
      await conn`SELECT pg_advisory_unlock(${RELAY_LOCK_KEY})`;
    }
  } finally {
    conn.release();
  }
}

export async function listInFlight(): Promise<QueueRow[]> {
  const rows = await sql<RawQueueRow[]>`
    SELECT id::text AS id, payload, status, tx_hash, reserved_wei::text AS reserved_wei,
           to_char(reserved_day, 'YYYY-MM-DD') AS reserved_day
    FROM pooter.relay_queue WHERE status IN ('sending', 'sent')
  `;
  return rows.map(toQueueRow);
}

/** Random order inside a batch (§6). */
export async function pickQueued(limit: number): Promise<QueueRow[]> {
  const rows = await sql<RawQueueRow[]>`
    SELECT id::text AS id, payload, status, tx_hash, reserved_wei::text AS reserved_wei,
           to_char(reserved_day, 'YYYY-MM-DD') AS reserved_day
    FROM pooter.relay_queue WHERE status = 'queued'
    ORDER BY random() LIMIT ${limit}
  `;
  return rows.map(toQueueRow);
}

export async function deleteQueueRow(id: string): Promise<void> {
  await sql`DELETE FROM pooter.relay_queue WHERE id = ${id}::bigint`;
}

/**
 * Book `amountWei` against today's cap and mark the row 'sending', in one
 * transaction. false = it would pass the cap; nothing is booked.
 */
export async function reserveForSend(id: string, amountWei: bigint, capWei: bigint, nowMs: number): Promise<boolean> {
  const day = utcDay(nowMs);
  return sql.begin(async (tx) => {
    await tx`INSERT INTO pooter.relay_daily_spend (day) VALUES (${day}::date) ON CONFLICT (day) DO NOTHING`;
    const booked = await tx`
      UPDATE pooter.relay_daily_spend
      SET spent_wei = spent_wei + ${amountWei.toString()}::numeric
      WHERE day = ${day}::date AND spent_wei + ${amountWei.toString()}::numeric <= ${capWei.toString()}::numeric
      RETURNING day
    `;
    if (booked.length === 0) return false;
    await tx`
      UPDATE pooter.relay_queue
      SET status = 'sending', reserved_wei = ${amountWei.toString()}::numeric, reserved_day = ${day}::date
      WHERE id = ${id}::bigint
    `;
    return true;
  });
}

export async function markSent(id: string, txHash: string): Promise<void> {
  await sql`UPDATE pooter.relay_queue SET status = 'sent', tx_hash = ${txHash} WHERE id = ${id}::bigint`;
}

/** Swap the reservation for the real cost and delete the row. */
export async function reconcileAndDelete(row: QueueRow, actualWei: bigint, landed: boolean): Promise<void> {
  await sql.begin(async (tx) => {
    if (row.reservedDay && row.reservedWei !== null) {
      await tx`
        UPDATE pooter.relay_daily_spend
        SET spent_wei = GREATEST(0, spent_wei - ${row.reservedWei.toString()}::numeric + ${actualWei.toString()}::numeric),
            posts_landed = posts_landed + ${landed ? 1 : 0}
        WHERE day = ${row.reservedDay}::date
      `;
    }
    await tx`DELETE FROM pooter.relay_queue WHERE id = ${row.id}::bigint`;
  });
}

/** Give back an unused reservation (send failed before broadcast). */
export async function releaseAndRequeue(row: QueueRow, refund: boolean): Promise<void> {
  await sql.begin(async (tx) => {
    if (refund && row.reservedDay && row.reservedWei !== null) {
      await tx`
        UPDATE pooter.relay_daily_spend
        SET spent_wei = GREATEST(0, spent_wei - ${row.reservedWei.toString()}::numeric)
        WHERE day = ${row.reservedDay}::date
      `;
    }
    await tx`
      UPDATE pooter.relay_queue
      SET status = 'queued', tx_hash = NULL, reserved_wei = NULL, reserved_day = NULL
      WHERE id = ${row.id}::bigint
    `;
  });
}

export async function pruneOldCounters(nowMs: number): Promise<void> {
  const cutoff = new Date(nowMs - 2 * 86_400_000).toISOString();
  await sql`DELETE FROM pooter.relay_rate_counters WHERE window_start < ${cutoff}::timestamptz`;
}
