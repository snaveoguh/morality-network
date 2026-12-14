import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIUsageSummary } from "../server/ai-telemetry";

// ── A fake Postgres: the meter's SELECT and INSERT, nothing else ───────────
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  down: false,
  spentMicrousd: 0,
  inserts: [] as unknown[][],
}));

vi.mock("../db", () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    if (!/SELECT|INSERT/.test(text)) return { fragment: text, values }; // sql`` / sql`AND task = …`
    if (db.down) return Promise.reject(new Error("connect ECONNREFUSED"));
    if (text.includes("INSERT INTO pooter.ai_spend_events")) {
      db.inserts.push(values);
      return Promise.resolve([]);
    }
    const rows: Row[] = db.spentMicrousd
      ? [
          {
            provider: "anthropic",
            model: "claude-haiku-4-5",
            task: "briefChat",
            invocations: "1",
            success: "1",
            error: "0",
            input_tokens: "0",
            output_tokens: "0",
            total_tokens: "0",
            latency_ms: "0",
            cost_microusd: String(db.spentMicrousd),
          },
        ]
      : [];
    return Promise.resolve(rows);
  };
  return { sql };
});
vi.mock("next/server", () => ({ after: (fn: () => void) => fn() }));

const ENV = { ...process.env };
const T0 = Date.parse("2026-12-14T12:00:00Z");

function summary(costMicrousd: number): AIUsageSummary {
  const bucket = {
    invocations: 1,
    success: 1,
    error: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    latencyMs: 0,
    avgLatencyMs: 0,
    estimatedCostMicrousd: costMicrousd,
    estimatedCostUsd: costMicrousd / 1e6,
  };
  return {
    window: { since: T0 - 86_400_000, until: T0, hours: 24 },
    totals: bucket,
    providers: [{ ...bucket, provider: "anthropic" }],
    models: [],
    tasks: [],
  };
}

describe("readMeterWithFallback", () => {
  beforeEach(() => {
    process.env = { ...ENV };
    delete process.env.AI_BUDGET_METER_MAX_STALE_MS;
  });

  async function load() {
    vi.resetModules();
    return import("../server/ai-meter");
  }

  it("returns a good reading as fresh", async () => {
    const m = await load();
    const r = await m.readMeterWithFallback("k", async () => summary(5), { now: () => T0 });
    expect(r.staleMs).toBe(0);
    expect(r.value.totals.estimatedCostMicrousd).toBe(5);
  });

  it("fails closed when the meter has never been read", async () => {
    const m = await load();
    await expect(
      m.readMeterWithFallback("k", async () => Promise.reject(new Error("down")), { now: () => T0 }),
    ).rejects.toThrow(/no good reading yet/);
  });

  it("uses the last good reading plus local spend inside the bound, then fails closed", async () => {
    const m = await load();
    let t = T0;
    const now = () => t;
    await m.readMeterWithFallback("k", async () => summary(1_000_000), { now });

    // A call made after the good read, while the meter is down.
    m.noteLocalUsage(
      {
        task: "briefChat",
        provider: "anthropic",
        model: "claude-haiku-4-5",
        status: "success",
        inputTokens: 1,
        outputTokens: 1,
        totalTokens: 2,
        latencyMs: 1,
        estimatedCostMicrousd: 250_000,
        createdAt: T0 + 1_000,
      },
      T0 + 1_000,
    );

    t = T0 + 4 * 60_000; // inside the default 5 minute bound
    const stale = await m.readMeterWithFallback("k", async () => Promise.reject(new Error("down")), { now });
    expect(stale.staleMs).toBe(4 * 60_000);
    expect(stale.value.totals.estimatedCostMicrousd).toBe(1_250_000);
    expect(stale.value.providers.find((p) => p.provider === "anthropic")?.estimatedCostUsd).toBe(1.25);

    t = T0 + 5 * 60_000 + 1; // past the bound
    await expect(
      m.readMeterWithFallback("k", async () => Promise.reject(new Error("down")), { now }),
    ).rejects.toThrow(/last good reading is 300s old \(limit 300s\)/);
  });

  it("honours AI_BUDGET_METER_MAX_STALE_MS, capped at 30 minutes", async () => {
    process.env.AI_BUDGET_METER_MAX_STALE_MS = "0";
    let m = await load();
    expect(m.getMeterMaxStaleMs()).toBe(0);
    process.env.AI_BUDGET_METER_MAX_STALE_MS = String(24 * 3_600_000);
    m = await load();
    expect(m.getMeterMaxStaleMs()).toBe(30 * 60_000);
  });

  it("builds the indexer's summary shape from grouped rows", async () => {
    const m = await load();
    const s = m.buildUsageSummary(
      [
        { provider: "anthropic", model: "a", task: "briefChat", invocations: 2, success: 2, error: 0, inputTokens: 10, outputTokens: 5, totalTokens: 15, latencyMs: 100, costMicrousd: 300 },
        { provider: "venice", model: "v", task: "dayBrief", invocations: 1, success: 0, error: 1, inputTokens: 0, outputTokens: 0, totalTokens: 0, latencyMs: 50, costMicrousd: 0 },
      ],
      { since: 0, until: 1, hours: 24 },
    );
    expect(s.totals).toMatchObject({ invocations: 3, success: 2, error: 1, estimatedCostMicrousd: 300, avgLatencyMs: 50 });
    expect(s.providers.map((p) => p.provider)).toEqual(["anthropic", "venice"]);
    expect(s.tasks.find((t) => t.task === "briefChat")?.estimatedCostUsd).toBe(0.0003);
  });
});

