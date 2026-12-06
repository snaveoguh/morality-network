import { NextResponse } from "next/server";

import { getAdminAccess } from "@/lib/coop-admin/access";
import { createAdjustment } from "@/lib/coop-admin/queries";
import { canWrite, checkAdjustment } from "@/lib/coop-admin/rules";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/ledger/adjust — append one admin MO adjustment.
 *
 * Session login only (no pat_ bearer tokens: a leaked token must not be able
 * to move balances), admin role only, JSON only, same origin only.
 */

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // same-origin fetches may omit it; JSON + SameSite=Lax still apply
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    return Boolean(host) && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ error: "Send JSON." }, { status: 415 });
  }
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: "Cross-origin request refused." }, { status: 403 });
  }

  const access = await getAdminAccess(request);
  if (access.status === "signed-out") {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }
  if (access.status === "not-installed") {
    return NextResponse.json({ error: "The console is not set up on this database yet." }, { status: 503 });
  }
  if (access.status === "forbidden" || !canWrite(access.role)) {
    return NextResponse.json({ error: "Your account cannot make adjustments." }, { status: 403 });
  }
  if (access.via !== "session") {
    return NextResponse.json({ error: "Adjustments need a signed-in browser session." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body is not valid JSON." }, { status: 400 });
  }
  const checked = checkAdjustment(body);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 422 });

  const result = await createAdjustment(access.accountId, checked.value);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ledgerId: result.ledgerId, balanceAfter: result.balanceAfter }, { status: 201 });
}
