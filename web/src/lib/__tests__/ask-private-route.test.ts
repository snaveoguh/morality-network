import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The question carries a canary. After a full request through the real route,
// ai-provider, meter and quota code, the canary must not appear in any DB
// query, any value sent to the DB, any log line, or anything sent to the
// indexer. Only the AI provider itself may receive it.
const CANARY = "zebra-canary-7781";
const QUESTION = `What did the minister say about ${CANARY} today?`;
const IP = "203.0.113.77";

const state = vi.hoisted(() => ({
  queries: [] as Array<{ text: string; values: unknown[] }>,
}));

vi.mock("../db", () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    state.queries.push({ text, values });
    if (/RETURNING count/.test(text)) {
      const key = String(values[1]);
      const n = state.queries.filter((q) => /RETURNING count/.test(q.text) && String(q.values[1]) === key).length;
      return Promise.resolve([{ count: n }]);
    }
    if (/SELECT|INSERT|DELETE/.test(text)) return Promise.resolve([]);
    return { fragment: text, values };
  };
  return { sql };
});
vi.mock("next/server", async () => {
  const actual = await vi.importActual<typeof import("next/server")>("next/server");
  return { ...actual, after: (fn: () => void) => fn() };
});
vi.mock("../rss", () => ({
  fetchAllFeeds: async () => [
    {
      id: "1",
      title: "Minister answers questions in the Commons",
      link: "https://example.com/1",
      description: "",
      pubDate: new Date().toUTCString(),
      source: "Example",
      sourceUrl: "https://example.com",
      category: "uk",
    },
  ],
}));
vi.mock("../ledger/ask-record", () => ({ loadRecordFacts: async () => [] }));

const ENV = { ...process.env };
const fetchMock = vi.fn();
const logs: string[] = [];

function everything(): string {
  return JSON.stringify({ queries: state.queries, logs });
}

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://pooter.world/api/ask/private", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      referer: "https://pooter.world/article/secret-reading-list",
      origin: "https://pooter.world",
      cookie: "pooter_session=abc",
      "cf-connecting-ip": IP,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function load() {
  vi.resetModules();
  return import("../../app/api/ask/private/route");
}

