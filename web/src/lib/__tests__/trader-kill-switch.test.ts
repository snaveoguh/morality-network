import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newAgentCloid } from "../trading/agent-cloid";
import { resetAlertCooldowns, sendTraderAlert, type TraderAlert } from "../trading/alerts";
import { closeAllPositions, pollCloseAll } from "../trading/close-all";
import { netExternalFlow, type LedgerUpdate } from "../trading/equity-nav";
import { DEFAULT_GUARDS, readGuards } from "../trading/guards";
import { createRiskGuard, riskAccountKey } from "../trading/risk-guard";
import type { TraderExecutionConfig } from "../trading/types";
import { recordHeartbeat, reportDowntime } from "../trading/heartbeat";
import { checkHeartbeats } from "../trading/watchdog";
import { FakeExchange } from "./helpers/fake-exchange";
import { MemoryRiskStore } from "./helpers/memory-risk-store";

const account = `0x${"22".repeat(20)}` as const;
const config = {
  dryRun: false,
  executionVenue: "hyperliquid-perp",
  privateKey: `0x${"11".repeat(32)}`,
  hyperliquid: { accountAddress: account, isTestnet: false },
  guards: { ...DEFAULT_GUARDS, killSwitch: true },
} as unknown as TraderExecutionConfig;
const key = riskAccountKey(config);
const DAY = 86_400_000;

let hl: FakeExchange;
let store: MemoryRiskStore;
let alerts: TraderAlert[];
const alert = async (a: TraderAlert) => void alerts.push(a);
/** A new guard each time: nothing may depend on process memory. */
const check = () => createRiskGuard(config, { port: hl, store, alert, sleep: async () => {} }).check();
const step = (equity: number, ms = 120_000) => {
  hl.now += ms;
  hl.accountValueUsd = equity;
  return check();
};
const flow = (delta: LedgerUpdate["delta"], time = hl.now + 1_000) => void hl.ledger.push({ time, delta });

