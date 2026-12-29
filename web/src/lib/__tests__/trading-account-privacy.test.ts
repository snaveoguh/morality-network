import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The trading bot's account is operator only. Every made-up figure below is a
// canary: if a route sends one to a signed-out visitor or to a signed-in
// wallet that is not on the operator list, these tests fail. The operator
// must still get them.
const OPERATOR = "0x00000000000000000000000000000000000000aa";
const VISITOR = "0x00000000000000000000000000000000000000bb";
const BOT_WALLET = "0x00000000000000000000000000000000000000cc";
const SECRET = "test-cron-secret";

const C = vi.hoisted(() => ({
  balance: 71234.56,
  unrealised: 717.17,
  realised: 818.18,
  notional: 9191.91,
  market: "CANARYCOIN",
  vaultWei: "424242424242424242",
}));
const CANARIES = ["71234.56", "717.17", "818.18", "9191.91", C.market, C.vaultWei, BOT_WALLET, "CANARY-ERROR"];

const session = vi.hoisted(() => ({ address: undefined as string | undefined }));
const runtime = vi.hoisted(() => ({ worker: false }));

vi.mock("@/lib/session", () => ({ getSession: async () => session }));
vi.mock("@/lib/runtime-mode", () => ({
  isWorkerTraderRuntime: () => runtime.worker,
  isWorkerAgentRuntime: () => false,
}));
vi.mock("@/lib/server/indexer-backend", () => ({
  getIndexerBackendUrl: () => "http://indexer.invalid",
  hasIndexerBackend: () => false,
}));
vi.mock("@/lib/terminal-subscription", () => ({ getTerminalSubscriptionStatus: async () => ({ account: { unlocked: true } }) }));

const performance = vi.hoisted(() => () => ({
  timestamp: 1,
  executionVenue: "hyperliquid-perp",
  dryRun: false,
  account: "0x00000000000000000000000000000000000000cc",
  performanceFeeBps: 500,
  readiness: { liveReady: true, reasons: [], balances: [{ symbol: "USDC", formatted: `$${C.balance}` }] },
  totals: { openPositions: 1, closedPositions: 1, unrealizedPnlUsd: C.unrealised, realizedPnlUsd: C.realised, deployedUsd: C.notional },
  open: [{ position: { marketSymbol: C.market, entryNotionalUsd: C.notional }, unrealizedPnlUsd: C.unrealised }],
  closed: [],
}));

