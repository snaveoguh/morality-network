import "server-only";

import { generateTextForTask } from "./ai-provider";
import { hasAIProviderForTask } from "./ai-models";
import { isFrontStory } from "./front-filter";
import { politicsReach } from "./politics-slider";
import { fetchAllFeeds, type FeedItem } from "./rss";
import { loadTtlValue, type TtlCacheEntry } from "./ttl-cache";
import { processGlobal } from "./memory";
import { isMarketQuestion } from "./ask-markets";
import {
  BRIEF_TOPICS,
  type BriefTopic,
  type ChatTurn,
  type DayBrief,
  type BriefSource,
  type ChatAnswer,
} from "./day-brief-types";

// ============================================================================
// YOUR DAY — the AI rundown at the top of the home page.
//
// Built only from the last 24 hours of the feed. The model is given numbered
// headlines and must cite them; a point that cites nothing real is dropped,
// so the brief cannot carry a claim we did not report. Without an AI
// provider the brief is the top stories themselves, plainly listed.
//
// One brief per topic, regenerated hourly in the background (ttl-cache is
// stale-while-revalidate, instrumentation.ts keeps "all" warm).
// ============================================================================

export { BRIEF_TOPICS, type BriefTopic };

const WINDOW_MS = 24 * 60 * 60 * 1000;
const BRIEF_TTL_MS = 60 * 60 * 1000;
const MAX_STORIES = 40;
const MAX_POINTS = 5;

function parseTime(pubDate: string): number {
  const t = Date.parse(pubDate);
  return Number.isFinite(t) ? t : 0;
}

/** How many outlets carried the story; the dedupe step records this. */
function reach(item: FeedItem): number {
  return Math.max(1, item.sourceNames?.length ?? 0, item.rawArticleCount ?? 0);
}

function matchesTopic(item: FeedItem, topic: BriefTopic): boolean {
  const cat = item.category.toLowerCase();
  switch (topic) {
    case "all":
      return isFrontStory({ title: item.title, category: item.category });
    case "uk": {
      // Same classifier as the home page politics slider.
      const r = politicsReach(item);
      return r === "uk-actor" || r === "uk";
    }
    case "world":
      return (cat === "world" || cat === "politics") && isFrontStory({ title: item.title, category: item.category });
    case "business":
      return cat === "business" || cat === "crypto";
    case "tech":
      return cat === "tech" || cat === "science";
    case "environment":
      return cat === "environment";
  }
}

/** The stories a brief is built from: last 24h, topic, most-covered first. */
export function selectBriefStories(items: FeedItem[], topic: BriefTopic, now = Date.now()): FeedItem[] {
  return items
    .filter((item) => !item.datedAtFetch)
    .filter((item) => {
      const t = parseTime(item.pubDate);
      return t > 0 && now - t <= WINDOW_MS && t <= now + 5 * 60_000;
    })
    .filter((item) => matchesTopic(item, topic))
    .sort((a, b) => reach(b) - reach(a) || parseTime(b.pubDate) - parseTime(a.pubDate))
    .slice(0, MAX_STORIES);
}

function toSource(item: FeedItem): BriefSource {
  return { title: item.title, source: item.source, link: item.link, pubDate: item.pubDate };
}

function numberedHeadlines(stories: FeedItem[]): string {
  return stories
    .map((s, i) => {
      const desc = s.description?.replace(/\s+/g, " ").trim().slice(0, 220);
      const outlets = reach(s) > 1 ? ` [${reach(s)} outlets]` : "";
      return `${i + 1}. ${s.title} (${s.source})${outlets}${desc ? ` — ${desc}` : ""}`;
    })
    .join("\n");
}

/** Pull the first JSON object out of a model reply. */
function parseJsonObject(text: string): unknown {
  let json = text.trim();
  if (json.startsWith("```")) json = json.replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  const start = json.indexOf("{");
  const end = json.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in reply");
  return JSON.parse(json.slice(start, end + 1));
}