beforeEach(() => {
  process.env = {
    ...ENV,
    PRIVATE_ASK_ENABLED: "true",
    PRIVATE_ASK_IP_SALT: "test-salt",
    ANTHROPIC_API_KEY: "test-key",
    AI_BUDGET_ANTHROPIC_USD: "2",
    DATABASE_URL: "postgres://meter.test/db",
    INDEXER_BACKEND_URL: "https://indexer.test",
  };
  for (const k of ["AGENT_HUB_URL", "VENICE_API_KEY", "OPENAI_API_KEY", "OLLAMA_BASE_URL", "OLLAMA_ENABLED", "AI_DISABLED_PROVIDERS", "AI_FAST_PROVIDER_ORDER", "ANALYST_BASE_URL", "PRIVATE_ASK_DAILY_PER_IP"]) {
    delete process.env[k];
  }
  state.queries = [];
  logs.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("https://indexer.test")) {
      // The indexer mirror: record what it was sent.
      logs.push(`INDEXER ${String(init?.body ?? "")}`);
      return new Response("{}", { status: 200 });
    }
    return new Response(
      JSON.stringify({
        content: [{ type: "text", text: '{"answer": "The minister answered questions in the Commons.", "cite": [1]}' }],
        usage: { input_tokens: 500, output_tokens: 50 },
      }),
      { status: 200 },
    );
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  process.env = { ...ENV };
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/ask/private", () => {
  it("is a 404 unless PRIVATE_ASK_ENABLED=true", async () => {
    delete process.env.PRIVATE_ASK_ENABLED;
    const route = await load();
    expect((await route.POST(request({ question: QUESTION }))).status).toBe(404);
    expect((await route.GET()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.queries).toHaveLength(0);
  });

  it("answers without storing or logging the question", async () => {
    const route = await load();
    const res = await route.POST(request({ question: QUESTION, topic: "uk" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { answer: string; available: boolean };
    expect(body.available).toBe(true);

    // The provider got the question (it has to), and nothing from the visitor's request.
    const providerCalls = fetchMock.mock.calls.filter(([u]) => String(u).startsWith("https://api.anthropic.com"));
    expect(providerCalls).toHaveLength(1);
    const [, init] = providerCalls[0] as [string, RequestInit];
    expect(String(init.body)).toContain(CANARY);
    const sent = new Headers(init.headers);
    for (const h of ["referer", "origin", "cookie", "cf-connecting-ip", "x-forwarded-for"]) {
      expect(sent.has(h)).toBe(false);
    }
    expect(JSON.stringify(providerCalls)).not.toContain("secret-reading-list");

    // Spend was metered…
    await vi.waitFor(() =>
      expect(state.queries.some((q) => q.text.includes("INSERT INTO pooter.ai_spend_events"))).toBe(true),
    );
    const meterRow = state.queries.find((q) => q.text.includes("INSERT INTO pooter.ai_spend_events"))!;
    const { AI_MODEL_POLICY } = await import("../ai-models");
    expect(meterRow.values.slice(1, 5)).toEqual(["briefChat", "anthropic", AI_MODEL_POLICY.briefChat.models.anthropic, "success"]);
    expect(meterRow.values[10]).toBeNull(); // no error text

    // …but the question is nowhere: not in the DB, the logs, or the indexer copy.
    expect(everything()).not.toContain(CANARY);
    expect(everything()).not.toContain("minister say");
    // No raw IP either: only a daily-salted hash.
    expect(everything()).not.toContain(IP);

    // The route's only log line is {ts, status, provider, latencyMs}.
    const own = logs.filter((l) => l.startsWith("[ask-private]"));
    expect(own).toHaveLength(1);
    const entry = JSON.parse(own[0].replace("[ask-private] ", "")) as Record<string, unknown>;
    expect(Object.keys(entry).sort()).toEqual(["latencyMs", "provider", "status", "ts"]);
    expect(entry).toMatchObject({ status: "ok", provider: "anthropic" });
  });

  it("keeps the question out of logs when the provider fails, too", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).startsWith("https://indexer.test")) return new Response("{}", { status: 200 });
      // A provider error body that echoes the prompt.
      return new Response(`bad request: ${QUESTION}`, { status: 400 });
    });
    const route = await load();
    const res = await route.POST(request({ question: QUESTION }));
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain(CANARY);
    await vi.waitFor(() =>
      expect(state.queries.some((q) => q.text.includes("INSERT INTO pooter.ai_spend_events"))).toBe(true),
    );
    expect(everything()).not.toContain(CANARY);
    const own = logs.filter((l) => l.startsWith("[ask-private]"));
    expect(own).toHaveLength(1);
    expect(JSON.parse(own[0].replace("[ask-private] ", ""))).toMatchObject({ status: "error", provider: "anthropic" });
  });

  it("limits each IP per day by a salted hash, never the raw IP", async () => {
    process.env.PRIVATE_ASK_DAILY_PER_IP = "1";
    const route = await load();
    expect(((await (await route.POST(request({ question: QUESTION }))).json()) as { available: boolean }).available).toBe(true);
    const second = (await (await route.POST(request({ question: QUESTION }))).json()) as { available: boolean };
    expect(second.available).toBe(false);
    // Another IP is not affected.
    const other = await route.POST(request({ question: QUESTION }, { "cf-connecting-ip": "198.51.100.1" }));
    expect(((await other.json()) as { available: boolean }).available).toBe(true);

    const keys = state.queries.filter((q) => /RETURNING count/.test(q.text)).map((q) => String(q.values[1]));
    expect(keys.some((k) => /^ip:[0-9a-f]{64}$/.test(k))).toBe(true);
    expect(everything()).not.toContain(IP);
    expect(everything()).not.toContain(CANARY);
  });
});

describe("hashIpForDay", () => {
  it("changes every day, so days cannot be joined", async () => {
    const { hashIpForDay } = await import("../private-ask");
    const a = hashIpForDay(IP, "2026-12-14", "s");
    expect(a).toBe(hashIpForDay(IP, "2026-12-14", "s"));
    expect(a).not.toBe(hashIpForDay(IP, "2026-12-15", "s"));
    expect(a).not.toContain(IP);
  });
});
