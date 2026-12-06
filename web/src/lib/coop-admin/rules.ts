/**
 * Pure rules for the co-op admin console — no DB, no Next, so they can be
 * unit-tested and reused by a white-labelled deployment unchanged.
 */

export const ADJUSTMENT_REASON_MIN = 10;
export const ADJUSTMENT_REASON_MAX = 500;
/** Hard ceiling on one hand-made movement. Larger moves need two people and SQL. */
const ADJUSTMENT_MAX_ABS = 1_000_000;

export type AdminRole = "admin" | "viewer";

export interface AdjustmentInput {
  accountId: string;
  /** Signed decimal string, up to 8 dp (NUMERIC(38,8) on the ledger). */
  delta: string;
  reason: string;
  clientRef: string;
}

type AdjustmentCheck =
  | { ok: true; value: AdjustmentInput }
  | { ok: false; error: string };

const ACCOUNT_ID = /^[1-9]\d{0,18}$/;
const DECIMAL = /^[+-]?\d{1,12}(?:\.\d{1,8})?$/;
const CLIENT_REF = /^[A-Za-z0-9-]{8,64}$/;

/** Validate an adjustment request body. Never trusts the client's types. */
export function checkAdjustment(body: unknown): AdjustmentCheck {
  if (!body || typeof body !== "object") return { ok: false, error: "Send a JSON object." };
  const raw = body as Record<string, unknown>;

  const accountId = typeof raw.accountId === "string" ? raw.accountId.trim() : String(raw.accountId ?? "");
  if (!ACCOUNT_ID.test(accountId)) return { ok: false, error: "Account ID must be a whole number." };

  const delta = typeof raw.delta === "string" ? raw.delta.trim().replace(/^\+/, "") : "";
  if (!DECIMAL.test(delta)) {
    return { ok: false, error: "Amount must be a number with at most 8 decimal places, e.g. 25 or -12.5." };
  }
  const n = Number(delta);
  if (n === 0) return { ok: false, error: "Amount cannot be zero." };
  if (Math.abs(n) > ADJUSTMENT_MAX_ABS) {
    return { ok: false, error: `One adjustment can move at most ${ADJUSTMENT_MAX_ABS.toLocaleString("en-GB")}.` };
  }

  const reason = typeof raw.reason === "string" ? raw.reason.trim().replace(/\s+/g, " ") : "";
  if (reason.length < ADJUSTMENT_REASON_MIN) {
    return { ok: false, error: `Give a reason of at least ${ADJUSTMENT_REASON_MIN} characters. It is kept with the entry for audit.` };
  }
  if (reason.length > ADJUSTMENT_REASON_MAX) {
    return { ok: false, error: `Keep the reason under ${ADJUSTMENT_REASON_MAX} characters.` };
  }

  const clientRef = typeof raw.clientRef === "string" ? raw.clientRef.trim() : "";
  if (!CLIENT_REF.test(clientRef)) return { ok: false, error: "Missing submission reference. Reload and try again." };

  return { ok: true, value: { accountId, delta, reason, clientRef } };
}

/**
 * Would this debit take the balance below zero? Compared in 1e-8 units as
 * BigInt so 8-dp NUMERIC values never meet float rounding.
 */
export function wouldOverdraw(balance: string, delta: string): boolean {
  return toUnits(balance) + toUnits(delta) < BigInt(0);
}

export function toUnits(value: string): bigint {
  const trimmed = value.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = trimmed.replace(/^[+-]/, "");
  const [whole = "0", frac = ""] = unsigned.split(".");
  const units = BigInt(whole || "0") * BigInt(100_000_000) + BigInt((frac + "00000000").slice(0, 8) || "0");
  return negative ? -units : units;
}

export interface ReadinessCounts {
  funded: number;
  fundedWithPrimary: number;
  fundedWithWalletNoPrimary: number;
}

export interface Readiness extends ReadinessCounts {
  fundedWithoutWallet: number;
  /** Share of funded accounts that could receive a claim today, 0–100. */
  readyPct: number;
}

/** Turn raw counts into the figures the claims page shows. */
export function summariseReadiness(c: ReadinessCounts): Readiness {
  const withAnyWallet = c.fundedWithPrimary + c.fundedWithWalletNoPrimary;
  const fundedWithoutWallet = Math.max(0, c.funded - withAnyWallet);
  const readyPct = c.funded > 0 ? Math.round((c.fundedWithPrimary / c.funded) * 1000) / 10 : 0;
  return { ...c, fundedWithoutWallet, readyPct };
}

/** 18-decimal wei string → whole-token decimal string (no float). */
export function weiToToken(wei: string, decimals = 18): string {
  const digits = wei.replace(/^0+/, "") || "0";
  const padded = digits.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const frac = padded.slice(-decimals).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/** Can this role write? Viewers read only. */
export function canWrite(role: AdminRole | null): boolean {
  return role === "admin";
}

/** Clamp ?page= into a sane 1-based page number. */
export function pageFrom(raw: string | string[] | undefined): number {
  const value = Number.parseInt(Array.isArray(raw) ? raw[0] ?? "" : raw ?? "", 10);
  return Number.isFinite(value) && value >= 1 && value <= 10_000 ? value : 1;
}
