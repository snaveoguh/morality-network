// Rate-limit and budget maths for the relayer (docs/PRIVACY_SPEC.md §2h, §6).
// Pure functions; the Postgres counters live in relay-store.ts.

export interface RateLimits {
  perHandlePerMin: number;
  perHandlePerDay: number;
  perIpPerDay: number;
  /** Max share of the daily cap one IP-hash may spend, in basis points. */
  ipShareBps: number;
  dailyCapWei: bigint;
}

/** Counters AFTER counting the post being checked. */
export interface CounterState {
  handleMinute: number;
  handleDay: number;
  ipDay: number;
  /** Estimated wei this IP-hash has spent today, including this post. */
  ipSpendWei: bigint;
  /** Wei the relayer has spent or reserved today. */
  spentTodayWei: bigint;
}

export type LimitVerdict =
  | { ok: true }
  | { ok: false; reason: "cap" | "handle-minute" | "handle-day" | "ip-day" | "ip-share"; message: string };

export const CAP_REACHED_MESSAGE = "Anonymous posting is paused until 00:00 UTC.";

export function ipShareLimitWei(dailyCapWei: bigint, ipShareBps: number): bigint {
  return (dailyCapWei * BigInt(ipShareBps)) / BigInt(10_000);
}

/** Slow mode lowers the per-handle daily limit on one entity. */
export function effectiveHandleDayLimit(base: number, slowModeLimit: number | null): number {
  return slowModeLimit !== null && slowModeLimit > 0 ? Math.min(base, slowModeLimit) : base;
}

export function checkLimits(limits: RateLimits, c: CounterState): LimitVerdict {
  if (c.spentTodayWei >= limits.dailyCapWei) {
    return { ok: false, reason: "cap", message: CAP_REACHED_MESSAGE };
  }
  if (c.handleMinute > limits.perHandlePerMin) {
    return { ok: false, reason: "handle-minute", message: "Too many posts from this handle. Wait a minute." };
  }
  if (c.handleDay > limits.perHandlePerDay) {
    return { ok: false, reason: "handle-day", message: "This handle has reached today's post limit." };
  }
  if (c.ipDay > limits.perIpPerDay) {
    return { ok: false, reason: "ip-day", message: "Too many anonymous posts from your network today." };
  }
  if (c.ipSpendWei > ipShareLimitWei(limits.dailyCapWei, limits.ipShareBps)) {
    return {
      ok: false,
      reason: "ip-share",
      message: "Your network has used its share of today's anonymous posting budget.",
    };
  }
  return { ok: true };
}

/** Average cost of a landed post today, or the fallback before the first. */
export function estimatePostCostWei(spentTodayWei: bigint, landedToday: number, fallbackWei: bigint): bigint {
  if (landedToday <= 0 || spentTodayWei <= BigInt(0)) return fallbackWei;
  const avg = spentTodayWei / BigInt(landedToday);
  return avg > BigInt(0) ? avg : fallbackWei;
}

/** UTC day as YYYY-MM-DD. */
export function utcDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** Start of the UTC minute, as an ISO string (counter window key). */
export function utcMinute(nowMs: number): string {
  return new Date(Math.floor(nowMs / 60_000) * 60_000).toISOString();
}

/**
 * Reservation for one send: gas × maxFeePerGas + L1 fee, with 20% headroom
 * on the gas estimate. Reconciled to the receipt afterwards.
 */
export function reservationWei(gas: bigint, maxFeePerGas: bigint, l1FeeWei: bigint): bigint {
  return ((gas * BigInt(12)) / BigInt(10)) * maxFeePerGas + l1FeeWei;
}

/** Can `amount` be added to `spent` without passing `cap`? */
export function fitsUnderCap(spentWei: bigint, amountWei: bigint, capWei: bigint): boolean {
  return spentWei + amountWei <= capWei;
}