beforeEach(() => {
  hl = new FakeExchange();
  hl.now = Date.parse("2026-12-22T10:00:00Z");
  hl.accountValueUsd = 1_000;
  store = new MemoryRiskStore();
  alerts = [];
  vi.stubEnv("AGENT_PRIVATE_KEY", config.privateKey);
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("limits", () => {
  it("defaults to 3% a day and 15% from the peak, and refuses 3 for 0.03", () => {
    expect(readGuards({ TRADER_KILL_SWITCH_ENABLED: "true", TRADER_DAILY_LOSS_LIMIT_PCT: "3", TRADER_MAX_DRAWDOWN_PCT: "0" })).toMatchObject({
      killSwitch: true, dailyLossLimitPct: 0.03, maxDrawdownPct: 0.15,
    });
  });

  it("halts at the daily loss limit, alerts once, and stays halted after restarts", async () => {
    expect(await check()).toEqual({ allowed: true });
    expect(await step(975)).toEqual({ allowed: true });
    expect(await step(969)).toMatchObject({ allowed: false });
    expect(await step(1_000)).toMatchObject({ allowed: false }); // recovery does not lift it
    expect(await step(1_000, DAY)).toMatchObject({ allowed: false }); // nor does a new day
    expect(alerts.filter((a) => a.kind === "halt")).toHaveLength(1);
    expect(await createRiskGuard(config, { port: hl, store, alert }).entryGate()).toMatchObject({ allowed: false });
  });

  it("counts a loss made while the worker was down overnight", async () => {
    await check();
    expect(await step(950, DAY)).toMatchObject({ allowed: false });
  });

  it("halts on a slow drawdown that never breaks the daily limit", async () => {
    await check();
    let equity = 1_000;
    let gate = await step(equity);
    let days = 0;
    while (gate.allowed && days < 20) {
      equity *= 0.98;
      gate = await step(equity, DAY);
      days += 1;
    }
    expect(gate).toMatchObject({ allowed: false, reason: expect.stringContaining("drawdown") });
    expect(days).toBe(9); // 0.98^9 = 0.834, the first below 0.85
  });

  it("starts counting again after a resume", async () => {
    await check();
    await step(900);
    await store.patch(key, { halted: false, rebaseline: true });
    expect(await step(900)).toEqual({ allowed: true });
    expect(await step(890)).toEqual({ allowed: true });
    expect(await step(870)).toMatchObject({ allowed: false });
  });
});

describe("deposits and withdrawals", () => {
  it("a withdrawal is not a loss, and a loss is not hidden by a deposit", async () => {
    await check();
    flow({ type: "withdraw", usdc: "499", fee: "1", nonce: 1 });
    expect(await step(500)).toEqual({ allowed: true });
    flow({ type: "deposit", usdc: "1000" });
    expect(await step(1_500)).toEqual({ allowed: true });
    flow({ type: "deposit", usdc: "500" });
    expect(await step(1_900)).toMatchObject({ allowed: false }); // lost 100 of 2,000 = 5%
  });

  it("a deposit the ledger lists late does not become a false peak", async () => {
    await check();
    expect(await step(2_000)).toEqual({ allowed: true }); // money is there, ledger is not
    flow({ type: "deposit", usdc: "1000" }, hl.now - 1_000);
    expect(await step(2_000)).toEqual({ allowed: true });
    expect(store.rows.get(key)).toMatchObject({ nav: 1, peakNav: 1 });
  });

  it("accepts a real gain once it is confirmed", async () => {
    await check();
    await step(1_050);
    await step(1_050);
    expect(store.rows.get(key)!.nav).toBeCloseTo(1.05);
  });

  it("a withdrawal the ledger lists a moment late does not halt", async () => {
    await check();
    hl.now += 120_000;
    hl.accountValueUsd = 500;
    const listed = hl.now - 1_000;
    const guard = createRiskGuard(config, {
      port: hl, store, alert,
      sleep: async () => flow({ type: "withdraw", usdc: "500", fee: "0", nonce: 1 }, listed),
    });
    expect(await guard.check()).toEqual({ allowed: true });
  });

  it("moving money between spot and perp is neutral", async () => {
    await check();
    hl.spotUsd = 400;
    flow({ type: "accountClassTransfer", usdc: "400", toPerp: false });
    expect(await step(600)).toEqual({ allowed: true });
    expect(store.rows.get(key)!.nav).toBe(1);
  });

  it("reads direction from the addresses, ignores transfers to self, names unknown types", () => {
    const other = `0x${"33".repeat(20)}`;
    const send = (user: string, destination: string) => ({
      time: 1, delta: { type: "send", user, destination, token: "USDC:0xabc", amount: "10", fee: "0", feeToken: "USDC", sourceDex: "", destinationDex: "xyz" },
    });
    expect(netExternalFlow([send(account, account)], account).netUsd).toBe(0);
    expect(netExternalFlow([send(account, other)], account).netUsd).toBe(-10);
    expect(netExternalFlow([send(other, account)], account.toUpperCase().replace("0X", "0x")).netUsd).toBe(10);
    expect(netExternalFlow([{ time: 1, delta: { type: "liquidation" } }, { time: 1, delta: { type: "mystery" } }], account)).toEqual({ netUsd: 0, unknown: ["mystery"] });
  });
});

describe("when the limit cannot be checked", () => {
  it.each([
    ["the database is down", () => void (store.down = true)],
    ["Hyperliquid cannot be read", () => hl.failNext("readAccount")],
    ["a builder dex is missing from equity", () => void (hl.failedDexes = ["xyz"])],
  ])("blocks entries: %s", async (_name, breakIt) => {
    await check();
    breakIt();
    expect(await check()).toMatchObject({ allowed: false });
    expect(alerts).toHaveLength(1);
    expect(store.rows.get(key)!.halted).toBe(false); // one bad read is not a permanent halt
  });
});

describe("fills", () => {
  it("alerts once per liquidation, across restarts", async () => {
    vi.useFakeTimers({ now: hl.now });
    hl.setPosition("ETH", 0.1, 4_000);
    hl.applyFill({ symbol: "ETH", isBuy: false, size: 0.1, px: 3_300, taker: true, liquidated: true });
    await createRiskGuard(config, { port: hl, store, alert }).syncFills();
    await createRiskGuard(config, { port: hl, store, alert }).syncFills();
    vi.useRealTimers();
    expect(alerts.filter((a) => a.kind === "liquidation")).toHaveLength(1);
  });
});

describe("close-all", () => {
  const deps = () => ({ port: hl, alert, slippageBps: 1_000, sleep: async () => {} });
  const request = () =>
    store.patch(key, { halted: true, haltKind: "close-all", closeAllStatus: "requested", closeAllRequestedAt: new Date(hl.now) });
  const poll = (cfg = config) => pollCloseAll(cfg, { port: hl, store, alert, sleep: async () => {}, now: () => hl.now });

  beforeEach(() => {
    hl.setPosition("ETH", 0.0162, 4_000);
    hl.setPosition("BTC", -0.00065, 99_000);
  });

  it("cancels every resting entry, closes everything, then clears our stops", async () => {
    hl.addOrder({ symbol: "ETH", isBuy: true }); // placed by hand
    hl.addOrder({ symbol: "ETH", cloid: newAgentCloid("engine", "stop"), isTrigger: true, isStop: true, reduceOnly: true, triggerPx: 3_840 });
    const result = await closeAllPositions(deps());
    expect(result).toMatchObject({ flat: true, closed: ["ETH", "BTC"], errors: [] });
    expect(hl.positions.size).toBe(0);
    expect(hl.orders).toEqual([]);
    const firstClose = hl.calls.indexOf("marketClose");
    expect(hl.calls.slice(0, firstClose)).toContain("cancel");
    expect(hl.calls.slice(0, firstClose).filter((c) => c === "cancel")).toHaveLength(1); // stops stay until flat
  });

  it("works in dry run, runs once, and reports", async () => {
    await request();
    expect(await poll({ ...config, dryRun: true })).toMatchObject({ flat: true });
    expect(await poll()).toBeNull();
    expect(store.rows.get(key)).toMatchObject({ closeAllStatus: "done", halted: true });
    expect(alerts.at(-1)).toMatchObject({ kind: "close-all", severity: "warning" });
  });

  it("keeps trying until flat, and says it has not finished", async () => {
    await request();
    hl.failNext("marketClose", 6);
    expect(await poll()).toMatchObject({ flat: false, remaining: ["ETH", "BTC"] });
    expect(alerts.at(-1)).toMatchObject({ severity: "critical" });
    expect(await poll()).toMatchObject({ flat: true });
  });

  it("continues after the worker died half-way", async () => {
    await request();
    await store.patch(key, { closeAllStatus: "running", closeAllClaimedAt: new Date(hl.now) });
    expect(await poll()).toBeNull();
    hl.now += 3 * 60_000;
    expect(await poll()).toMatchObject({ flat: true });
  });

  it("drops a request nobody handled for 30 minutes but leaves trading halted", async () => {
    await request();
    hl.now += 31 * 60_000;
    expect(await poll()).toBeNull();
    expect(hl.positions.size).toBe(2);
    expect(store.rows.get(key)).toMatchObject({ closeAllStatus: "expired", halted: true });
  });

  it("does nothing with the flag off or without a key", async () => {
    await request();
    expect(await poll({ ...config, guards: DEFAULT_GUARDS })).toBeNull();
    vi.stubEnv("AGENT_PRIVATE_KEY", "");
    vi.stubEnv("PRIVATE_KEY", "");
    expect(await poll()).toBeNull();
    expect(hl.positions.size).toBe(2);
  });
});

describe("worker downtime", () => {
  const at = () => ({ store, alert, now: () => hl.now });

  it("alerts once while the worker is silent and again when it returns", async () => {
    await recordHeartbeat(config, at());
    hl.now += 5 * 60_000;
    expect(await checkHeartbeats(at())).toMatchObject([{ stale: false }]);
    hl.now += 6 * 60_000;
    await checkHeartbeats(at());
    expect(await checkHeartbeats(at())).toMatchObject([{ stale: true }]);
    expect(alerts).toHaveLength(1);
    hl.now += 15 * 3_600_000;
    expect(await reportDowntime(config, at())).toBeGreaterThan(15 * 3_600_000);
    expect(alerts.at(-1)!.title).toContain("15.2 hours");
  });

  it("writes nothing with the flags off", async () => {
    await recordHeartbeat({ ...config, guards: DEFAULT_GUARDS }, at());
    expect(store.rows.size).toBe(0);
  });
});

describe("alert channel", () => {
  const sample: TraderAlert = { kind: "halt", severity: "critical", title: "halted" };
  beforeEach(resetAlertCooldowns);

  it("only logs by default", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await sendTraderAlert(sample);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it("emails once per cooldown, and never throws when sending fails", async () => {
    vi.stubEnv("TRADER_ALERTS_CHANNEL", "email");
    vi.stubEnv("RESEND_API_KEY", "key");
    vi.stubEnv("TRADER_ALERT_EMAIL_TO", "ops@example.com");
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    await sendTraderAlert(sample); // fails, so it does not start the cooldown
    await sendTraderAlert(sample);
    await sendTraderAlert(sample);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
