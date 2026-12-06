import { NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { getAskInsights } from "@/lib/ask-log";

// GET /api/brief/chat/insights?days=7&limit=20 — what readers ask the Ask
// box: totals, the most-asked questions and the ones it could not answer,
// grouped ignoring case and punctuation. Questions are stored redacted
// (lib/ask-log.ts). Protected: Authorization: Bearer <CRON_SECRET>.
export const dynamic = "force-dynamic";

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && raw !== null ? Math.min(max, Math.max(min, n)) : fallback;
}

export async function GET(request: Request) {
  const authError = verifyCronAuth(request);
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const days = clampInt(searchParams.get("days"), 7, 1, 90);
  const limit = clampInt(searchParams.get("limit"), 20, 1, 100);

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "DATABASE_URL is not set" }, { status: 503 });
  }
  try {
    return NextResponse.json(await getAskInsights(days, limit), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.warn("[brief-chat/insights] failed:", error);
    return NextResponse.json({ error: "Could not read the question log" }, { status: 500 });
  }
}