vi.mock("@/lib/trading/engine", () => ({
  getTraderPerformanceByRunner: async () => ({ primary: performance(), parallel: [{ runnerId: "p", label: "p", performance: performance() }] }),
  listTraderPositionsByRunner: async () => ({ primary: [{ status: "open", marketSymbol: C.market }], parallel: [] }),
  getTraderReadinessByRunner: async () => ({ primary: performance().readiness, parallel: [] }),
  redactedConfigSummary: () => ({}),
}));
vi.mock("@/lib/server/runtime-backend", () => ({
  fetchPersistedTraderState: async () => ({
    performance: performance(),
    parallelPerformance: [{ runnerId: "p", label: "p", performance: performance() }],
    config: {},
    updatedAt: 1,
  }),
  fetchPersistedSwarmState: async () => null,
}));
vi.mock("@/lib/vault", () => ({ fetchVaultOverview: async () => ({ enabled: true, totalManagedAssetsWei: C.vaultWei, funders: [] }) }));
vi.mock("@/lib/trading/vault-rail", () => ({
  fetchVaultRailOverview: async () => ({ enabled: true, totalAssetsEthWei: C.vaultWei }),
}));
vi.mock("@/lib/trading/config", () => {
  const config = {
    executionVenue: "hyperliquid-perp",
    dryRun: false,
    performanceFeeBps: 500,
    risk: {},
    hyperliquid: { minAccountValueUsd: 10, watchMarkets: [] },
    vaultRail: { enabled: true },
    positionStorePath: "x",
  };
  return { getTraderConfig: () => config, getParallelBaseConfig: () => null };
});
vi.mock("@/lib/trading/clients", () => ({ createTraderClients: () => ({ address: "0x00000000000000000000000000000000000000cc" }) }));
vi.mock("@/lib/trading/hyperliquid", () => ({
  resolveHyperliquidAccountAddress: () => "0x00000000000000000000000000000000000000cc",
  fetchHyperliquidAccountValueUsd: async () => C.balance,
  fetchHyperliquidLivePositions: async () => [
    { symbol: C.market, marketId: 1, isShort: false, size: "2", leverage: 2, entryPriceUsd: 4000, positionValueUsd: C.notional, unrealizedPnlUsd: C.unrealised },
  ],
  fetchOpenFillTimes: async () => new Map(),
  fetchCloseFills: async () => [],
  getHyperliquidClients: () => ({ infoClient: { userFillsByTime: async () => [] } }),
}));
vi.mock("@/lib/db/trade-decisions", () => ({
  getOpenForWallet: async () => [],
  getRecentClosedForWallets: async () => [],
  findOpenByWalletSymbol: async () => null,
}));
vi.mock("@/lib/db", () => ({
  dbReachable: async () => true,
  sql: (strings: TemplateStringsArray) =>
    Promise.resolve(strings.join("?").includes("AS open") ? [{ open: 1 }] : [{ trades: 3, pnl_usd: String(C.realised), unpriced: 0 }]),
}));
vi.mock("@/lib/server/ai-telemetry", () => ({
  fetchAIUsageSummary: async () => ({ totals: { estimatedCostUsd: 12.34, invocations: 5, totalTokens: 6 } }),
}));
vi.mock("@/lib/trading/position-store", () => ({
  PositionStore: class {
    async load() {}
    getAll() { return []; }
    async getAllWithLegacy() { return []; }
    getOpen() { return [1]; }
  },
}));
vi.mock("@/lib/trading/trade-journal", () => ({
  positionsToJournal: () => [{ symbol: C.market, pnlUsd: C.realised }],
  computePerformanceMetrics: () => ({ realizedPnlUsd: C.realised }),
}));
vi.mock("@/lib/trading/self-learning", () => ({ generateLearningReport: () => ({ pnl: C.realised }) }));

for (const id of ["scanner", "swarm", "coordinator", "trader", "scalper", "governance"]) vi.doMock(`@/lib/agents/${id}`, () => ({}));
vi.mock("@/lib/agents/nounirl", () => ({ buildNounIrlAgentSnapshot: () => ({}) }));
vi.mock("@/lib/agents/core", () => ({
  getAgentSoulSummary: () => ({}),
  agentRegistry: {
    ensureInitialized: () => {},
    listAll: () => [
      { id: "trader", name: "Trader", status: "running", stats: { realizedPnlUsd: C.realised, unrealizedPnlUsd: C.unrealised, deployedUsd: C.notional }, errors: ["CANARY-ERROR"] },
      { id: "scalper", name: "Scalper", status: "running", stats: { totalPnlUsd: C.realised }, errors: ["CANARY-ERROR"] },
      { id: "coordinator", name: "Coordinator", status: "running", stats: { traderLossCount: C.realised, tradePaused: 1, contradictionsSeen: 4 }, errors: [] },
    ],
  },
}));

type Get = (request: Request) => Promise<Response>;
const get = async (path: string, load: () => Promise<unknown>, headers: Record<string, string> = {}) => {
  const { GET } = (await load()) as { GET: Get };
  const res = await GET(new Request(`https://example.test${path}`, { headers }));
  return { status: res.status, cache: res.headers.get("cache-control") ?? "", text: await res.text() };
};

// `open` routes answer everyone with a reduced body; the rest refuse.
const ROUTES: Array<{ path: string; load: () => Promise<unknown>; open: boolean }> = [
  { path: "/api/trading/metrics", load: () => import("@/app/api/trading/metrics/route"), open: true },
  { path: "/api/trading/metrics-v2", load: () => import("@/app/api/trading/metrics-v2/route"), open: true },
  { path: "/api/hyperstructure", load: () => import("@/app/api/hyperstructure/route"), open: true },
  { path: "/api/agents", load: () => import("@/app/api/agents/route"), open: true },
  { path: "/api/trading/journal", load: () => import("@/app/api/trading/journal/route"), open: false },
  { path: "/api/trading/performance", load: () => import("@/app/api/trading/performance/route"), open: false },
  { path: "/api/trading/learning", load: () => import("@/app/api/trading/learning/route"), open: false },
];

