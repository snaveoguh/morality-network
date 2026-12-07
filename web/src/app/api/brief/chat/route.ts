import { NextResponse } from "next/server";
import { answerBriefQuestion, CHAT_MAX_QUESTION, isBriefTopic } from "@/lib/day-brief";
import type { ChatTurn } from "@/lib/day-brief-types";
import { rateLimit } from "@/lib/rate-limit";
import {
  askSpendAllowed,
  clientIp,
  consumeAskQuota,
  hashIp,
  recordAskSpend,
  recordWebSearches,
  webSearchAllowance,
} from "@/lib/ask-quota";
import { recordAskQuestion } from "@/lib/ask-log";
import { askVisitorKey, getAskAccess, type AskGate } from "@/lib/ask-access";

// POST /api/brief/chat — for MO holders only (lib/ask-access.ts): a signed-in
// account with MO points, an operator, or an onchain MO holder. Anyone else
// gets `available: false` and a `gate` before any quota, retrieval, search or
// model call. GET returns the same gate so the box can lock up front.
// Questions about the news, answered from our feed,
// our record and the site's market data first, and from a web search when
// those do not cover it (lib/day-brief.ts). Public, so it is limited three
// ways: a burst limit per instance (8/min), and per-visitor and site-wide
// daily quotas kept in Postgres so they survive deploys (lib/ask-quota.ts).
// AI spend has its own daily budget on top (AI_BUDGET_BRIEF_CHAT_USD),
// counted in Postgres too, so the box does not depend on the indexer meter.
// Each question is logged, redacted, after the answer (lib/ask-log.ts).
export const dynamic = "force-dynamic";
export const maxDuration = 45;

const OVER_VISITOR =
  "You've asked all the questions you can for today. The rundown above still covers the day, and you can ask again tomorrow.";
const OVER_GLOBAL =
  "The assistant has answered all it can for today. The rundown above still covers the day.";

const LOCKED: Record<AskGate, string> = {
  signin: "Ask is for MO holders. Sign in to use it.",
  no_points: "Ask is for MO holders. Your account has no MO points yet.",
};

function lockedReply(gate: AskGate) {
  return NextResponse.json({ answer: LOCKED[gate], sources: [], available: false, gate }, { status: 200 });
}

export async function GET(request: Request) {
  const access = await getAskAccess(request);
  return NextResponse.json(
    access.allowed ? { available: true } : { available: false, gate: access.gate },
    { headers: { "cache-control": "private, no-store" } },
  );
}

function parseHistory(raw: unknown): ChatTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (t): t is ChatTurn =>
        !!t && (t.role === "user" || t.role === "assistant") && typeof t.text === "string",
    )
    .slice(-4);
}

export async function POST(request: Request) {
  const limited = rateLimit(request, { maxRequests: 8, windowMs: 60_000 });
  if (limited) return limited;

  // The gate comes first: a locked visitor costs no quota and no AI call.
  const access = await getAskAccess(request);
  if (!access.allowed) return lockedReply(access.gate);

  let body: { question?: unknown; topic?: unknown; history?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return NextResponse.json({ error: "Ask a question" }, { status: 400 });
  if (question.length > CHAT_MAX_QUESTION) {
    return NextResponse.json({ error: "Question is too long" }, { status: 400 });
  }
  const topic = isBriefTopic(body.topic) ? body.topic : "all";

  const visitor = askVisitorKey(access.accountId, hashIp(clientIp(request)));
  const quota = await consumeAskQuota(visitor);
  if (!quota.ok) {
    return NextResponse.json(
      { answer: quota.reason === "visitor" ? OVER_VISITOR : OVER_GLOBAL, sources: [], available: false },
      { status: 200 },
    );
  }

  const startedAt = Date.now();
  try {
    const [webSearches, ownBudget] = await Promise.all([webSearchAllowance(), askSpendAllowed()]);
    const { meta, ...answer } = await answerBriefQuestion(question, topic, parseHistory(body.history), {
      // Web search costs money per use: only while under our own cap.
      webSearches: ownBudget ? webSearches : 0,
      ownBudget,
    });
    const latencyMs = Date.now() - startedAt;
    // Bookkeeping never holds up or breaks the answer.
    void recordWebSearches(meta.webSearches);
    void recordAskSpend(meta.costMicrousd);
    if (answer.available) {
      void recordAskQuestion({
        question,
        topic,
        visitor,
        answered: meta.answered,
        usedWeb: meta.webSearches > 0 || meta.webSources > 0,
        market: meta.market,
        feedSources: meta.feedSources,
        recordSources: meta.recordSources,
        webSources: meta.webSources,
        webSearches: meta.webSearches,
        provider: meta.provider,
        model: meta.model,
        latencyMs,
      });
    }
    return NextResponse.json(answer);
  } catch (error) {
    console.warn("[brief-chat] failed:", error);
    void recordAskQuestion({
      question,
      topic,
      visitor,
      answered: false,
      usedWeb: false,
      market: false,
      feedSources: 0,
      recordSources: 0,
      webSources: 0,
      webSearches: 0,
      provider: null,
      model: null,
      latencyMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    });
    // Every provider refused on budget: say so, like the daily cap, rather
    // than inviting a retry that will fail the same way.
    if (error instanceof Error && /budget (exhausted|meter unavailable)/.test(error.message)) {
      return NextResponse.json({ answer: OVER_GLOBAL, sources: [], available: false }, { status: 200 });
    }
    return NextResponse.json({ error: "The assistant could not answer just now. Try again in a moment." }, { status: 502 });
  }
}
