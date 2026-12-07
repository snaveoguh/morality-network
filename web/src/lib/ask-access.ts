import "server-only";

// ============================================================================
// ASK — who may use the Ask box (POST /api/brief/chat).
//
// The Ask box is for MO holders. Any one of these qualifies:
//   1. a platform account (email magic-link login, or a wallet joined to
//      one; see lib/auth-context.ts) whose MO points balance is above
//      ASK_MIN_MO_POINTS (default 0, strictly greater than). The balance is
//      the sum of the append-only pooter.mo_ledger, as in
//      lib/ledger/review-staking.ts.
//   2. an operator, or a wallet that passes getMoHolderAccessState
//      (onchain MO, lib/holder-access.ts).
//
// Everyone else gets `gate`: "signin" when there is no platform account in
// the session, "no_points" when there is one with too few points. The check
// runs before any quota, retrieval, web search or model call, so a locked
// visitor costs nothing.
//
// Fail closed: if the ledger cannot be read, the points path says no (and
// the error is logged); the operator/onchain path is checked on its own.
// ============================================================================

import type { AskGate } from "./day-brief-types";

export type { AskGate };

export type AskAccess =
  | { allowed: true; accountId: string | null; via: "points" | "operator" | "onchain" }
  | { allowed: false; accountId: string | null; gate: AskGate };

export interface AskAccessDeps {
  /** The platform account in the session, or null when signed out. */
  accountId: () => Promise<string | null>;
  /** The account's MO points balance. Throws when the DB is unreachable. */
  balanceOf: (accountId: string) => Promise<number>;
  /** Operator, or onchain MO holder (lib/holder-access.ts). */
  wallet: () => Promise<{ operator: boolean; holder: boolean }>;
  minPoints?: number;
}

/** ASK_MIN_MO_POINTS: a balance must be strictly above this. Default 0. */
export function askMinMoPoints(): number {
  const raw = process.env.ASK_MIN_MO_POINTS?.trim();
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export async function resolveAskAccess(deps: AskAccessDeps): Promise<AskAccess> {
  const minPoints = deps.minPoints ?? askMinMoPoints();

  let accountId: string | null = null;
  try {
    accountId = await deps.accountId();
  } catch (error) {
    console.warn("[ask-access] could not read the session:", error instanceof Error ? error.message : error);
  }

  if (accountId) {
    try {
      const balance = await deps.balanceOf(accountId);
      if (Number.isFinite(balance) && balance > minPoints) {
        return { allowed: true, accountId, via: "points" };
      }
    } catch (error) {
      // Fail closed: an unreadable ledger never unlocks the box.
      console.warn(
        "[ask-access] MO points unavailable, locking:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  try {
    const wallet = await deps.wallet();
    if (wallet.operator) return { allowed: true, accountId, via: "operator" };
    if (wallet.holder) return { allowed: true, accountId, via: "onchain" };
  } catch (error) {
    console.warn("[ask-access] holder check failed:", error instanceof Error ? error.message : error);
  }

  return { allowed: false, accountId, gate: accountId ? "no_points" : "signin" };
}

// ── Production wiring ───────────────────────────────────────────────────

/** Balance is the sum of the append-only ledger, never a stored column. */
async function ledgerBalance(accountId: string): Promise<number> {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const { sql } = await import("./db");
  const rows = await sql<{ balance: string }[]>`
    SELECT COALESCE(SUM(delta), 0)::TEXT AS balance
    FROM pooter.mo_ledger WHERE account_id = ${accountId}
  `;
  return Number.parseFloat(rows[0]?.balance ?? "0");
}

async function sessionAccountId(request: Request): Promise<string | null> {
  try {
    const { getAuthContext } = await import("./auth-context");
    const auth = await getAuthContext(request);
    return auth?.accountId ?? null;
  } catch {
    // The bearer/wallet join needs the DB; the cookie alone does not.
    const { getSession } = await import("./session");
    const session = await getSession();
    return session.accountId ?? null;
  }
}

/** May this request use the Ask box? Never throws. */
export async function getAskAccess(request: Request): Promise<AskAccess> {
  return resolveAskAccess({
    accountId: () => sessionAccountId(request),
    balanceOf: ledgerBalance,
    wallet: async () => {
      const { getMoHolderAccessState } = await import("./holder-access");
      const state = await getMoHolderAccessState(request);
      return { operator: state.operator, holder: state.holder };
    },
  });
}

/** The key the per-visitor quota and the question log use. */
export function askVisitorKey(accountId: string | null, ipHash: string): string {
  return accountId ? `acct:${accountId}` : `ip:${ipHash}`;
}