const leaked = (text: string) => CANARIES.filter((c) => text.toLowerCase().includes(c.toLowerCase()));

beforeEach(() => {
  // operator-auth lets everyone in outside production.
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("OPERATOR_ADDRESSES", OPERATOR);
  vi.stubEnv("GOD_MODE_ADDRESSES", "");
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("TRADER_WALLET", BOT_WALLET);
  vi.stubEnv("AGENT_BRIDGE_URL", "");
  session.address = undefined;
  runtime.worker = false;
});
afterEach(() => vi.unstubAllEnvs());

describe.each(ROUTES)("$path", ({ path, load, open }) => {
  it.each([
    ["signed out", undefined],
    ["signed in, not the operator", VISITOR],
  ])("%s: no account figures", async (_who, address) => {
    session.address = address;
    // Asking about their own wallet must not open anything either.
    const res = await get(`${path}?account=${VISITOR}`, load);
    expect(leaked(res.text)).toEqual([]);
    expect(res.status).toBe(open ? 200 : address ? 403 : 401);
  });

  it("operator: gets figures, and the response is never cached", async () => {
    session.address = OPERATOR;
    const res = await get(path, load);
    expect(res.status).toBe(200);
    expect(leaked(res.text).length).toBeGreaterThan(0);
    expect(res.cache).toContain("no-store");
    expect(res.cache).not.toContain("public");
  });

  it("wrong bearer secret: no account figures; right one: figures", async () => {
    expect(leaked((await get(path, load, { authorization: "Bearer nope" })).text)).toEqual([]);
    expect(leaked((await get(path, load, { authorization: `Bearer ${SECRET}` })).text).length).toBeGreaterThan(0);
  });
});

describe("worker mode", () => {
  it("/api/trading/metrics does not pass on the persisted state", async () => {
    runtime.worker = true;
    const load = ROUTES[0].load;
    expect(leaked((await get("/api/trading/metrics", load)).text)).toEqual([]);
    session.address = OPERATOR;
    expect(leaked((await get("/api/trading/metrics", load)).text)).toContain("818.18");
  });
});

describe("reduced responses", () => {
  it("say why, so a page can offer sign-in or another wallet", async () => {
    const load = ROUTES[1].load;
    const out = JSON.parse((await get("/x", load)).text);
    expect(out).toMatchObject({ restricted: true, performance: null, vault: null, access: { operator: false, reason: "signin" } });
    session.address = VISITOR;
    expect(JSON.parse((await get("/x", load)).text).access.reason).toBe("not-operator");
  });

  it("hyperstructure keeps the inference cost and gives no verdict on profit", async () => {
    const body = JSON.parse((await get("/x", ROUTES[2].load)).text);
    expect(body.inference.estimatedCostUsd).toBe(12.34);
    expect(body.trading).toBeNull();
    expect(body.flywheel).toBeNull();
  });

  it("agents keep their status and unrelated counts", async () => {
    const { agents } = JSON.parse((await get("/x", ROUTES[3].load)).text);
    expect(agents.map((a: { status: string }) => a.status)).toEqual(["running", "running", "running"]);
    expect(agents[0].stats).toEqual({});
    expect(agents[2].stats).toEqual({ contradictionsSeen: 4 });
  });
});

describe("daily email", () => {
  it("does not read or mention the account", async () => {
    vi.stubEnv("RESEND_API_KEY", "test");
    vi.stubEnv("NEWSLETTER_RECIPIENTS", "reader@example.test");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    const calls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body ?? "") });
      return Response.json(String(url).includes("performance") ? { totalPnlUsd: C.realised, openPositions: 7 } : { items: [], id: "1" });
    });
    try {
      vi.resetModules();
      const { POST } = await import("@/app/api/newsletter/send/route");
      const request = new Request("https://example.test/api/newsletter/send", { method: "POST", headers: { authorization: `Bearer ${SECRET}` } });
      const res = await POST(request as Parameters<typeof POST>[0]);
      expect(res.status).toBe(200);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls.some((c) => c.url.includes("/api/trading/"))).toBe(false);
    const sent = calls.find((c) => c.url.includes("resend"))!.body;
    expect(leaked(sent)).toEqual([]);
    expect(sent).not.toMatch(/P&L|Win Rate|open positions/i);
  });
});
