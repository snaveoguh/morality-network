import { NextResponse } from "next/server";
import { getDayBriefFast, isBriefTopic } from "@/lib/day-brief";

// GET /api/brief?topic=uk — the "Your day" rundown for one topic.
// Briefs are cached server-side for an hour (lib/day-brief.ts).
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const topic = new URL(request.url).searchParams.get("topic") ?? "all";
  if (!isBriefTopic(topic)) {
    return NextResponse.json({ error: "Unknown topic" }, { status: 400 });
  }
  const brief = await getDayBriefFast(topic);
  return NextResponse.json(brief, {
    // A pending stand-in must not be cached, or the AI brief never shows.
    headers: {
      "cache-control": brief.pending
        ? "no-store"
        : "public, max-age=300, stale-while-revalidate=3600",
    },
  });
}
