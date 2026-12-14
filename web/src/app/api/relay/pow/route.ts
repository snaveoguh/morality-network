// GET /api/relay/pow?entityHash=0x… — current proof-of-work difficulty for
// anonymous posts (docs/PRIVACY_SPEC.md §2h):
//   bits = RELAYER_POW_BITS + floor(4 × spentToday / cap) + slow-mode extra.
// Never reads cookies or the session; no request logging.

import { NextResponse } from "next/server";
import { anonCommentsAddress } from "@/lib/anon/config";
import { CAP_REACHED_MESSAGE } from "@/lib/anon/rate-limit";
import { currentDifficulty } from "@/lib/anon/relay-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!anonCommentsAddress || !process.env.DATABASE_URL) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const entityHash = new URL(request.url).searchParams.get("entityHash") ?? "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(entityHash)) {
    return NextResponse.json({ error: "entityHash must be 32 bytes hex" }, { status: 400 });
  }
  try {
    const d = await currentDifficulty(entityHash, Date.now());
    return NextResponse.json(
      {
        bits: d.bits,
        paused: d.paused,
        message: d.paused ? CAP_REACHED_MESSAGE : null,
        batchIntervalMs: d.cfg.batchIntervalMs,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error(`[relay] pow failed: ${error instanceof Error ? error.name : typeof error}`);
    return NextResponse.json({ error: "Relay unavailable" }, { status: 503 });
  }
}
