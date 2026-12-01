// Public read API: Claim Ledger markets (Solana devnet, play money).
// Each entry carries the claim's verbatim quote and Hansard link, the market
// address, the live YES price, and — once resolved — the resolution receipt.

import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { DEVNET_MUSDC_MINT, PM_AMM_PROGRAM_ID } from "@/lib/pm-amm/config";
import {
  DEFAULT_REVIEW_WINDOW_DAYS,
  MARKET_QUESTION,
  RESOLUTION_RULE_VERSION,
  resolutionRuleLines,
} from "@/lib/pm-amm/outcome";
import { listClaimMarkets } from "@/lib/pm-amm/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limited = rateLimit(request, { maxRequests: 60, windowMs: 60_000 });
  if (limited) return limited;

  const markets = await listClaimMarkets();
  return NextResponse.json({
    cluster: "devnet",
    playMoney: true,
    programId: PM_AMM_PROGRAM_ID,
    collateralMint: DEVNET_MUSDC_MINT,
    question: MARKET_QUESTION,
    rule: {
      version: RESOLUTION_RULE_VERSION,
      lines: resolutionRuleLines(DEFAULT_REVIEW_WINDOW_DAYS),
    },
    markets,
    generatedAt: new Date().toISOString(),
  });
}