/** Keep only citations that point at a story we gave the model. */
function validCitations(raw: unknown, stories: FeedItem[], extra: BriefSource[] = []): BriefSource[] {
  if (!Array.isArray(raw)) return [];
  const all = [...stories.map(toSource), ...extra];
  const seen = new Set<string>();
  const out: BriefSource[] = [];
  for (const n of raw) {
    const i = Number(n) - 1;
    if (!Number.isInteger(i) || i < 0 || i >= all.length) continue;
    // Record facts share a page link; cite each page once.
    if (seen.has(all[i].link)) continue;
    seen.add(all[i].link);
    out.push(all[i]);
  }
  return out.slice(0, 3);
}

function clean(text: unknown, max: number): string {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function headlinesBrief(topic: BriefTopic, stories: FeedItem[], now: number): DayBrief {
  return {
    topic,
    generatedAt: new Date(now).toISOString(),
    storyCount: stories.length,
    mode: "headlines",
    summary: null,
    points: stories.slice(0, MAX_POINTS).map((s) => ({ text: s.title, sources: [toSource(s)] })),
    suggestions: [],
    chatAvailable: hasAIProviderForTask("briefChat"),
  };
}

const BRIEF_SYSTEM = `You write the daily rundown for pooter world, an independent public record of politics and the news.
You are given numbered headlines from the last 24 hours. Use ONLY these headlines; never add facts, numbers, names or outcomes that are not in them.
Write plainly and calmly for a general reader. No hype, no opinions, no predictions, no financial advice. British spelling.
Reply with ONLY a JSON object:
{"summary": "<one sentence on what defined the day>",
 "points": [{"text": "<one or two sentences explaining a development and why it matters>", "cite": [<headline numbers>]}],
 "suggestions": ["<a short question a reader might ask about today's news>", ...]}
Give ${MAX_POINTS} points, most significant first, each citing at least one headline number. Merge headlines about the same event into one point. Give 3 suggestions under 60 characters each.`;

async function generateBrief(topic: BriefTopic): Promise<DayBrief> {
  const now = Date.now();
  const stories = selectBriefStories(await fetchAllFeeds(), topic, now);
  if (stories.length === 0 || !hasAIProviderForTask("dayBrief")) {
    return headlinesBrief(topic, stories, now);
  }

  try {
    const label = BRIEF_TOPICS.find((t) => t.id === topic)?.label ?? "All";
    const result = await generateTextForTask({
      task: "dayBrief",
      system: BRIEF_SYSTEM,
      user: `Topic: ${label}\nDate: ${new Date(now).toUTCString()}\n\nHeadlines:\n${numberedHeadlines(stories)}`,
      maxTokens: 900,
      temperature: 0.2,
      timeoutMs: 45_000,
    });
    const parsed = parseJsonObject(result.text) as {
      summary?: unknown;
      points?: Array<{ text?: unknown; cite?: unknown }>;
      suggestions?: unknown;
    };
    const points = (Array.isArray(parsed.points) ? parsed.points : [])
      .map((p) => ({ text: clean(p?.text, 400), sources: validCitations(p?.cite, stories) }))
      .filter((p) => p.text && p.sources.length > 0)
      .slice(0, MAX_POINTS);
    if (points.length < 2) return headlinesBrief(topic, stories, now);

    return {
      topic,
      generatedAt: new Date(now).toISOString(),
      storyCount: stories.length,
      mode: "ai",
      summary: clean(parsed.summary, 240) || null,
      points,
      suggestions: (Array.isArray(parsed.suggestions) ? parsed.suggestions : [])
        .map((s) => clean(s, 80))
        .filter(Boolean)
        .slice(0, 3),
      chatAvailable: hasAIProviderForTask("briefChat"),
    };
  } catch (error) {
    console.warn(`[day-brief] ${topic} generation failed:`, error);
    return headlinesBrief(topic, stories, now);
  }
}

// Shared by every bundled copy of this module and the instrumentation.ts
// warmer, so the warmed brief is the one pages read (lib/memory.ts).
const briefCache = processGlobal(
  "dayBrief.cache",
  () => new Map<string, TtlCacheEntry<DayBrief>>(),
);

export function isBriefTopic(value: unknown): value is BriefTopic {
  return BRIEF_TOPICS.some((t) => t.id === value);
}

/**
 * Readers' own questions make the best suggestion chips once enough
 * different visitors ask them (lib/ask-log.ts). Two or more lead the
 * chips; the model's suggestions fill the rest.
 */
async function withPopularSuggestions(brief: DayBrief): Promise<DayBrief> {
  const popular = await import("./ask-log")
    .then((m) => m.getPopularQuestions(brief.topic))
    .catch(() => [] as string[]);
  if (popular.length < 2) return brief;
  const seen = new Set<string>();
  const suggestions = [...popular, ...brief.suggestions].filter((q) => {
    const key = q.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { ...brief, suggestions: suggestions.slice(0, 3) };
}

export function getDayBrief(topic: BriefTopic = "all"): Promise<DayBrief> {
  return loadTtlValue(briefCache, topic, BRIEF_TTL_MS, () => generateBrief(topic).then(withPopularSuggestions));
}

// ── Chat ────────────────────────────────────────────────────────────────────

/** The line a market answer opens with. */
export const NOT_ADVICE = "Not financial advice.";

/** The Ask box system prompt. Exported for tests. */
export function chatSystem(opts: { web: boolean; market: boolean }): string {
  const lines = [
    `You are the pooter world news assistant. You are given numbered items from pooter world: recent headlines from our feed, facts from our own public record (the Claim Ledger of Prime Minister's Questions, the Corrections Register of ministerial corrections, tracked pledges)${
      opts.market
        ? ", and market data the site shows (prices; technicals and support and resistance levels worked out in code from Hyperliquid candles; our signal desk; trending coins; the Bearometer; our trader's public positions)"
        : ""
    }. Today's date is given; use it to work out "today", "yesterday", "last week".`,
    "Answer from the numbered items first; they are the primary source. Prefer the record for questions about Parliament, PMQs, corrections or pledges.",
  ];
  if (opts.web) {
    lines.push(
      opts.market
        ? "You may use the web_search tool, at most twice: when the numbered items do not cover the question, and for a market outlook question, to find current news and analyst views to set beside our data."
        : "If the numbered items do not cover the question, you may use the web_search tool, at most twice. Do not search when the items already answer it.",
      'Say where each part of the answer comes from: "pooter world" for numbered items, "the web" for search results. Put the URLs of web results you relied on in "web".',
      "Never invent facts, numbers, quotes or URLs. If neither the items nor a search answer the question, say so plainly and suggest what the reader could look up.",
    );
  } else {
    lines.push(
      "Use ONLY the numbered items; never guess or use outside knowledge for facts. If nothing provided covers the question, say so plainly and suggest what the reader could look up.",
    );
  }
  if (opts.market) {
    lines.push(
      `For a question about the price, direction or outlook of a market, index, commodity, stock or coin, open the answer with "${NOT_ADVICE}" Then give: (1) a lean, bullish, bearish or mixed, with the 2 to 4 reasons from the data (trend against the moving averages, RSI, recent change, sentiment, the signal desk, news); (2) the key support and resistance levels as prices; (3) what would flip the view, such as a close above a resistance or below a support. Do not refuse because it is a market question, and do not hedge it into nothing.`,
      "Every price, level and figure must come from the numbered items or a web result you cite; never invent one. If no levels are provided, say so rather than guessing. Never tell the reader to buy, sell or hold, and give no position sizing or personal advice.",
    );
  }
  lines.push(
    opts.market
      ? "Be brief (under 180 words) and plain. No opinions on parties or candidates, no voting advice. British spelling."
      : "Be brief (under 120 words), plain and neutral. No opinions on parties or candidates, no voting advice, no financial advice. British spelling.",
    `Reply with ONLY a JSON object: {"answer": "<your answer>", "cite": [<item numbers you relied on>]${
      opts.web ? ', "web": ["<URLs of web results you relied on>"]' : ""
    }, "answered": <true if you answered the question, false if you could not>}`,
  );
  return lines.join("\n");
}

export const CHAT_MAX_QUESTION = 400;

export interface ChatAnswerMeta {
  provider: string | null;
  model: string | null;
  answered: boolean;
  market: boolean;
  webSearches: number;
  /** Estimated cost of the answer in USD millionths. */
  costMicrousd: number;
  feedSources: number;
  recordSources: number;
  webSources: number;
}

export type ChatAnswerResult = ChatAnswer & { meta: ChatAnswerMeta };

export async function answerBriefQuestion(
  question: string,
  topic: BriefTopic,
  history: ChatTurn[],
  options: { webSearches?: number; ownBudget?: boolean } = {},
): Promise<ChatAnswerResult> {
  if (!hasAIProviderForTask("briefChat")) {
    return {
      answer: "The assistant is offline right now. The rundown above is today's news.",
      sources: [],
      available: false,
      meta: emptyMeta(false),
    };
  }
  const market = isMarketQuestion(question);
  // Questions can be about anything in the day, so use the wide set, plus
  // older stories that match the question, the site's own record and, for
  // market questions, the market data the site shows.
  const [items, record, marketFacts] = await Promise.all([
    fetchAllFeeds(),
    import("./ledger/ask-record").then((m) => m.loadRecordFacts()).catch(() => []),
    market ? import("./ask-markets").then((m) => m.loadMarketFacts(question)).catch(() => []) : Promise.resolve([]),
  ]);
  const stories = selectBriefStories(items, topic === "all" ? "all" : topic);
  const day = stories.length >= 10 ? stories : selectBriefStories(items, "all");
  const pool = [...day, ...matchingStories(items, question, day)];
  const facts = [...record, ...marketFacts];
  const recordStart = pool.length + 1;
  const recordText = record.map((f, i) => `${recordStart + i}. [pooter world record] ${f.text}`).join("\n");
  const marketStart = recordStart + record.length;
  const marketText = marketFacts.map((f, i) => `${marketStart + i}. [pooter world markets] ${f.text}`).join("\n");

  const transcript = history
    .slice(-4)
    .map((t) => `${t.role === "user" ? "Reader" : "Assistant"}: ${clean(t.text, 500)}`)
    .join("\n");

  const webSearches = Math.max(0, Math.floor(options.webSearches ?? 0));
  const result = await generateTextForTask({
    task: "briefChat",
    system: chatSystem({ web: webSearches > 0, market }),
    user: `Today: ${new Date().toUTCString()}\n\nHeadlines:\n${numberedHeadlines(pool)}\n\n${
      recordText ? `Our record:\n${recordText}\n\n` : ""
    }${marketText ? `Market data on pooter world:\n${marketText}\n\n` : ""}${
      transcript ? `Conversation so far:\n${transcript}\n\n` : ""
    }Reader's question: ${question}`,
    // 1200 at least: the free hub runs a reasoning model (gpt-oss-120b on
    // Groq) whose hidden reasoning spends the same budget, and Haiku 5.5
    // thinks before answering too.
    maxTokens: 1500,
    temperature: 0.2,
    effort: "low",
    ...(webSearches > 0 ? { webSearch: { maxUses: webSearches } } : {}),
    // The route checked the Ask box's own spend cap (lib/ask-quota.ts).
    ...(options.ownBudget ? { callerEnforcesBudget: true } : {}),
    // Every configured provider gets a turn (no maxAttempts cap). A web
    // search adds a few seconds, so Anthropic gets longer than the rest.
    timeoutMs: webSearches > 0 ? 30_000 : 20_000,
  });

  const parsed = chatAnswerFromReply(
    result.text,
    pool,
    facts.map((f) => f.source),
    result.web,
  );
  const feedLinks = new Set(pool.map((s) => s.link));
  const ours = parsed.sources.filter((s) => s.origin !== "web");
  const { answered, ...answer } = parsed;
  return {
    ...answer,
    meta: {
      provider: result.provider,
      model: result.model,
      answered,
      market,
      webSearches: result.web?.searches ?? 0,
      costMicrousd: result.costMicrousd ?? 0,
      feedSources: ours.filter((s) => feedLinks.has(s.link)).length,
      recordSources: ours.filter((s) => !feedLinks.has(s.link)).length,
      webSources: parsed.sources.length - ours.length,
    },
  };
}

function emptyMeta(answered: boolean): ChatAnswerMeta {
  return {
    provider: null,
    model: null,
    answered,
    market: false,
    webSearches: 0,
    costMicrousd: 0,
    feedSources: 0,
    recordSources: 0,
    webSources: 0,
  };
}

const STOP = new Set("the a an and or of to in on for at by with from about what when where who why how is was were are did does do latest last next this that it its uk".split(" "));

/** Older feed stories whose titles share words with the question (not already in `exclude`). */
function matchingStories(items: FeedItem[], question: string, exclude: FeedItem[], max = 12): FeedItem[] {
  const words = question.toLowerCase().match(/[a-z0-9']{3,}/g)?.filter((w) => !STOP.has(w)) ?? [];
  if (words.length === 0) return [];
  const seen = new Set(exclude.map((s) => s.link));
  return items
    .filter((it) => !seen.has(it.link))
    .map((it) => {
      const hay = `${it.title} ${it.description ?? ""}`.toLowerCase();
      return { it, score: words.filter((w) => hay.includes(w)).length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || Date.parse(b.it.pubDate) - Date.parse(a.it.pubDate))
    .slice(0, max)
    .map((x) => x.it);
}

export interface WebRefs {
  results: Array<{ url: string; title: string }>;
  citations: Array<{ url: string; title: string }>;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "web";
  }
}

/**
 * Web sources for an answer: URLs the model listed, kept only if a search
 * really returned them, plus anything it cited inline. Max 3.
 */
function webSources(listed: unknown, web: WebRefs | undefined): BriefSource[] {
  if (!web) return [];
  const known = new Map<string, string>();
  for (const r of [...web.results, ...web.citations]) known.set(r.url, r.title);
  const urls = [
    ...web.citations.map((c) => c.url),
    ...(Array.isArray(listed) ? listed.filter((u): u is string => typeof u === "string") : []),
  ];
  const out: BriefSource[] = [];
  for (const url of urls) {
    if (!known.has(url) || out.some((s) => s.link === url)) continue;
    out.push({ title: known.get(url) || hostOf(url), source: hostOf(url), link: url, pubDate: "", origin: "web" });
  }
  return out.slice(0, 3);
}

function ourSources(sources: BriefSource[]): BriefSource[] {
  return sources.map((s) => ({ ...s, origin: "pooter world" as const }));
}

/** Turn a model reply into an answer. Exported for tests. */
export function chatAnswerFromReply(
  text: string,
  pool: FeedItem[],
  extra: BriefSource[] = [],
  web?: WebRefs,
): ChatAnswer & { answered: boolean } {
  try {
    const parsed = parseJsonObject(text) as { answer?: unknown; cite?: unknown; web?: unknown; answered?: unknown };
    const answer = clean(parsed.answer, 1200);
    if (answer) {
      const fromWeb = webSources(parsed.web, web);
      return {
        answer,
        sources: [...ourSources(validCitations(parsed.cite, pool, extra)), ...fromWeb],
        available: true,
        usedWeb: fromWeb.length > 0,
        answered: parsed.answered !== false,
      };
    }
  } catch {
    // Not a whole JSON object: salvage below.
  }
  // Inline citations survive even when the JSON does not.
  const cited = webSources([], web);
  // A reply cut off mid-JSON still carries the start of the answer.
  const partial = /"answer"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)?.[1];
  if (partial) {
    let answer = partial;
    try {
      answer = JSON.parse(`"${partial.replace(/\\$/, "")}"`) as string;
    } catch {
      // keep the raw escapes
    }
    answer = clean(answer, 1200);
    if (answer.length >= 20) {
      if (!/[.!?"')\u201d]$/.test(answer)) answer += "\u2026";
      return { answer, sources: cited, available: true, usedWeb: cited.length > 0, answered: true };
    }
  }
  // Never show JSON debris such as '{"' to a reader: fail so the route says
  // "try again" instead.
  const plain = clean(text, 1200);
  if (!plain || plain.startsWith("{") || plain.startsWith("```")) {
    throw new Error("model reply was not a usable answer");
  }
  // Model ignored the format: show its text, with only its inline web citations.
  return { answer: plain, sources: cited, available: true, usedWeb: cited.length > 0, answered: true };
}
