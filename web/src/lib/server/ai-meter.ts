import "server-only";

import { sql } from "../db";
import type { AIUsageRecordInput, AIUsageSummary, AIUsageSummaryBucket } from "./ai-telemetry";

// ============================================================================
// AI spend meter — the source of truth for the AI_BUDGET_* caps.
//
// Where it lives: the web app's own Postgres (pooter.ai_spend_events,
// migration 020) whenever DATABASE_URL is set. A service without
// DATABASE_URL still uses the indexer's meter, as before.
//
// Why: until 2026-12 the meter lived only on the indexer. From 2026-11-10 the
// indexer had no running deployment, every read failed with "Indexer 404:
// Application not found", and ai-provider.ts fails closed on an unreadable
// meter (on purpose, after the Sept 2026 Anthropic drain). So paid providers
// were never called and the Ask box refused every question.
//
// When the meter cannot be read:
//   1. For up to AI_BUDGET_METER_MAX_STALE_MS (default 5 min, max 30 min)
//      after the last good read, the last good reading is used, plus every
//      call this process has made since (counted from 30 s before that read,
//      so a call is double-counted rather than missed).
//   2. After that, the read throws, getAIProviderBudgetState rejects, and
//      ai-provider.ts fails closed for paid providers with a cap, as before.
//   A process that has never had a good read fails closed at once.
//   So with Postgres AND the indexer both down, paid AI keeps going for at
//   most the stale bound on this instance's own count, then stops.
// ============================================================================

export interface MeterRow {
  provider: string;
  model: string;
  task: string;
  invocations: number;
  success: number;
  error: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  latencyMs: number;
  costMicrousd: number;
}

const DEFAULT_MAX_STALE_MS = 5 * 60_000;
const MAX_MAX_STALE_MS = 30 * 60_000;
/** Local calls counted from this long before the last good read. */
const LOCAL_OVERLAP_MS = 30_000;
const LOCAL_EVENTS_CAP = 10_000;