// ── End to end through generateTextForTask, indexer down ───────────────────
describe("generateTextForTask with the Postgres meter and the indexer down", () => {
  const fetchMock = vi.fn();
  const anthropicCalls = () =>
    fetchMock.mock.calls.filter(([url]) => String(url).startsWith("https://api.anthropic.com"));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(T0);
    process.env = {
      ...ENV,
      ANTHROPIC_API_KEY: "test-key",
      AI_BUDGET_ANTHROPIC_USD: "2",
      DATABASE_URL: "postgres://meter.test/db",
      INDEXER_BACKEND_URL: "https://indexer.test",
    };
    for (const k of [
      "AGENT_HUB_URL",
      "VENICE_API_KEY",
      "OPENAI_API_KEY",
      "OLLAMA_BASE_URL",
      "OLLAMA_ENABLED",
      "AI_BUDGET_FAIL_OPEN",
      "AI_BUDGET_TOTAL_USD",
      "AI_DISABLED_PROVIDERS",
      "AI_FAST_PROVIDER_ORDER",
      "ANALYST_BASE_URL",
      "AI_BUDGET_METER_MAX_STALE_MS",
    ]) {
      delete process.env[k];
    }
    db.down = false;
    db.spentMicrousd = 0;
    db.inserts = [];
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith("https://indexer.test")) {
        return new Response('{"status":"error","code":404,"message":"Application not found"}', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          content: [{ type: "text", text: '{"answer": "ok"}' }],
          usage: { input_tokens: 1000, output_tokens: 100 },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...ENV };
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function load() {
    vi.resetModules();
    return import("../ai-provider");
  }
  const ask = (m: Awaited<ReturnType<typeof load>>) =>
    m.generateTextForTask({ task: "briefChat", user: "q", maxTokens: 100 });

  it("answers from Anthropic and writes the spend to Postgres", async () => {
    const m = await load();
    const res = await ask(m);
    expect(res.provider).toBe("anthropic");
    expect(anthropicCalls()).toHaveLength(1);
    await vi.waitFor(() => expect(db.inserts).toHaveLength(1));
    // (created_at, task, provider, model, status, in, out, total, latency, cost, error)
    const { AI_MODEL_POLICY } = await import("../ai-models");
    const { estimateAIInvocationCostMicrousd } = await import("../ai-budget");
    const model = AI_MODEL_POLICY.briefChat.models.anthropic;
    expect(db.inserts[0].slice(1, 5)).toEqual(["briefChat", "anthropic", model, "success"]);
    const cost = estimateAIInvocationCostMicrousd({ provider: "anthropic", model, inputTokens: 1000, outputTokens: 100 });
    expect(cost).toBeGreaterThan(0);
    expect(db.inserts[0][9]).toBe(cost);
  });

  it("fails closed when the cap is genuinely spent", async () => {
    db.spentMicrousd = 2_000_000; // $2 of a $2 cap
    const m = await load();
    await expect(ask(m)).rejects.toThrow(/anthropic budget exhausted/);
    expect(anthropicCalls()).toHaveLength(0);
  });

  it("fails closed when Postgres has never answered", async () => {
    db.down = true;
    const m = await load();
    await expect(ask(m)).rejects.toThrow(/budget meter unavailable/);
    expect(anthropicCalls()).toHaveLength(0);
  });

  it("rides a short Postgres outage on the last reading, then fails closed", async () => {
    const m = await load();
    await ask(m); // good read at T0
    db.down = true;
    vi.setSystemTime(T0 + 60_000);
    await expect(ask(m)).resolves.toMatchObject({ provider: "anthropic" });
    expect(anthropicCalls()).toHaveLength(2);

    vi.setSystemTime(T0 + 6 * 60_000);
    await expect(ask(m)).rejects.toThrow(/budget meter unavailable/);
    expect(anthropicCalls()).toHaveLength(2);
  });

  it("counts this instance's own spend while the meter is stale", async () => {
    // One call costs $100 at this price, so after it the $2 cap is spent.
    process.env.AI_PRICE_ANTHROPIC_INPUT_USD_PER_1M = "100000";
    const m = await load();
    await ask(m);
    db.down = true;
    vi.setSystemTime(T0 + 60_000);
    await expect(ask(m)).rejects.toThrow(/anthropic budget exhausted/);
    expect(anthropicCalls()).toHaveLength(1);
  });

  it("still honours AI_DISABLED_PROVIDERS", async () => {
    process.env.AI_DISABLED_PROVIDERS = "anthropic";
    const m = await load();
    await expect(ask(m)).rejects.toThrow(/No AI providers configured/);
    expect(anthropicCalls()).toHaveLength(0);
  });

  it("still fails open only when AI_BUDGET_FAIL_OPEN=true", async () => {
    db.down = true;
    process.env.AI_BUDGET_FAIL_OPEN = "true";
    const m = await load();
    await expect(ask(m)).resolves.toMatchObject({ provider: "anthropic" });
  });
});
