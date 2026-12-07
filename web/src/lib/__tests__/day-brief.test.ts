import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedItem } from "../rss";

const feed: FeedItem[] = [];
const generate = vi.fn();
let aiAvailable = true;

vi.mock("../rss", () => ({ fetchAllFeeds: async () => feed }));
vi.mock("../ai-provider", () => ({ generateTextForTask: (...args: unknown[]) => generate(...args) }));
vi.mock("../ai-models", () => ({ hasAIProviderForTask: () => aiAvailable }));
// Market facts are network-bound; the detector stays real.
const marketFacts = vi.fn<(question: string) => Promise<Array<{ text: string; source: unknown }>>>(async () => []);
vi.mock("../ask-markets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ask-markets")>()),
  loadMarketFacts: (q: string) => marketFacts(q),
}));

const { selectBriefStories, getDayBrief, answerBriefQuestion, chatAnswerFromReply, chatSystem } = await import(
  "../day-brief"
);
const { redactQuestion } = await import("../ask-log");
const {
  consumeAskQuota,
  webSearchAllowance,
  recordWebSearches,
  memoryAskStore,
  hashIp,
  clientIp,
  askSpendAllowed,
  recordAskSpend,
} = await import("../ask-quota");
const { isMarketQuestion, coinsInQuestion } = await import("../ask-markets");
const { extractAnthropicWeb, isCurrentClaudeModel } = await vi.importActual<typeof import("../ai-provider")>(
  "../ai-provider",
);

