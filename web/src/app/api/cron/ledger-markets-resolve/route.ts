// Cron: resolve Claim Ledger markets whose trading has closed.
// Rule (lib/pm-amm/outcome.ts): a PUBLISHED verdict of true resolves YES; any
// other published verdict resolves NO; no verdict within the review window
// resolves NO. Proposals never resolve a market. Each resolution stores a
// receipt (verdict, evidence, reviewer, Merkle root, Solana tx signature).

import { NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { resolveEndedMarkets } from "@/lib/pm-amm/service";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authError = verifyCronAuth(request);
  if (authError) return authError;

  try {
    const result = await resolveEndedMarkets();
    if (!result.ok) {
      return NextResponse.json({ ok: false, reason: result.reason }, { status: 503 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("[cron/ledger-markets-resolve]", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false, reason: "market resolution failed" }, { status: 500 });
  }
}
