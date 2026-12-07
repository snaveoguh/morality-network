import "server-only";

import { createHash } from "node:crypto";
import { getTaskBudgetUsd } from "./ai-budget";

// ============================================================================
// ASK — daily quotas that survive deploys.
//
// The Ask box (POST /api/brief/chat) used to count in memory, so every
// deploy or second instance reset the limits. These counters live in
// Postgres (pooter.ask_counters, migration 019), one row per UTC day and key:
//   acct:<id>   questions from one signed-in platform account
//   ip:<hash>   questions from one visitor without an account (salted
//               SHA-256 of the IP)
//   global      questions across the site
//   web_search  web searches the model ran
//   spend_microusd  the Ask box's own AI spend (USD millionths)
// If Postgres cannot answer, questions fall back to in-memory counters, web
// search is switched off (it costs money per use), and the spend cap reports
// "not allowed", so paid providers go back to the shared fail-closed meter.
//
// The spend counter exists because the shared meter lives on the indexer:
// when the indexer was down (from 2026-11-10), the meter failed closed and
// the Ask box could never reach Anthropic. With its own cap here, the Ask
// box keeps working on its own $ budget whatever the indexer's state.
// ============================================================================

export interface AskCounterStore {
  /** Add `by` to the counter and return the new value. */
  increment(day: string, key: string, by: number): Promise<number>;
  get(day: string, key: string): Promise<number>;
}

