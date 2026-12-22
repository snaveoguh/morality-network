import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRiskStore } from "./helpers/memory-risk-store";

const h = vi.hoisted(() => ({
  store: null as unknown as import("./helpers/memory-risk-store").MemoryRiskStore,
  authorized: true,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/operator-auth", () => ({
  verifyOperatorAuth: async () => (h.authorized ? null : Response.json({ error: "Unauthorized" }, { status: 401 })),
}));
vi.mock("@/lib/trading/risk-store", () => ({ get postgresRiskStore() { return h.store; } }));
vi.mock("../trading/risk-store", () => ({ get postgresRiskStore() { return h.store; } }));

const route = await import("../../app/api/trading/kill-switch/route");
const watchdog = await import("../../app/api/trading/watchdog/route");
const key = "mainnet:0xabc";
const post = (body: unknown) =>
  route.POST(new Request("https://x/api", { method: "POST", body: JSON.stringify(body) }));

beforeEach(async () => {
  h.store = new MemoryRiskStore();
  h.authorized = true;
  await h.store.patch(key, { nav: 0.95, peakNav: 1, dayStartNav: 1, heartbeatAt: new Date() });
  vi.stubEnv("TRADER_KILL_SWITCH_ENABLED", "true");
  for (const method of ["warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/trading/kill-switch", () => {
  it("needs operator auth for reading and writing", async () => {
    h.authorized = false;
    expect((await route.GET(new Request("https://x"))).status).toBe(401);
    expect((await post({ action: "close-all", confirm: "CLOSE ALL" })).status).toBe(401);
    expect(h.store.rows.get(key)!.halted).toBe(false);
  });

  it("reports percentages, never balances", async () => {
    const body = await (await route.GET(new Request("https://x"))).json();
    expect(body.accounts).toMatchObject([{ dailyLossPct: 0.05, workerAlive: true }]);
    expect(JSON.stringify(body)).not.toMatch(/equity/i);
  });

  it("close-all needs the confirmation, then halts and queues the request", async () => {
    expect((await post({ action: "close-all" })).status).toBe(400);
    expect((await post({ action: "close-all", confirm: "CLOSE ALL" })).status).toBe(202);
    expect(h.store.rows.get(key)).toMatchObject({ halted: true, haltKind: "close-all", closeAllStatus: "requested" });
    expect((await post({ action: "resume" })).status).toBe(409);
  });

  it("says when the worker is not there to carry it out", async () => {
    await h.store.patch(key, { heartbeatAt: new Date(0) });
    const body = await (await post({ action: "close-all", confirm: "CLOSE ALL" })).json();
    expect(body.warning).toContain("main wallet");
  });

  it("halts and resumes", async () => {
    await post({ action: "halt", reason: "news" });
    expect(h.store.rows.get(key)).toMatchObject({ halted: true, haltReason: "news" });
    await post({ action: "resume" });
    expect(h.store.rows.get(key)).toMatchObject({ halted: false, rebaseline: true });
  });

  it("refuses instead of pretending when the flag is off or the account is ambiguous", async () => {
    await h.store.patch("testnet:0xabc", {});
    expect((await post({ action: "halt" })).status).toBe(409);
    expect((await post({ action: "halt", account: key })).status).toBe(200);
    vi.stubEnv("TRADER_KILL_SWITCH_ENABLED", "");
    expect((await post({ action: "halt", account: key })).status).toBe(409);
  });
});

describe("/api/trading/watchdog", () => {
  const status = async () => (await watchdog.GET(new Request("https://x"))).status;
  it("is 200 only while a worker is reporting", async () => {
    expect(await status()).toBe(200);
    await h.store.patch(key, { heartbeatAt: new Date(Date.now() - 3_600_000) });
    expect(await status()).toBe(503);
    h.store.rows.clear();
    expect(await status()).toBe(503);
    h.store.down = true;
    expect(await status()).toBe(503);
  });
});
