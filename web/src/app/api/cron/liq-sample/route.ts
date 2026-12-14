// Cron: sample real Hyperliquid positions from the most active accounts and
// store the aggregate for the liquidation map's "What real positions show"
// card. Every 2 hours from .github/workflows/crons.yml. ~400 paced info
// calls take about two minutes, longer than Cloudflare's 100 s proxy limit,
// so the route answers 202 at once and samples after the response.
// ?wait=1 runs inline and returns the result (for manual runs off-proxy).

import { after, NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { runPositionSample, storePositionSample } from "@/lib/liq-position-sample-data";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authError = verifyCronAuth(request);
  if (authError) return authError;

  if (new URL(request.url).searchParams.get("wait") !== "1") {
    after(async () => {
      try {
        const sample = await runPositionSample();
        const stored = await storePositionSample(sample);
        console.log(
          `[cron/liq-sample] ${sample.accountsWithPositions}/${sample.accountsQueried} accounts with positions, ${sample.failed} failed calls, stored=${stored}`,
        );
      } catch (err) {
        console.error("[cron/liq-sample] failed:", err instanceof Error ? err.message : err);
      }
    });
    return NextResponse.json({ ok: true, started: true }, { status: 202 });
  }

  try {
    const sample = await runPositionSample();
    const stored = await storePositionSample(sample);
    return NextResponse.json({
      ok: true,
      stored,
      accountsQueried: sample.accountsQueried,
      accountsWithPositions: sample.accountsWithPositions,
      failed: sample.failed,
      coins: Object.keys(sample.coins).length,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, reason: err instanceof Error ? err.message : String(err) },
      { status: 502 },
    );
  }
}
