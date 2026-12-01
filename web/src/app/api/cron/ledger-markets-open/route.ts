// Cron: open Claim Ledger markets (Solana devnet, mock USDC) on this week's
// checkable claims that have none yet. Capped per run; safe to re-run.
// Needs DATABASE_URL and PM_AMM_AUTHORITY_KEY; answers 503 without them.

import { NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { MAX_MARKETS_PER_RUN, openMarketsForWeek } from "@/lib/pm-amm/service";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authError = verifyCronAuth(request);
  if (authError) return authError;

  const raw = Number(new URL(request.url).searchParams.get("max"));
  const max = Number.isFinite(raw) && raw > 0 ? raw : MAX_MARKETS_PER_RUN;

  try {
    const result = await openMarketsForWeek(max);
    if (!result.ok) {
      return NextResponse.json({ ok: false, reason: result.reason }, { status: 503 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("[cron/ledger-markets-open]", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, reason: "market creation failed" }, { status: 500 });
  }
}
