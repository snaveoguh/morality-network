/**
 * The real SQL against a throwaway local Postgres. Skipped unless
 * TRADER_TEST_DATABASE_URL is set, and refused for anything but localhost:
 * dev and production share one database.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TRADER_TEST_DATABASE_URL;
const local = url ? ["localhost", "127.0.0.1"].includes(new URL(url).hostname) : false;

describe.skipIf(!local)("postgres risk store", () => {
  let store: typeof import("../trading/risk-store").postgresRiskStore;
  let sql: typeof import("../db").sql;
  const key = "testnet:0xtest";

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ sql } = await import("../db"));
    ({ postgresRiskStore: store } = await import("../trading/risk-store"));
    const migration = readFileSync(join(process.cwd(), "migrations/021_trader_risk_state.sql"), "utf-8");
    await sql.unsafe("CREATE SCHEMA IF NOT EXISTS pooter");
    await sql.unsafe(migration);
    await sql.unsafe(migration); // must be repeatable
    await sql`DELETE FROM pooter.trader_risk_state WHERE account_key = ${key}`;
    await sql`DELETE FROM pooter.hl_fills WHERE account_key = ${key}`;
  });
  afterAll(async () => {
    await sql?.end();
  });

  it("round-trips a state and writes only the patched fields", async () => {
    expect(await store.load(key)).toBeNull();
    await store.patch(key, { nav: 0.97, peakNav: 1, navDay: "2026-12-22", checkpointMs: 1_798_000_000_123 });
    await store.patch(key, { halted: true, haltKind: "daily-loss", haltedAt: new Date(5) });
    expect(await store.load(key)).toMatchObject({
      halted: true, haltKind: "daily-loss", haltedAt: new Date(5), nav: 0.97, navDay: "2026-12-22", checkpointMs: 1_798_000_000_123, pendingGain: false,
    });
    await store.patch(key, { haltKind: null, halted: false });
    expect(await store.load(key)).toMatchObject({ halted: false, haltKind: null, nav: 0.97 });
    expect((await store.list()).map((row) => row.accountKey)).toContain(key);
  });

  it("gives a close-all to exactly one claimant", async () => {
    await store.patch(key, { closeAllStatus: "requested" });
    const now = new Date();
    const claims = await Promise.all([1, 2, 3].map(() => store.claimCloseAll(key, now, new Date(now.getTime() - 1_000))));
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await store.claimCloseAll(key, now, new Date(now.getTime() + 1_000))).toBe(true); // dead worker
  });

  it("claims a downtime alert once per outage", async () => {
    const beat = new Date(1_000_000);
    const old = new Date(0);
    await store.patch(key, { heartbeatAt: beat, downtimeAlertedAt: null });
    expect(await store.claimDowntimeAlert(key, new Date(2_000_000), old)).toBe(true);
    expect(await store.claimDowntimeAlert(key, new Date(2_100_000), old)).toBe(false);
    await store.patch(key, { heartbeatAt: new Date(3_000_000) });
    expect(await store.claimDowntimeAlert(key, new Date(4_000_000), old)).toBe(true);
  });

  it("stores each fill once with its liquidity", async () => {
    const fill = { tid: 987654321012345, oid: 1, cloid: null, symbol: "ETH", isBuy: true, px: 4_000, size: 0.01, time: 1_798_000_000_000, closedPnl: 0, fee: 0.006, feeToken: "USDC", taker: false, dir: "Open Long", liquidated: false };
    expect(await store.latestFillMs(key)).toBeNull();
    expect(await store.insertFills(key, [fill])).toEqual([fill]);
    expect(await store.insertFills(key, [fill, { ...fill, tid: 2, taker: true }])).toMatchObject([{ tid: 2 }]);
    expect(await store.latestFillMs(key)).toBe(fill.time);
    const rows = await sql`SELECT liquidity FROM pooter.hl_fills WHERE account_key = ${key} ORDER BY tid`;
    expect(rows.map((row) => row.liquidity)).toEqual(["taker", "maker"]);
  });
});
