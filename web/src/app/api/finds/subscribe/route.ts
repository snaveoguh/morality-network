import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { addSubscriber, parseEmail } from "@/lib/finds-inbox";

export const dynamic = "force-dynamic";

/** POST /api/finds/subscribe: join the one-find-a-day email list. The reply
 *  is the same whether or not the address was already on it. */
export async function POST(request: Request) {
  const limited = rateLimit(request, { maxRequests: 10, windowMs: 3_600_000 });
  if (limited) return limited;

  const body = await request.json().catch(() => null);
  const email = parseEmail(body?.email);
  if (!email) {
    return NextResponse.json({ error: "That email address doesn’t look right." }, { status: 400 });
  }
  try {
    if (await addSubscriber(email)) return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[finds] subscribe failed:", error);
  }
  return NextResponse.json({ error: "We couldn’t save that. Please try again later." }, { status: 503 });
}
