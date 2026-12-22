import { NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { checkHeartbeats } from "@/lib/trading/watchdog";

export const dynamic = "force-dynamic";

/**
 * 200 while the trading worker reports, 503 when it is silent, unknown or the
 * database is down, so a scheduler that only looks at the status can alert.
 */
export async function GET(request: Request) {
  const denied = verifyCronAuth(request);
  if (denied) return denied;
  try {
    const workers = await checkHeartbeats();
    const ok = workers.length > 0 && workers.every((worker) => !worker.stale);
    return NextResponse.json(
      { ok, workers: workers.map(({ ageMs, stale }) => ({ ageSeconds: Math.round(ageMs / 1000), stale })) },
      { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ ok: false, error: "heartbeat unavailable" }, { status: 503 });
  }
}
