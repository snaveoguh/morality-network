import { beforeEach, describe, expect, it, vi } from "vitest";

const access = vi.fn();
const consume = vi.fn(async () => ({ ok: true }));
const answer = vi.fn();

vi.mock("@/lib/ask-access", () => ({
  getAskAccess: (...a: unknown[]) => access(...a),
  askVisitorKey: (id: string | null, ip: string) => (id ? `acct:${id}` : `ip:${ip}`),
}));
vi.mock("@/lib/ask-quota", () => ({
  askSpendAllowed: async () => true,
  clientIp: () => "1.2.3.4",
  consumeAskQuota: (...a: unknown[]) => consume(...(a as [])),
  hashIp: () => "hash",
  recordAskSpend: async () => {},
  recordWebSearches: async () => {},
  webSearchAllowance: async () => 0,
}));
vi.mock("@/lib/ask-log", () => ({ recordAskQuestion: async () => {} }));
vi.mock("@/lib/day-brief", () => ({
  answerBriefQuestion: (...a: unknown[]) => answer(...a),
  CHAT_MAX_QUESTION: 400,
  isBriefTopic: () => true,
}));

const { POST, GET } = await import("../../app/api/brief/chat/route");

function post() {
  return new Request("http://x/api/brief/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify({ question: "what happened today?" }),
  });
}

beforeEach(() => {
  access.mockReset();
  consume.mockClear();
  answer.mockReset();
});

describe("POST /api/brief/chat gate", () => {
  it("answers a locked visitor with the gate and no quota or model call", async () => {
    access.mockResolvedValue({ allowed: false, accountId: null, gate: "signin" });
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ available: false, gate: "signin" });
    expect(consume).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });

  it("keys a holder's quota on the account id", async () => {
    access.mockResolvedValue({ allowed: true, accountId: "42", via: "points" });
    answer.mockResolvedValue({
      answer: "ok",
      sources: [],
      available: true,
      meta: { webSearches: 0, webSources: 0, costMicrousd: 0, answered: true, market: false, feedSources: 0, recordSources: 0, provider: null, model: null },
    });
    const res = await POST(post());
    expect(await res.json()).toMatchObject({ answer: "ok", available: true });
    expect(consume).toHaveBeenCalledWith("acct:42");
  });

  it("GET reports the gate", async () => {
    access.mockResolvedValue({ allowed: false, accountId: "42", gate: "no_points" });
    expect(await (await GET(new Request("http://x/api/brief/chat"))).json()).toEqual({ available: false, gate: "no_points" });
  });
});
