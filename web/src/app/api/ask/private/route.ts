import { NextResponse } from "next/server";
import { answerBriefQuestion, CHAT_MAX_QUESTION, isBriefTopic } from "@/lib/day-brief";
import { clientIp, consumePrivateAskQuota, privateAskEnabled } from "@/lib/private-ask";
import { runPrivateAI } from "@/lib/server/ai-private";

// POST /api/ask/private — private Ask, Tier A (docs/PRIVACY_SPEC.md §5).
// Same answers as the Ask box (/api/brief/chat), with these rules:
//   - the question is never stored or logged: no ask-log, no DB row, and the
//     only log line is {ts, status, provider, latencyMs};
//   - nothing from the visitor's request is passed on: the provider call is
//     built from the question and topic alone, so referer, origin, cookies
//     and IP are never forwarded;
//   - limited per IP by a daily-salted hash (lib/private-ask.ts), not MO-gated;
//   - its AI spend counts against the same meter as every other call.
// Off unless PRIVATE_ASK_ENABLED=true; while off, every method is a 404.
// No conversation history: each question stands alone.
export const dynamic = "force-dynamic";
export const maxDuration = 45;

const HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
};

type Status = "ok" | "unavailable" | "limited" | "bad_request" | "error";

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

function logLine(ts: number, status: Status, provider: string | null) {
  // The whole log for this route. Never add the question or the request.
  console.info(`[ask-private] ${JSON.stringify({ ts, status, provider, latencyMs: Date.now() - ts })}`);
}

export async function GET() {
  return notFound();
}

export async function POST(request: Request) {
  if (!privateAskEnabled()) return notFound();
  const ts = Date.now();

  let body: { question?: unknown; topic?: unknown };
  try {
    body = await request.json();
  } catch {
    logLine(ts, "bad_request", null);
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: HEADERS });
  }
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > CHAT_MAX_QUESTION) {
    logLine(ts, "bad_request", null);
    return NextResponse.json(
      { error: question ? "Question is too long" : "Ask a question" },
      { status: 400, headers: HEADERS },
    );
  }
  const topic = isBriefTopic(body.topic) ? body.topic : "all";

  const quota = await consumePrivateAskQuota(clientIp(request));
  if (!quota.ok) {
    logLine(ts, "limited", null);
    return NextResponse.json(
      {
        answer:
          quota.reason === "ip"
            ? "You've asked all the private questions you can for today. Try again tomorrow."
            : "Private Ask has answered all it can for today.",
        sources: [],
        available: false,
      },
      { status: 200, headers: HEADERS },
    );
  }

  let provider: string | null = null;
  try {
    const answer = await runPrivateAI(async (call) => {
      try {
        // Only the question and topic go in: no headers, no history.
        return await answerBriefQuestion(question, topic, []);
      } finally {
        provider = call.provider;
      }
    });
    logLine(ts, answer.available ? "ok" : "unavailable", provider);
    return NextResponse.json(
      { answer: answer.answer, sources: answer.sources, available: answer.available },
      { headers: HEADERS },
    );
  } catch {
    // The error is not logged: a provider's message could quote the prompt.
    logLine(ts, "error", provider);
    return NextResponse.json(
      { error: "The assistant could not answer just now. Try again in a moment." },
      { status: 502, headers: HEADERS },
    );
  }
}
