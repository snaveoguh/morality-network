import { NextRequest, NextResponse } from "next/server";

import { cancelPrimaryChange, requestPrimaryChange } from "@/lib/account-wallets";
import { getAccountById } from "@/lib/accounts";
import { getAuthContext } from "@/lib/auth-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/account/wallet/primary  { walletId, action: "request" | "cancel" }
 *
 * "request" schedules a linked wallet to become the MO payout address after
 * the delay and emails the account. "cancel" stops a pending change before it
 * takes effect. Session cookie or bearer token (identity contract v1).
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext(request);
  if (!auth?.accountId) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const account = await getAccountById(auth.accountId);
  if (!account) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  let body: { walletId?: string; action?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const walletId = String(body.walletId ?? "");
  if (!/^\d+$/.test(walletId)) {
    return NextResponse.json({ error: "Missing wallet" }, { status: 400 });
  }

  const result =
    body.action === "cancel"
      ? await cancelPrimaryChange({ accountId: auth.accountId, walletId })
      : body.action === "request"
        ? await requestPrimaryChange({ accountId: auth.accountId, email: account.email, walletId })
        : ({ ok: false, error: "Unknown action" } as const);

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ wallets: result.wallets });
}
