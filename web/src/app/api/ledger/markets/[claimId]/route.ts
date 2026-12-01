// Public read API: one Claim Ledger market, by ledger claim id, with its
// live devnet state and resolution receipt.

import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import {
  DEFAULT_REVIEW_WINDOW_DAYS,
  MARKET_QUESTION,
  RESOLUTION_RULE_VERSION,
  resolutionRuleLines,
} from "@/lib/pm-amm/outcome";
import { getClaimMarket } from "@/lib/pm-amm/service";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ claimId: string }> },
) {
  const limited = rateLimit(request, { maxRequests: 120, windowMs: 60_000 });
  if (limited) return limited;

  const { claimId } = await params;
  const view = await getClaimMarket(claimId);
  if (!view) {
    return NextResponse.json({ error: "no market for this claim" }, { status: 404 });
  }
  return NextResponse.json({
    cluster: "devnet",
    playMoney: true,
    question: MARKET_QUESTION,
    rule: {
      version: RESOLUTION_RULE_VERSION,
      lines: resolutionRuleLines(DEFAULT_REVIEW_WINDOW_DAYS),
    },
    ...view,
  });
}