const NOW = Date.parse("2026-11-02T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toUTCString();

function item(id: string, over: Partial<FeedItem> = {}): FeedItem {
  return {
    id,
    title: `Story ${id}`,
    link: `https://example.com/${id}`,
    description: "",
    pubDate: hoursAgo(1),
    source: `Outlet ${id}`,
    sourceUrl: "https://example.com",
    category: "World",
    ...over,
  };
}

describe("selectBriefStories", () => {
  it("keeps the last 24 hours, most-covered first", () => {
    const items = [
      item("old", { pubDate: hoursAgo(30) }),
      item("one", { pubDate: hoursAgo(1) }),
      item("wide", { pubDate: hoursAgo(5), sourceNames: ["a", "b", "c"] }),
      item("pinned", { datedAtFetch: true }),
    ];
    expect(selectBriefStories(items, "all", NOW).map((s) => s.id)).toEqual(["wide", "one"]);
  });

  it("keeps crypto and market stories out of the default brief", () => {
    const items = [item("btc", { category: "Crypto", title: "Bitcoin hits a new high" }), item("news")];
    expect(selectBriefStories(items, "all", NOW).map((s) => s.id)).toEqual(["news"]);
    expect(selectBriefStories(items, "business", NOW).map((s) => s.id)).toEqual(["btc"]);
  });

  it("UK politics needs a UK politics story", () => {
    const items = [
      item("uk", { category: "Politics", title: "Starmer faces Commons vote" }),
      item("us", { category: "Politics", title: "Senate passes budget" }),
    ];
    expect(selectBriefStories(items, "uk", NOW).map((s) => s.id)).toEqual(["uk"]);
  });
});

describe("getDayBrief", () => {
  beforeEach(() => {
    feed.length = 0;
    generate.mockReset();
    aiAvailable = true;
    vi.setSystemTime(NOW);
  });

  it("drops points whose citations do not match a story", async () => {
    feed.push(item("a"), item("b"), item("c"));
    generate.mockResolvedValue({
      text: JSON.stringify({
        summary: "A busy day.",
        points: [
          { text: "Real point", cite: [1] },
          { text: "Made up", cite: [99] },
          { text: "Uncited", cite: [] },
          { text: "Another real one", cite: [2, 2, 3] },
        ],
        suggestions: ["What happened?"],
      }),
    });
    const brief = await getDayBrief("world");
    expect(brief.mode).toBe("ai");
    expect(brief.points.map((p) => p.text)).toEqual(["Real point", "Another real one"]);
    expect(brief.points[1].sources.map((s) => s.link)).toEqual(["https://example.com/b", "https://example.com/c"]);
  });

  it("falls back to the headlines when no AI is configured", async () => {
    aiAvailable = false;
    feed.push(item("a"), item("b"));
    const brief = await getDayBrief("tech"); // own cache key
    expect(brief.mode).toBe("headlines");
    expect(generate).not.toHaveBeenCalled();
  });

  it("falls back to the headlines when the model reply is unusable", async () => {
    feed.push(item("a"), item("b"));
    generate.mockResolvedValue({ text: "Sorry, I can't do that." });
    const brief = await getDayBrief("environment");
    expect(brief.mode).toBe("headlines");
  });
});

describe("answerBriefQuestion", () => {
  beforeEach(() => {
    feed.length = 0;
    generate.mockReset();
    aiAvailable = true;
  });

  it("returns the answer with only valid sources", async () => {
    feed.push(item("a"));
    generate.mockResolvedValue({ text: '{"answer": "Story a happened.", "cite": [1, 7]}' });
    const res = await answerBriefQuestion("What happened?", "all", []);
    expect(res.answer).toBe("Story a happened.");
    expect(res.sources).toHaveLength(1);
  });

  it("lets every provider try and leaves room for a reasoning model", async () => {
    feed.push(item("a"));
    generate.mockResolvedValue({ text: '{"answer": "Story a happened.", "cite": [1]}' });
    await answerBriefQuestion("What happened?", "all", []);
    const req = generate.mock.calls[0][0] as { maxTokens: number; maxAttempts?: number };
    expect(req.maxAttempts).toBeUndefined();
    expect(req.maxTokens).toBeGreaterThanOrEqual(1000);
  });

  it("fails rather than showing a cut-off JSON reply", async () => {
    feed.push(item("a"));
    generate.mockResolvedValue({ text: '{"' });
    await expect(answerBriefQuestion("What happened?", "all", [])).rejects.toThrow();
  });

  it("says it is offline without an AI provider", async () => {
    aiAvailable = false;
    const res = await answerBriefQuestion("Hi", "all", []);
    expect(res.available).toBe(false);
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("chatAnswerFromReply", () => {
  const pool = [item("a"), item("b")];

  it("salvages the answer from a reply cut off mid-JSON", () => {
    const res = chatAnswerFromReply('{"answer": "Ministers are expected to cut EV targets, \\"sources say\\".", "cite": [1', pool);
    expect(res.answer).toBe('Ministers are expected to cut EV targets, "sources say".');
    expect(res.sources).toEqual([]);
  });

  it("cites record facts numbered after the headlines, once per page", () => {
    const ledger = { title: "Claim Ledger: PMQs", source: "pooter world", link: "https://pooter.world/ledger", pubDate: "2026-12-02" };
    const res = chatAnswerFromReply('{"answer": "PMQs was on Wednesday 2 December.", "cite": [3, 4, 1]}', pool, [ledger, ledger]);
    expect(res.sources.map((s) => s.link)).toEqual(["https://pooter.world/ledger", "https://example.com/a"]);
  });

  it("rejects JSON debris and empty replies", () => {
    expect(() => chatAnswerFromReply('{"', pool)).toThrow();
    expect(() => chatAnswerFromReply("", pool)).toThrow();
    expect(() => chatAnswerFromReply('{"answer": "', pool)).toThrow();
  });

  it("shows a plain-text reply as is", () => {
    expect(chatAnswerFromReply("The headlines do not cover that.", pool).answer).toBe("The headlines do not cover that.");
  });
});

describe("answerBriefQuestion: web search and market data", () => {
  beforeEach(() => {
    feed.length = 0;
    generate.mockReset();
    marketFacts.mockReset();
    marketFacts.mockResolvedValue([]);
    aiAvailable = true;
  });

  it("offers web search only when there is an allowance, and says so in the prompt", async () => {
    feed.push(item("a"));
    generate.mockResolvedValue({ provider: "anthropic", model: "claude-haiku-5-5", text: '{"answer": "Story a happened.", "cite": [1]}' });
    await answerBriefQuestion("What happened?", "all", [], { webSearches: 2 });
    const withWeb = generate.mock.calls[0][0] as { webSearch?: { maxUses: number }; system: string };
    expect(withWeb.webSearch).toEqual({ maxUses: 2 });
    expect(withWeb.system).toContain("web_search");

    await answerBriefQuestion("What happened?", "all", []);
    const noWeb = generate.mock.calls[1][0] as { webSearch?: unknown; system: string };
    expect(noWeb.webSearch).toBeUndefined();
    expect(noWeb.system).not.toContain("web_search");
    expect(noWeb.system).toContain("Use ONLY the numbered items");
  });

  it("adds market facts after the record for market questions and cites them as pooter world", async () => {
    feed.push(item("a"));
    const coins = { title: "Coin tracker", source: "pooter world", link: "https://pooter.world/coins", pubDate: "2026-12-06", origin: "pooter world" };
    marketFacts.mockResolvedValue([{ text: "BTC price $90,000: -2.0% over 24 hours.", source: coins }]);
    generate.mockImplementation(async (req: { user: string }) => {
      const n = /(\d+)\. \[pooter world markets\] BTC/.exec(req.user)?.[1];
      return { provider: "anthropic", model: "claude-haiku-5-5", text: JSON.stringify({ answer: "BTC is down 2% today. Not advice.", cite: [Number(n)], answered: true }) };
    });
    const res = await answerBriefQuestion("is btc a buy here", "all", []);
    expect(marketFacts).toHaveBeenCalledOnce();
    const req = generate.mock.calls[0][0] as { system: string; user: string };
    expect(req.system).toContain("Never tell the reader to buy, sell or hold");
    expect(req.user).toContain("Market data on pooter world:");
    expect(res.sources).toEqual([coins]);
    expect(res.meta).toMatchObject({ market: true, answered: true, recordSources: 1, feedSources: 0, webSources: 0 });
  });

  it("does not load market data for other questions", async () => {
    feed.push(item("a"));
    generate.mockResolvedValue({ text: '{"answer": "Story a happened.", "cite": [1]}' });
    await answerBriefQuestion("When was the last PMQs?", "all", []);
    expect(marketFacts).not.toHaveBeenCalled();
  });

  it("returns web citations as labelled sources and counts the searches", async () => {
    feed.push(item("a"));
    generate.mockResolvedValue({
      provider: "anthropic",
      model: "claude-haiku-5-5",
      text: '{"answer": "From the web: the vote is on Tuesday.", "cite": [], "web": ["https://www.bbc.co.uk/news/1"], "answered": true}',
      web: { searches: 1, results: [{ url: "https://www.bbc.co.uk/news/1", title: "Vote on Tuesday" }], citations: [] },
    });
    const res = await answerBriefQuestion("When is the vote?", "all", [], { webSearches: 2 });
    expect(res.usedWeb).toBe(true);
    expect(res.sources).toEqual([
      { title: "Vote on Tuesday", source: "bbc.co.uk", link: "https://www.bbc.co.uk/news/1", pubDate: "", origin: "web" },
    ]);
    expect(res.meta).toMatchObject({ webSearches: 1, webSources: 1, provider: "anthropic", model: "claude-haiku-5-5" });
  });
});

describe("chatAnswerFromReply: source labelling and web citations", () => {
  const pool = [item("a"), item("b")];
  const web = {
    results: [
      { url: "https://example.org/x", title: "X result" },
      { url: "https://news.example.net/y", title: "Y result" },
    ],
    citations: [{ url: "https://news.example.net/y", title: "Y result" }],
  };

  it("labels our sources pooter world and search results web, ours first", () => {
    const res = chatAnswerFromReply('{"answer": "Both.", "cite": [1], "web": ["https://example.org/x"]}', pool, [], web);
    expect(res.sources.map((s) => [s.origin, s.source])).toEqual([
      ["pooter world", "Outlet a"],
      ["web", "news.example.net"],
      ["web", "example.org"],
    ]);
    expect(res.usedWeb).toBe(true);
  });

  it("drops web URLs no search returned", () => {
    const res = chatAnswerFromReply(
      '{"answer": "Made up.", "cite": [], "web": ["https://invented.example/z"]}',
      pool,
      [],
      { results: [], citations: [] },
    );
    expect(res.sources).toEqual([]);
    expect(res.usedWeb).toBe(false);
  });

  it("keeps inline citations when the model ignores the JSON format", () => {
    const res = chatAnswerFromReply("From the web, Y happened on Monday.", pool, [], web);
    expect(res.sources.map((s) => s.link)).toEqual(["https://news.example.net/y"]);
    expect(res.usedWeb).toBe(true);
  });

  it("reads the answered flag, defaulting to true", () => {
    expect(chatAnswerFromReply('{"answer": "We do not cover that.", "cite": [], "answered": false}', pool).answered).toBe(false);
    expect(chatAnswerFromReply('{"answer": "Story a happened.", "cite": [1]}', pool).answered).toBe(true);
  });

  it("asks for the web field only when web search is offered", () => {
    expect(chatSystem({ web: true, market: false })).toContain('"web"');
    expect(chatSystem({ web: false, market: false })).not.toContain('"web"');
    expect(chatSystem({ web: false, market: true })).toContain("Not financial advice.");
  });

  it("asks market questions for a lean, levels and what would flip it, from given numbers only", () => {
    const market = chatSystem({ web: true, market: true });
    expect(market).toContain('open the answer with "Not financial advice."');
    expect(market).toMatch(/bullish, bearish or mixed/);
    expect(market).toContain("support and resistance levels");
    expect(market).toContain("what would flip the view");
    expect(market).toContain("never invent one");
    expect(market).toContain("Never tell the reader to buy, sell or hold");
    expect(market).toContain("under 180 words");
    expect(market).toContain("analyst views");
    expect(market).not.toContain("never predict prices");
    const news = chatSystem({ web: true, market: false });
    expect(news).not.toContain("Not financial advice.");
    expect(news).toContain("under 120 words");
  });
});

describe("extractAnthropicWeb", () => {
  it("collects search results and inline citations, skipping failed searches", () => {
    const out = extractAnthropicWeb([
      { type: "server_tool_use", name: "web_search" },
      {
        type: "web_search_tool_result",
        content: [
          { type: "web_search_result", url: "https://a.example/1", title: "A" },
          { type: "web_search_result", url: "https://a.example/1", title: "A again" },
          { type: "web_search_result", url: "javascript:alert(1)", title: "bad" },
        ],
      },
      { type: "web_search_tool_result", content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" } },
      { type: "text", text: '{"answer": "A says so', citations: [{ type: "web_search_result_location", url: "https://a.example/1", title: "A" }] },
      { type: "text", text: '."}', citations: null },
    ]);
    expect(out.results).toEqual([{ url: "https://a.example/1", title: "A" }]);
    expect(out.citations).toEqual([{ url: "https://a.example/1", title: "A" }]);
  });

  it("knows which models reject temperature", () => {
    expect(isCurrentClaudeModel("claude-haiku-5-5")).toBe(true);
    expect(isCurrentClaudeModel("claude-haiku-4-5")).toBe(false);
    expect(isCurrentClaudeModel("claude-sonnet-4-6")).toBe(false);
  });
});

describe("redactQuestion", () => {
  it("removes emails, phone numbers, long digit strings and wallet addresses", () => {
    expect(redactQuestion("email me at jane.doe+news@example.co.uk please")).toBe("email me at [email] please");
    expect(redactQuestion("call 07700 900123 or +44 (0)20 7946 0958")).toBe("call [phone] or [phone]");
    expect(redactQuestion("my account 12345678 was charged")).toBe("my account [number] was charged");
    expect(redactQuestion("is 0x8729c70061739140ee6bE00A3875Cbf6d09A746C safe?")).toBe("is [address] safe?");
  });

  it("keeps years, prices and dates", () => {
    const q = "Was BTC above $100,000 in 2025 or on 12 03 2026?";
    expect(redactQuestion(q)).toBe(q);
  });
});

describe("ask quotas", () => {
  const limits = { perVisitor: 2, global: 3, webSearchesPerDay: 5, webSearchesPerQuestion: 2 };
  const now = Date.parse("2026-12-06T10:00:00Z");

  it("limits each visitor per day, without using up the site's quota", async () => {
    const store = memoryAskStore();
    expect(await consumeAskQuota("a", { store, limits, now })).toEqual({ ok: true });
    expect(await consumeAskQuota("a", { store, limits, now })).toEqual({ ok: true });
    expect(await consumeAskQuota("a", { store, limits, now })).toEqual({ ok: false, reason: "visitor" });
    expect(await store.get("2026-12-06", "global")).toBe(2);
    expect(await consumeAskQuota("b", { store, limits, now })).toEqual({ ok: true });
    expect(await consumeAskQuota("c", { store, limits, now })).toEqual({ ok: false, reason: "global" });
  });

  it("resets the next UTC day", async () => {
    const store = memoryAskStore();
    await consumeAskQuota("a", { store, limits, now });
    await consumeAskQuota("a", { store, limits, now });
    const tomorrow = now + 86_400_000;
    expect(await consumeAskQuota("a", { store, limits, now: tomorrow })).toEqual({ ok: true });
  });

  it("falls back to memory when the store fails", async () => {
    const broken = { increment: async () => Promise.reject(new Error("db down")), get: async () => 0 };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await consumeAskQuota("z", { store: broken, limits, now })).toEqual({ ok: true });
  });

  it("gives fewer web searches near the daily cap, and none when the counter cannot be read", async () => {
    const store = memoryAskStore();
    expect(await webSearchAllowance({ store, limits, now })).toBe(2);
    await recordWebSearches(4, { store, now });
    expect(await webSearchAllowance({ store, limits, now })).toBe(1);
    await recordWebSearches(1, { store, now });
    expect(await webSearchAllowance({ store, limits, now })).toBe(0);
    const broken = { increment: async () => 0, get: async () => Promise.reject(new Error("db down")) };
    expect(await webSearchAllowance({ store: broken, limits, now })).toBe(0);
  });

  it("keeps its own daily spend cap, and refuses when the counter cannot be read", async () => {
    const store = memoryAskStore();
    expect(await askSpendAllowed({ store, capMicrousd: 1_000, now })).toBe(true);
    await recordAskSpend(600, { store, now });
    expect(await askSpendAllowed({ store, capMicrousd: 1_000, now })).toBe(true);
    await recordAskSpend(400, { store, now });
    expect(await askSpendAllowed({ store, capMicrousd: 1_000, now })).toBe(false);
    expect(await askSpendAllowed({ store, capMicrousd: 1_000, now: now + 86_400_000 })).toBe(true);
    expect(await askSpendAllowed({ store, capMicrousd: 0, now })).toBe(false);
    const broken = { increment: async () => 0, get: async () => Promise.reject(new Error("db down")) };
    expect(await askSpendAllowed({ store: broken, capMicrousd: 1_000, now })).toBe(false);
  });

  it("hashes IPs with a salt and reads the real client IP", () => {
    expect(hashIp("1.2.3.4", "s1")).toBe(hashIp("1.2.3.4", "s1"));
    expect(hashIp("1.2.3.4", "s1")).not.toBe(hashIp("1.2.3.4", "s2"));
    expect(hashIp("1.2.3.4", "s1")).not.toContain("1.2.3.4");
    const req = new Request("https://pooter.world/api/brief/chat", {
      headers: { "cf-connecting-ip": "5.6.7.8", "x-forwarded-for": "9.9.9.9, 10.0.0.1" },
    });
    expect(clientIp(req)).toBe("5.6.7.8");
  });
});

describe("market questions", () => {
  it("spots crypto, market and ticker questions", () => {
    expect(isMarketQuestion("is btc a buy here")).toBe(true);
    expect(isMarketQuestion("what's $PEPE doing?")).toBe(true);
    expect(isMarketQuestion("How are markets reacting to the budget?")).toBe(true);
    expect(isMarketQuestion("When was the last PMQs?")).toBe(false);
    expect(isMarketQuestion("How long did the debate last?")).toBe(false);
  });

  it("picks the coins named, or BTC and ETH", () => {
    const coins = [
      { symbol: "btc", name: "Bitcoin" },
      { symbol: "eth", name: "Ethereum" },
      { symbol: "sol", name: "Solana" },
      { symbol: "op", name: "Optimism" },
    ];
    expect(coinsInQuestion("how is solana doing", coins).map((c) => c.symbol)).toEqual(["sol"]);
    expect(coinsInQuestion("what about $SOL?", coins).map((c) => c.symbol)).toEqual(["sol"]);
    expect(coinsInQuestion("is crypto up today", coins).map((c) => c.symbol)).toEqual(["btc", "eth"]);
  });
});