export interface AskLimits {
  perVisitor: number;
  global: number;
  webSearchesPerDay: number;
  webSearchesPerQuestion: number;
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function askLimits(): AskLimits {
  return {
    perVisitor: intEnv("ASK_DAILY_PER_VISITOR", 20),
    global: intEnv("BRIEF_CHAT_DAILY_CAP", 3000),
    webSearchesPerDay: intEnv("ASK_WEB_SEARCH_DAILY_CAP", 150),
    webSearchesPerQuestion: Math.min(5, intEnv("ASK_WEB_SEARCHES_PER_QUESTION", 2)),
  };
}

export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** The visitor's IP as Cloudflare and Railway pass it on. */
export function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

function ipSalt(): string {
  return (
    process.env.ASK_IP_SALT?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    "pooter-ask"
  );
}

/** Salted SHA-256 of an IP. The IP itself is never stored. */
export function hashIp(ip: string, salt = ipSalt()): string {
  return createHash("sha256").update(`ask:${salt}:${ip}`).digest("hex");
}

// ── Stores ──────────────────────────────────────────────────────────────

export function memoryAskStore(): AskCounterStore {
  const counts = new Map<string, number>();
  return {
    async increment(day, key, by) {
      // Keep only today's keys so the map cannot grow without bound.
      for (const k of counts.keys()) if (!k.startsWith(`${day}|`)) counts.delete(k);
      const next = (counts.get(`${day}|${key}`) ?? 0) + by;
      counts.set(`${day}|${key}`, next);
      return next;
    },
    async get(day, key) {
      return counts.get(`${day}|${key}`) ?? 0;
    },
  };
}

export function postgresAskStore(): AskCounterStore {
  const db = () => import("./db").then((m) => m.sql);
  return {
    async increment(day, key, by) {
      const sql = await db();
      const rows = await sql<{ count: number }[]>`
        INSERT INTO pooter.ask_counters (day, key, count)
        VALUES (${day}, ${key}, ${by})
        ON CONFLICT (day, key) DO UPDATE SET count = pooter.ask_counters.count + EXCLUDED.count
        RETURNING count`;
      return Number(rows[0]?.count ?? by);
    },
    async get(day, key) {
      const sql = await db();
      const rows = await sql<{ count: number }[]>`
        SELECT count FROM pooter.ask_counters WHERE day = ${day} AND key = ${key}`;
      return Number(rows[0]?.count ?? 0);
    },
  };
}

const fallbackStore = memoryAskStore();

function primaryStore(): AskCounterStore | null {
  return process.env.DATABASE_URL ? postgresAskStore() : null;
}

// ── Quotas ──────────────────────────────────────────────────────────────

export type AskQuotaResult = { ok: true } | { ok: false; reason: "visitor" | "global" };

/**
 * Count one question against the visitor's and the site's daily quota.
 * A visitor over their quota does not use up the site's.
 */
export async function consumeAskQuota(
  /** `acct:<id>` or `ip:<hash>` (lib/ask-access.ts askVisitorKey); a bare hash counts as `ip:`. */
  visitor: string,
  options: { store?: AskCounterStore; limits?: AskLimits; now?: number } = {},
): Promise<AskQuotaResult> {
  const limits = options.limits ?? askLimits();
  const day = utcDay(options.now);
  const run = async (store: AskCounterStore): Promise<AskQuotaResult> => {
    const key = /^(acct|ip):/.test(visitor) ? visitor : `ip:${visitor}`;
    const mine = await store.increment(day, key, 1);
    if (mine > limits.perVisitor) return { ok: false, reason: "visitor" };
    const all = await store.increment(day, "global", 1);
    if (all > limits.global) return { ok: false, reason: "global" };
    return { ok: true };
  };
  const store = options.store ?? primaryStore();
  if (!store) return run(fallbackStore);
  try {
    return await run(store);
  } catch (error) {
    console.warn("[ask-quota] counters unavailable, counting in memory:", error instanceof Error ? error.message : error);
    return run(fallbackStore);
  }
}

/**
 * How many web searches this question may run: the per-question maximum,
 * or fewer near the daily cap; 0 when the counters cannot be read.
 */
export async function webSearchAllowance(
  options: { store?: AskCounterStore; limits?: AskLimits; now?: number } = {},
): Promise<number> {
  const limits = options.limits ?? askLimits();
  if (limits.webSearchesPerDay === 0 || limits.webSearchesPerQuestion === 0) return 0;
  const store = options.store ?? primaryStore();
  if (!store) return 0;
  try {
    const used = await store.get(utcDay(options.now), "web_search");
    return Math.max(0, Math.min(limits.webSearchesPerQuestion, limits.webSearchesPerDay - used));
  } catch {
    return 0;
  }
}

/** Add the searches a question actually ran to today's count. Never throws. */
export async function recordWebSearches(
  count: number,
  options: { store?: AskCounterStore; now?: number } = {},
): Promise<void> {
  if (count <= 0) return;
  const store = options.store ?? primaryStore();
  if (!store) return;
  try {
    await store.increment(utcDay(options.now), "web_search", count);
  } catch (error) {
    console.warn("[ask-quota] could not record web searches:", error instanceof Error ? error.message : error);
  }
}

// ── Own spend cap ───────────────────────────────────────────────────────

/** The Ask box's daily spend cap in USD millionths (AI_BUDGET_BRIEF_CHAT_USD). */
export function askSpendCapMicrousd(): number {
  return Math.round((getTaskBudgetUsd("briefChat") ?? 0) * 1_000_000);
}

/**
 * True when today's recorded Ask spend is under the cap. False when the
 * counter cannot be read, so the caller falls back to the shared meter.
 */
export async function askSpendAllowed(
  options: { store?: AskCounterStore; capMicrousd?: number; now?: number } = {},
): Promise<boolean> {
  const cap = options.capMicrousd ?? askSpendCapMicrousd();
  if (cap <= 0) return false;
  const store = options.store ?? primaryStore();
  if (!store) return false;
  try {
    return (await store.get(utcDay(options.now), "spend_microusd")) < cap;
  } catch {
    return false;
  }
}

/** Add one answer's estimated cost to today's Ask spend. Never throws. */
export async function recordAskSpend(
  microusd: number,
  options: { store?: AskCounterStore; now?: number } = {},
): Promise<void> {
  const amount = Math.round(microusd);
  if (!(amount > 0)) return;
  const store = options.store ?? primaryStore();
  if (!store) return;
  try {
    await store.increment(utcDay(options.now), "spend_microusd", amount);
  } catch (error) {
    console.warn("[ask-quota] could not record spend:", error instanceof Error ? error.message : error);
  }
}
