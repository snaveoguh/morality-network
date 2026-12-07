import "server-only";

// ============================================================================
// ASK — what readers ask, kept to improve the service.
//
// One row per question in pooter.ask_questions (migration 019), written after
// the answer and never in its way: a failed write is logged and dropped.
// Before storage the question loses anything that looks like contact or
// account details (emails, phone numbers, long digit strings, wallet
// addresses); the visitor is an account id or a salted hash, never an IP
// or an email.
//
// The log feeds two things: a protected insights route
// (GET /api/brief/chat/insights) and, when enough different visitors ask
// the same thing, the suggestion chips under the brief.
// ============================================================================

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const WALLET = /\b0x[a-f0-9]{40}\b/gi;
// A run of digits with phone-style separators; replaced only when it holds
// 9 or more digits, so years, prices and dates survive.
const PHONE_LIKE = /\+?\(?\d[\d\s().-]{6,}\d/g;
const LONG_DIGITS = /\d{7,}/g;

/** Strip contact and account details from a question before it is stored. */
export function redactQuestion(question: string): string {
  return question
    .replace(EMAIL, "[email]")
    .replace(WALLET, "[address]")
    .replace(PHONE_LIKE, (m) => (m.replace(/\D/g, "").length >= 9 ? "[phone]" : m))
    .replace(LONG_DIGITS, "[number]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

export interface AskQuestionRow {
  question: string;
  topic: string;
  /**
   * Who asked, as the quota counts them: `acct:<account id>` when signed in,
   * else `ip:<salted hash>`. Never an email or an IP. Stored in ip_hash.
   */
  visitor: string | null;
  answered: boolean;
  usedWeb: boolean;
  market: boolean;
  feedSources: number;
  recordSources: number;
  webSources: number;
  webSearches: number;
  provider: string | null;
  model: string | null;
  latencyMs: number;
  error?: string | null;
}

/** Store one question. Never throws; the question is redacted here. */
export async function recordAskQuestion(row: AskQuestionRow): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const { sql } = await import("./db");
    await sql`
      INSERT INTO pooter.ask_questions
        (question, topic, ip_hash, answered, used_web, market, feed_sources, record_sources,
         web_sources, web_searches, provider, model, latency_ms, error)
      VALUES
        (${redactQuestion(row.question)}, ${row.topic}, ${row.visitor}, ${row.answered}, ${row.usedWeb},
         ${row.market}, ${row.feedSources}, ${row.recordSources}, ${row.webSources}, ${row.webSearches},
         ${row.provider}, ${row.model}, ${Math.round(row.latencyMs)}, ${row.error?.slice(0, 300) ?? null})`;
  } catch (error) {
    console.warn("[ask-log] could not store question:", error instanceof Error ? error.message : error);
  }
}

// Questions that differ only in case, punctuation or spacing count as one.
const NORMALISED = `lower(btrim(regexp_replace(regexp_replace(question, '[[:punct:]]+', ' ', 'g'), '\\s+', ' ', 'g')))`;

export interface AskQuestionGroup {
  question: string;
  count: number;
  visitors: number;
  lastAsked: string;
}

export interface AskInsights {
  days: number;
  totals: {
    questions: number;
    answered: number;
    usedWeb: number;
    market: number;
    avgLatencyMs: number | null;
  };
  top: AskQuestionGroup[];
  unanswered: AskQuestionGroup[];
}

interface GroupRow {
  question: string;
  count: string | number;
  visitors: string | number;
  last_asked: Date | string;
}

function toGroup(r: GroupRow): AskQuestionGroup {
  return {
    question: r.question,
    count: Number(r.count),
    visitors: Number(r.visitors),
    lastAsked: new Date(r.last_asked).toISOString(),
  };
}

/** Top and unanswered questions for the last `days` days. Throws if the DB is unavailable. */
export async function getAskInsights(days: number, limit: number): Promise<AskInsights> {
  const { sql } = await import("./db");
  const since = new Date(Date.now() - days * 86_400_000);
  const norm = sql.unsafe(NORMALISED);

  const [totals] = await sql<
    { questions: string; answered: string; used_web: string; market: string; avg_latency: string | null }[]
  >`
    SELECT count(*) AS questions,
           count(*) FILTER (WHERE answered) AS answered,
           count(*) FILTER (WHERE used_web) AS used_web,
           count(*) FILTER (WHERE market) AS market,
           round(avg(latency_ms)) AS avg_latency
    FROM pooter.ask_questions WHERE created_at >= ${since}`;

  const top = await sql<GroupRow[]>`
    SELECT min(question) AS question, count(*) AS count, count(DISTINCT ip_hash) AS visitors,
           max(created_at) AS last_asked
    FROM pooter.ask_questions WHERE created_at >= ${since}
    GROUP BY ${norm} ORDER BY count(*) DESC, max(created_at) DESC LIMIT ${limit}`;

  const unanswered = await sql<GroupRow[]>`
    SELECT min(question) AS question, count(*) AS count, count(DISTINCT ip_hash) AS visitors,
           max(created_at) AS last_asked
    FROM pooter.ask_questions WHERE created_at >= ${since} AND NOT answered
    GROUP BY ${norm} ORDER BY count(*) DESC, max(created_at) DESC LIMIT ${limit}`;

  return {
    days,
    totals: {
      questions: Number(totals?.questions ?? 0),
      answered: Number(totals?.answered ?? 0),
      usedWeb: Number(totals?.used_web ?? 0),
      market: Number(totals?.market ?? 0),
      avgLatencyMs: totals?.avg_latency == null ? null : Number(totals.avg_latency),
    },
    top: top.map(toGroup),
    unanswered: unanswered.map(toGroup),
  };
}

/** Minimum distinct visitors before a question can become a suggestion chip. */
const CHIP_MIN_VISITORS = 3;

/**
 * Answered questions that several different visitors asked recently, for the
 * brief's suggestion chips. Empty when there are not enough, or on any error.
 */
export async function getPopularQuestions(topic: string, max = 3, days = 7): Promise<string[]> {
  if (!process.env.DATABASE_URL) return [];
  try {
    const { sql } = await import("./db");
    const since = new Date(Date.now() - days * 86_400_000);
    const norm = sql.unsafe(NORMALISED);
    const rows = await sql<{ question: string }[]>`
      SELECT min(question) AS question
      FROM pooter.ask_questions
      WHERE created_at >= ${since} AND answered AND topic = ${topic}
        AND length(question) BETWEEN 8 AND 80 AND question NOT LIKE '%[%'
      GROUP BY ${norm}
      HAVING count(DISTINCT ip_hash) >= ${CHIP_MIN_VISITORS}
      ORDER BY count(DISTINCT ip_hash) DESC, count(*) DESC
      LIMIT ${max}`;
    return rows.map((r) => r.question);
  } catch {
    return [];
  }
}