export function hasMeterDb(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getMeterMaxStaleMs(): number {
  const raw = Number(process.env.AI_BUDGET_METER_MAX_STALE_MS?.trim());
  if (!Number.isFinite(raw) || process.env.AI_BUDGET_METER_MAX_STALE_MS?.trim() === "") {
    return DEFAULT_MAX_STALE_MS;
  }
  return Math.max(0, Math.min(MAX_MAX_STALE_MS, Math.floor(raw)));
}

// ── Summary ─────────────────────────────────────────────────────────────────

function emptyBucket(): AIUsageSummaryBucket {
  return {
    invocations: 0,
    success: 0,
    error: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    latencyMs: 0,
    avgLatencyMs: 0,
    estimatedCostMicrousd: 0,
    estimatedCostUsd: 0,
  };
}

function addRow(bucket: AIUsageSummaryBucket, row: MeterRow): void {
  bucket.invocations += row.invocations;
  bucket.success += row.success;
  bucket.error += row.error;
  bucket.inputTokens += row.inputTokens;
  bucket.outputTokens += row.outputTokens;
  bucket.totalTokens += row.totalTokens;
  bucket.latencyMs += row.latencyMs;
  bucket.estimatedCostMicrousd += row.costMicrousd;
}

function finish(bucket: AIUsageSummaryBucket): AIUsageSummaryBucket {
  bucket.avgLatencyMs = bucket.invocations > 0 ? Math.round(bucket.latencyMs / bucket.invocations) : 0;
  bucket.estimatedCostUsd = bucket.estimatedCostMicrousd / 1_000_000;
  return bucket;
}

function group(rows: MeterRow[], key: "provider" | "model" | "task"): AIUsageSummaryBucket[] {
  const map = new Map<string, AIUsageSummaryBucket>();
  for (const row of rows) {
    const id = row[key];
    const bucket = map.get(id) ?? { ...emptyBucket(), [key]: id };
    addRow(bucket, row);
    map.set(id, bucket);
  }
  return [...map.values()].map(finish).sort((a, b) => b.estimatedCostMicrousd - a.estimatedCostMicrousd);
}

/** Aggregated meter rows → the summary shape the indexer returns. Pure; exported for tests. */
export function buildUsageSummary(
  rows: MeterRow[],
  window: { since: number; until: number; hours: number },
  meta?: Record<string, unknown>,
): AIUsageSummary {
  const totals = emptyBucket();
  for (const row of rows) addRow(totals, row);
  return {
    window,
    totals: finish(totals),
    providers: group(rows, "provider"),
    models: group(rows, "model"),
    tasks: group(rows, "task"),
    ...(meta ? { meta } : {}),
  };
}

// ── Postgres ────────────────────────────────────────────────────────────────

export async function insertMeterEvent(input: AIUsageRecordInput): Promise<void> {
  const at = new Date(input.createdAt ?? Date.now());
  const int = (n: number) => Math.max(0, Math.round(Number(n) || 0));
  await sql`
    INSERT INTO pooter.ai_spend_events
      (created_at, task, provider, model, status, input_tokens, output_tokens,
       total_tokens, latency_ms, cost_microusd, error)
    VALUES
      (${at}, ${input.task}, ${input.provider}, ${input.model}, ${input.status},
       ${int(input.inputTokens)}, ${int(input.outputTokens)}, ${int(input.totalTokens)},
       ${int(input.latencyMs)}, ${int(input.estimatedCostMicrousd)},
       ${input.error ? String(input.error).slice(0, 240) : null})`;
}

export async function readPostgresSummary(hours: number, task?: string): Promise<AIUsageSummary> {
  const until = Date.now();
  const since = until - hours * 3_600_000;
  const rows = await sql<
    Array<{
      provider: string;
      model: string;
      task: string;
      invocations: string | number;
      success: string | number;
      error: string | number;
      input_tokens: string | number;
      output_tokens: string | number;
      total_tokens: string | number;
      latency_ms: string | number;
      cost_microusd: string | number;
    }>
  >`
    SELECT provider, model, task,
           COUNT(*)                                    AS invocations,
           COUNT(*) FILTER (WHERE status = 'success')  AS success,
           COUNT(*) FILTER (WHERE status = 'error')    AS error,
           COALESCE(SUM(input_tokens), 0)              AS input_tokens,
           COALESCE(SUM(output_tokens), 0)             AS output_tokens,
           COALESCE(SUM(total_tokens), 0)              AS total_tokens,
           COALESCE(SUM(latency_ms), 0)                AS latency_ms,
           COALESCE(SUM(cost_microusd), 0)             AS cost_microusd
      FROM pooter.ai_spend_events
     WHERE created_at >= ${new Date(since)}
       ${task ? sql`AND task = ${task}` : sql``}
     GROUP BY provider, model, task`;
  return buildUsageSummary(
    rows.map((r) => ({
      provider: r.provider,
      model: r.model,
      task: r.task,
      invocations: Number(r.invocations),
      success: Number(r.success),
      error: Number(r.error),
      inputTokens: Number(r.input_tokens),
      outputTokens: Number(r.output_tokens),
      totalTokens: Number(r.total_tokens),
      latencyMs: Number(r.latency_ms),
      costMicrousd: Number(r.cost_microusd),
    })),
    { since, until, hours },
    { source: "postgres" },
  );
}

// ── Bounded fallback ────────────────────────────────────────────────────────

interface LocalEvent {
  at: number;
  task: string;
  provider: string;
  model: string;
  costMicrousd: number;
}

const lastGood = new Map<string, { at: number; value: AIUsageSummary }>();
const localEvents: LocalEvent[] = [];

/** Count a call in this process, so a stale reading still sees it. */
export function noteLocalUsage(input: AIUsageRecordInput, now = Date.now()): void {
  const cost = Math.max(0, Math.round(Number(input.estimatedCostMicrousd) || 0));
  if (cost === 0) return;
  localEvents.push({
    at: input.createdAt ?? now,
    task: input.task,
    provider: input.provider,
    model: input.model,
    costMicrousd: cost,
  });
  // Nothing older than the stale bound plus the overlap can be used again.
  const horizon = now - MAX_MAX_STALE_MS - LOCAL_OVERLAP_MS;
  while (localEvents.length > 0 && (localEvents[0].at < horizon || localEvents.length > LOCAL_EVENTS_CAP)) {
    localEvents.shift();
  }
}

function withLocalSpend(value: AIUsageSummary, since: number, task?: string): AIUsageSummary {
  const extra = localEvents.filter((e) => e.at >= since && (!task || e.task === task));
  if (extra.length === 0) return value;
  const rows: MeterRow[] = extra.map((e) => ({
    provider: e.provider,
    model: e.model,
    task: e.task,
    invocations: 1,
    success: 1,
    error: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    latencyMs: 0,
    costMicrousd: e.costMicrousd,
  }));
  const add = buildUsageSummary(rows, value.window);
  const merge = (a: AIUsageSummaryBucket[], b: AIUsageSummaryBucket[], key: "provider" | "model" | "task") => {
    const out = a.map((x) => ({ ...x }));
    for (const y of b) {
      const hit = out.find((x) => x[key] === y[key]);
      if (hit) {
        hit.invocations += y.invocations;
        hit.success += y.success;
        hit.estimatedCostMicrousd += y.estimatedCostMicrousd;
        hit.estimatedCostUsd = hit.estimatedCostMicrousd / 1_000_000;
      } else {
        out.push({ ...y });
      }
    }
    return out;
  };
  const totals = { ...value.totals };
  totals.invocations += add.totals.invocations;
  totals.success += add.totals.success;
  totals.estimatedCostMicrousd += add.totals.estimatedCostMicrousd;
  totals.estimatedCostUsd = totals.estimatedCostMicrousd / 1_000_000;
  return {
    ...value,
    totals,
    providers: merge(value.providers, add.providers, "provider"),
    models: merge(value.models, add.models, "model"),
    tasks: merge(value.tasks, add.tasks, "task"),
  };
}

export interface MeterReading {
  value: AIUsageSummary;
  /** Milliseconds since the last good read; 0 when this read was good. */
  staleMs: number;
}

/**
 * Read the meter; on failure fall back to the last good reading plus this
 * process's own calls since, for at most getMeterMaxStaleMs(). After that,
 * throw, so the caller fails closed.
 */
export async function readMeterWithFallback(
  key: string,
  read: () => Promise<AIUsageSummary>,
  options: { task?: string; now?: () => number } = {},
): Promise<MeterReading> {
  const now = options.now ?? Date.now;
  try {
    const value = await read();
    lastGood.set(key, { at: now(), value });
    return { value, staleMs: 0 };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const good = lastGood.get(key);
    const age = good ? now() - good.at : Infinity;
    const maxStale = getMeterMaxStaleMs();
    if (good && age <= maxStale) {
      return {
        value: withLocalSpend(good.value, good.at - LOCAL_OVERLAP_MS, options.task),
        staleMs: age,
      };
    }
    throw new Error(
      good
        ? `AI meter unreadable and last good reading is ${Math.round(age / 1000)}s old (limit ${Math.round(maxStale / 1000)}s): ${message}`
        : `AI meter unreadable and no good reading yet: ${message}`,
    );
  }
}

/** Test hook: forget every reading and local call. */
export function resetMeterStateForTests(): void {
  lastGood.clear();
  localEvents.length = 0;
}
