import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The shared meter lives on the indexer. Here it is unreachable, as it was on
// prod from 2026-11-10 when the indexer had no running deployment.
vi.mock("../server/ai-telemetry", () => ({
  getAIProviderBudgetState: async () => {
    throw new Error("Indexer 404: Application not found");
  },
  recordAIUsage: async () => {},
}));
vi.mock("next/server", () => ({ after: (fn: () => void) => fn() }));

const ENV = { ...process.env };

async function load() {
  vi.resetModules();
  return import("../ai-provider");
}

describe("generateTextForTask with the shared meter down", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    process.env = { ...ENV, ANTHROPIC_API_KEY: "test-key", AI_BUDGET_ANTHROPIC_USD: "2" };
    delete process.env.AGENT_HUB_URL;
    delete process.env.VENICE_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.OLLAMA_BASE_URL;
    delete process.env.AI_BUDGET_FAIL_OPEN;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          content: [{ type: "text", text: '{"answer": "ok"}' }],
          usage: { input_tokens: 1000, output_tokens: 100 },
          stop_reason: "end_turn",
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...ENV };
    vi.unstubAllGlobals();
  });

  it("still fails closed for an ordinary request", async () => {
    const { generateTextForTask } = await load();
    await expect(generateTextForTask({ task: "briefChat", user: "q", maxTokens: 100 })).rejects.toThrow(
      /budget meter unavailable/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls Anthropic when the caller enforces its own cap, and reports the cost", async () => {
    const { generateTextForTask } = await load();
    const res = await generateTextForTask({ task: "briefChat", user: "q", maxTokens: 100, callerEnforcesBudget: true });
    expect(res.provider).toBe("anthropic");
    expect(res.model).toBe("claude-haiku-5-5");
    // Haiku 5.5: 1000 in at $0.10/M + 100 out at $0.50/M = 150 micro-dollars.
    expect(res.costMicrousd).toBe(150);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.temperature).toBeUndefined();
  });
});
