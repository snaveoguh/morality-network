// Cron: run one anonymous-comments relay batch now (docs/PRIVACY_SPEC.md §6).
// The regular tick runs in-process from src/instrumentation.ts every
// RELAYER_BATCH_INTERVAL_MS; this route is for a manual drain or an external
// scheduler. Same CRON_SECRET auth as the other cron routes. The advisory
// lock in relay-store.ts stops it overlapping the in-process tick.

import { NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { runRelayBatch } from "@/lib/anon/relay-submitter";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authError = verifyCronAuth(request);
  if (authError) return authError;
  try {
    const result = await runRelayBatch();
    return NextResponse.json({ ok: !result.skipped || result.skipped === "locked", ...result });
  } catch (error) {
    console.error(`[relay] batch failed: ${error instanceof Error ? error.name : typeof error}`);
    return NextResponse.json({ ok: false, error: "batch failed" }, { status: 500 });
  }
}
