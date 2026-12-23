import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { verifyOperatorAuth } from "@/lib/operator-auth";
import { addLead, listLeads, parseLead } from "@/lib/finds-inbox";

export const dynamic = "force-dynamic";

/** POST /api/leads: a reader's tip. Stored privately, never shown on the site. */
export async function POST(request: Request) {
  const limited = rateLimit(request, { maxRequests: 5, windowMs: 3_600_000 });
  if (limited) return limited;

  const parsed = parseLead(await request.json().catch(() => null));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    if (await addLead({ ...parsed, at: new Date().toISOString() })) return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[leads] save failed:", error);
  }
  return NextResponse.json({ error: "We couldn’t save that. Please try again later." }, { status: 503 });
}

/** GET /api/leads (operator): the inbox, newest first. */
export async function GET(request: Request) {
  const denied = await verifyOperatorAuth(request);
  if (denied) return denied;
  const leads = await listLeads();
  if (!leads) return NextResponse.json({ error: "Storage not configured" }, { status: 503 });
  return NextResponse.json({ leads });
}
