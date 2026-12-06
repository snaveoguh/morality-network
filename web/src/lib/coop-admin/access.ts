import "server-only";

import { getAuthContext, type AuthContext } from "@/lib/auth-context";
import { sql } from "@/lib/db";
import type { AdminRole } from "./rules";

/**
 * Who may use the co-op console. Identity comes from the one auth helper
 * (getAuthContext); the role comes only from pooter.admin_roles (migration
 * 019). There is no env-var or wallet-allowlist backdoor: to grant the first
 * admin, insert the row by hand.
 */

export type AdminAccess =
  | { status: "signed-out" }
  | { status: "not-installed" } // migration 019 not applied yet
  | { status: "forbidden"; accountId: string }
  | {
      status: "ok";
      accountId: string;
      email: string;
      role: AdminRole;
      via: AuthContext["via"];
    };

const UNDEFINED_TABLE = "42P01";

export async function getAdminAccess(request?: Request): Promise<AdminAccess> {
  const auth = await getAuthContext(request);
  if (!auth?.accountId) return { status: "signed-out" };

  try {
    const rows = await sql<{ role: AdminRole; email: string }[]>`
      SELECT r.role, a.email
      FROM pooter.admin_roles r
      JOIN pooter.accounts a ON a.id = r.account_id
      WHERE r.account_id = ${auth.accountId} AND r.revoked_at IS NULL
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) return { status: "forbidden", accountId: auth.accountId };
    return { status: "ok", accountId: auth.accountId, email: row.email, role: row.role, via: auth.via };
  } catch (error) {
    if ((error as { code?: string }).code === UNDEFINED_TABLE) return { status: "not-installed" };
    throw error;
  }
}
