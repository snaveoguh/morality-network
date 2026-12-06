import "server-only";

import { sql } from "@/lib/db";
import { summariseReadiness, wouldOverdraw, type AdjustmentInput, type Readiness } from "./rules";

/**
 * Read models and the one write path for the co-op console.
 *
 * Everything here reads pooter.accounts / mo_ledger / account_wallets /
 * mo_claim_* directly. The only write is createAdjustment, which appends to
 * the ledger and to the adjustment audit table in one transaction.
 */

export const PAGE_SIZE = 50;
const ADJUSTMENT_LEDGER_REASON = "admin_adjustment";

const UNDEFINED_TABLE = "42P01";
const UNIQUE_VIOLATION = "23505";

function isCode(error: unknown, code: string): boolean {
  return (error as { code?: string } | null)?.code === code;
}

/** Escape LIKE wildcards so a search for "a_b" means the literal string. */
function likeTerm(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// ── Overview ───────────────────────────────────────────────────────────────

interface ConsoleStats {
  members: number;
  funded: number;
  totalBalance: string;
  withWallet: number;
  adjustments: number;
  joinedLast30d: number;
}

export async function getConsoleStats(): Promise<ConsoleStats> {
  const [row] = await sql<
    {
      members: number;
      funded: number;
      total_balance: string;
      with_wallet: number;
      adjustments: number;
      joined_30d: number;
    }[]
  >`
    SELECT
      (SELECT COUNT(*) FROM pooter.accounts)::INT AS members,
      (SELECT COUNT(*) FROM (
         SELECT account_id FROM pooter.mo_ledger GROUP BY account_id HAVING SUM(delta) > 0
       ) f)::INT AS funded,
      (SELECT COALESCE(SUM(delta), 0) FROM pooter.mo_ledger)::TEXT AS total_balance,
      (SELECT COUNT(DISTINCT account_id) FROM pooter.account_wallets)::INT AS with_wallet,
      (SELECT COUNT(*) FROM pooter.mo_ledger_adjustments)::INT AS adjustments,
      (SELECT COUNT(*) FROM pooter.accounts WHERE created_at > NOW() - INTERVAL '30 days')::INT AS joined_30d
  `;
  return {
    members: row?.members ?? 0,
    funded: row?.funded ?? 0,
    totalBalance: row?.total_balance ?? "0",
    withWallet: row?.with_wallet ?? 0,
    adjustments: row?.adjustments ?? 0,
    joinedLast30d: row?.joined_30d ?? 0,
  };
}

// ── Members ────────────────────────────────────────────────────────────────

interface MemberWallet {
  address: string;
  isPrimary: boolean;
  origin: string;
}

interface MemberRow {
  id: string;
  email: string;
  displayName: string | null;
  balance: string;
  wallets: MemberWallet[];
  joinedAt: string;
  lastLoginAt: string | null;
}

export type MemberSort = "joined" | "balance";

export async function listMembers(params: {
  q: string;
  sort: MemberSort;
  page: number;
}): Promise<{ rows: MemberRow[]; total: number }> {
  const q = params.q.trim().toLowerCase();
  const filter = q
    ? /^\d+$/.test(q)
      ? sql`WHERE a.id = ${q}`
      : sql`WHERE a.email LIKE ${likeTerm(q)} OR LOWER(COALESCE(a.display_name, '')) LIKE ${likeTerm(q)}`
    : sql``;
  const order =
    params.sort === "balance"
      ? sql`ORDER BY COALESCE(b.balance, 0) DESC, a.id ASC`
      : sql`ORDER BY a.created_at DESC, a.id DESC`;
  const offset = (params.page - 1) * PAGE_SIZE;

  const [rows, [count]] = await Promise.all([
    sql<
      {
        id: string;
        email: string;
        display_name: string | null;
        balance: string;
        wallets: MemberWallet[] | null;
        created_at: Date;
        last_login_at: Date | null;
      }[]
    >`
      SELECT a.id::TEXT, a.email, a.display_name, a.created_at, a.last_login_at,
             COALESCE(b.balance, 0)::TEXT AS balance,
             w.wallets
      FROM pooter.accounts a
      LEFT JOIN (
        SELECT account_id, SUM(delta) AS balance FROM pooter.mo_ledger GROUP BY account_id
      ) b ON b.account_id = a.id
      LEFT JOIN LATERAL (
        SELECT json_agg(
                 json_build_object('address', address, 'isPrimary', is_primary, 'origin', origin)
                 ORDER BY is_primary DESC, linked_at DESC
               ) AS wallets
        FROM pooter.account_wallets WHERE account_id = a.id
      ) w ON TRUE
      ${filter}
      ${order}
      LIMIT ${PAGE_SIZE} OFFSET ${offset}
    `,
    sql<{ total: number }[]>`SELECT COUNT(*)::INT AS total FROM pooter.accounts a ${filter}`,
  ]);

  return {
    total: count?.total ?? 0,
    rows: rows.map((r) => ({
      id: r.id,
      email: r.email,
      displayName: r.display_name,
      balance: r.balance,
      wallets: r.wallets ?? [],
      joinedAt: r.created_at.toISOString(),
      lastLoginAt: r.last_login_at ? r.last_login_at.toISOString() : null,
    })),
  };
}

// ── Ledger ─────────────────────────────────────────────────────────────────

interface Movement {
  id: string;
  accountId: string;
  email: string;
  delta: string;
  reason: string;
  ref: string | null;
  createdAt: string;
  /** Present only for admin adjustments. */
  adjustment: { note: string; adminEmail: string } | null;
}

export async function listMovements(params: {
  accountId: string | null;
  reason: string | null;
  page: number;
}): Promise<{ rows: Movement[]; total: number }> {
  const conditions = [
    params.accountId ? sql`l.account_id = ${params.accountId}` : null,
    params.reason ? sql`l.reason = ${params.reason}` : null,
  ].filter((c): c is NonNullable<typeof c> => c !== null);
  const where =
    conditions.length === 2
      ? sql`WHERE ${conditions[0]!} AND ${conditions[1]!}`
      : conditions.length === 1
        ? sql`WHERE ${conditions[0]!}`
        : sql``;
  const offset = (params.page - 1) * PAGE_SIZE;

  const [rows, [count]] = await Promise.all([
    sql<
      {
        id: string;
        account_id: string;
        email: string;
        delta: string;
        reason: string;
        ref: string | null;
        created_at: Date;
        adj_note: string | null;
        admin_email: string | null;
      }[]
    >`
      SELECT l.id::TEXT, l.account_id::TEXT, a.email, l.delta::TEXT, l.reason, l.ref, l.created_at,
             adj.reason AS adj_note, admin.email AS admin_email
      FROM pooter.mo_ledger l
      JOIN pooter.accounts a ON a.id = l.account_id
      LEFT JOIN pooter.mo_ledger_adjustments adj ON adj.ledger_id = l.id
      LEFT JOIN pooter.accounts admin ON admin.id = adj.admin_account_id
      ${where}
      ORDER BY l.created_at DESC, l.id DESC
      LIMIT ${PAGE_SIZE} OFFSET ${offset}
    `,
    sql<{ total: number }[]>`SELECT COUNT(*)::INT AS total FROM pooter.mo_ledger l ${where}`,
  ]);

  return {
    total: count?.total ?? 0,
    rows: rows.map((r) => ({
      id: r.id,
      accountId: r.account_id,
      email: r.email,
      delta: r.delta,
      reason: r.reason,
      ref: r.ref,
      createdAt: r.created_at.toISOString(),
      adjustment:
        r.adj_note !== null ? { note: r.adj_note, adminEmail: r.admin_email ?? "unknown" } : null,
    })),
  };
}

interface ReasonTotal {
  reason: string;
  entries: number;
  net: string;
}

export async function getReasonTotals(): Promise<ReasonTotal[]> {
  return sql<ReasonTotal[]>`
    SELECT reason, COUNT(*)::INT AS entries, SUM(delta)::TEXT AS net
    FROM pooter.mo_ledger
    GROUP BY reason
    ORDER BY COUNT(*) DESC
  `;
}

type AdjustmentResult =
  | { ok: true; ledgerId: string; balanceAfter: string }
  | { ok: false; status: 404 | 409 | 422; error: string };

/**
 * Append one admin adjustment: a mo_ledger row plus its audit row, in one
 * transaction. The account row is locked so two admins cannot both debit
 * the same balance past zero.
 */
export async function createAdjustment(
  adminAccountId: string,
  input: AdjustmentInput,
): Promise<AdjustmentResult> {
  try {
    return await sql.begin(async (tx) => {
      const [account] = await tx<{ id: string }[]>`
        SELECT id::TEXT FROM pooter.accounts WHERE id = ${input.accountId} FOR UPDATE
      `;
      if (!account) return { ok: false as const, status: 404 as const, error: "No account with that ID." };

      const [bal] = await tx<{ balance: string }[]>`
        SELECT COALESCE(SUM(delta), 0)::TEXT AS balance
        FROM pooter.mo_ledger WHERE account_id = ${input.accountId}
      `;
      const balance = bal?.balance ?? "0";
      if (wouldOverdraw(balance, input.delta)) {
        return {
          ok: false as const,
          status: 422 as const,
          error: `That debit would take the balance below zero (current balance ${balance}).`,
        };
      }

      const [ledger] = await tx<{ id: string }[]>`
        INSERT INTO pooter.mo_ledger (account_id, delta, reason, ref)
        VALUES (${input.accountId}, ${input.delta}, ${ADJUSTMENT_LEDGER_REASON}, ${`adj:${input.clientRef}`})
        RETURNING id::TEXT
      `;
      await tx`
        INSERT INTO pooter.mo_ledger_adjustments
          (ledger_id, admin_account_id, target_account_id, delta, reason, client_ref)
        VALUES (${ledger!.id}, ${adminAccountId}, ${input.accountId}, ${input.delta}, ${input.reason}, ${input.clientRef})
      `;
      const [after] = await tx<{ balance: string }[]>`
        SELECT COALESCE(SUM(delta), 0)::TEXT AS balance
        FROM pooter.mo_ledger WHERE account_id = ${input.accountId}
      `;
      return { ok: true as const, ledgerId: ledger!.id, balanceAfter: after?.balance ?? "0" };
    });
  } catch (error) {
    if (isCode(error, UNIQUE_VIOLATION)) {
      return { ok: false, status: 409, error: "This adjustment was already recorded." };
    }
    throw error;
  }
}

// ── Claim readiness ────────────────────────────────────────────────────────

interface EpochRow {
  epoch: string;
  root: string;
  totalWei: string;
  leafCount: number;
  createdAt: string;
  claimedCount: number;
  claimedWei: string;
  /** Leaves whose address is no longer the account's primary wallet. */
  staleAddressCount: number;
}

interface ClaimReadiness {
  readiness: Readiness;
  epochs: EpochRow[];
  /** False when migration 012 is not applied on this database. */
  epochsAvailable: boolean;
}

export async function getClaimReadiness(): Promise<ClaimReadiness> {
  const [counts] = await sql<
    { funded: number; funded_with_primary: number; funded_with_wallet_no_primary: number }[]
  >`
    WITH funded AS (
      SELECT account_id FROM pooter.mo_ledger GROUP BY account_id HAVING SUM(delta) > 0
    )
    SELECT
      COUNT(*)::INT AS funded,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM pooter.account_wallets w WHERE w.account_id = f.account_id AND w.is_primary
      ))::INT AS funded_with_primary,
      COUNT(*) FILTER (WHERE
        NOT EXISTS (SELECT 1 FROM pooter.account_wallets w WHERE w.account_id = f.account_id AND w.is_primary)
        AND EXISTS (SELECT 1 FROM pooter.account_wallets w WHERE w.account_id = f.account_id)
      )::INT AS funded_with_wallet_no_primary
    FROM funded f
  `;
  const readiness = summariseReadiness({
    funded: counts?.funded ?? 0,
    fundedWithPrimary: counts?.funded_with_primary ?? 0,
    fundedWithWalletNoPrimary: counts?.funded_with_wallet_no_primary ?? 0,
  });

  try {
    const rows = await sql<
      {
        epoch: string;
        root: string;
        total_wei: string;
        leaf_count: number;
        created_at: Date;
        claimed_count: number;
        claimed_wei: string;
        stale_address_count: number;
      }[]
    >`
      SELECT e.epoch::TEXT, e.root, e.total_wei::TEXT, e.leaf_count, e.created_at,
             COUNT(l.id) FILTER (WHERE l.claimed_tx IS NOT NULL)::INT AS claimed_count,
             COALESCE(SUM(l.amount_wei) FILTER (WHERE l.claimed_tx IS NOT NULL), 0)::TEXT AS claimed_wei,
             COUNT(l.id) FILTER (WHERE l.claimed_tx IS NULL AND NOT EXISTS (
               SELECT 1 FROM pooter.account_wallets w
               WHERE w.account_id = l.account_id AND w.is_primary AND LOWER(w.address) = LOWER(l.address)
             ))::INT AS stale_address_count
      FROM pooter.mo_claim_epochs e
      LEFT JOIN pooter.mo_claim_leaves l ON l.epoch = e.epoch
      GROUP BY e.epoch
      ORDER BY e.epoch DESC
    `;
    return {
      readiness,
      epochsAvailable: true,
      epochs: rows.map((r) => ({
        epoch: r.epoch,
        root: r.root,
        totalWei: r.total_wei,
        leafCount: r.leaf_count,
        createdAt: r.created_at.toISOString(),
        claimedCount: r.claimed_count,
        claimedWei: r.claimed_wei,
        staleAddressCount: r.stale_address_count,
      })),
    };
  } catch (error) {
    if (isCode(error, UNDEFINED_TABLE)) return { readiness, epochs: [], epochsAvailable: false };
    throw error;
  }
}
