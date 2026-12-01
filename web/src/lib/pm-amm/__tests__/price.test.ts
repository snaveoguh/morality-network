import { describe, expect, it } from "vitest";
import type { MarketAccount } from "@pm-amm/sdk";
import {
  decodeMarketName,
  marketStateFromAccount,
  outcomeFromWinningSide,
  previewBuy,
} from "../price";

// I80F48 fixed point: value × 2^48.
const fx = (value: number) => ({ toString: () => ((BigInt(Math.round(value * 1e6)) * BigInt(2 ** 48)) / BigInt(1_000_000)).toString() });
const int = (value: number) => ({ toString: () => String(value) });
const key = (value: string) => ({ toBase58: () => value });

const PHI0 = 1 / Math.sqrt(2 * Math.PI); // φ(0): reserves at 50% are L_eff·φ(0)

/** A 50/50 market seeded with `seed` mUSDC at `start`, lasting `duration`. */
function account(overrides: Partial<Record<string, unknown>> = {}, seed = 50, start = 1_000_000, duration = 10_000) {
  const reserves = seed * 1e6;
  const lZero = reserves / (PHI0 * Math.sqrt(duration));
  const name = [...new TextEncoder().encode("Speaker: claim £")];
  return {
    authority: key("auth"),
    collateralMint: key("mint"),
    startTs: int(start),
    endTs: int(start + duration),
    lastAccrualTs: int(start),
    lZero: fx(lZero),
    reserveYes: fx(reserves),
    reserveNo: fx(reserves),
    resolved: false,
    winningSide: 0,
    name: [...name, ...new Array(64 - name.length).fill(0)],
    ...overrides,
  } as unknown as MarketAccount;
}

describe("marketStateFromAccount", () => {
  it("prices a balanced pool at 50% and decodes the padded name", () => {
    const s = marketStateFromAccount("pda", account(), 1_000_000);
    expect(s.yesPrice).toBeCloseTo(0.5, 6);
    expect(s.name).toBe("Speaker: claim £");
    expect(s.tradingOpen).toBe(true);
    expect(s.reserveYes).toBeCloseTo(50, 3);
  });

  it("brings reserves forward as liquidity decays, without moving the price", () => {
    // Three quarters of the way through, L_eff has halved.
    const s = marketStateFromAccount("pda", account(), 1_000_000 + 7_500);
    expect(s.yesPrice).toBeCloseTo(0.5, 6);
    expect(s.reserveYes).toBeCloseTo(25, 3);
    expect(s.reserveYes * 1e6).toBeCloseTo(s.lEff * PHI0, -2);
  });

  it("closes trading at the end time and reports the outcome once resolved", () => {
    expect(marketStateFromAccount("pda", account(), 1_010_000).tradingOpen).toBe(false);
    const yes = marketStateFromAccount("pda", account({ resolved: true, winningSide: 1 }), 1_020_000);
    expect(yes.outcome).toBe("yes");
    expect(yes.yesPrice).toBe(1);
    const no = marketStateFromAccount("pda", account({ resolved: true, winningSide: 2 }), 1_020_000);
    expect(no.outcome).toBe("no");
    expect(no.yesPrice).toBe(0);
  });

  it("maps winning_side only when resolved", () => {
    expect(outcomeFromWinningSide(false, 1)).toBeNull();
    expect(outcomeFromWinningSide(true, 0)).toBeNull();
  });

  it("decodes an unpadded or missing name", () => {
    expect(decodeMarketName(undefined)).toBe("");
    expect(decodeMarketName([65, 66])).toBe("AB");
  });
});

describe("previewBuy", () => {
  const state = marketStateFromAccount("pda", account(), 1_000_000);

  it("charges more than the spot price and less than 1 per token", () => {
    for (const side of ["yes", "no"] as const) {
      const p = previewBuy(state, side, 10)!;
      expect(p.avgPrice).toBeGreaterThan(0.5);
      expect(p.avgPrice).toBeLessThan(1);
      expect(p.tokensOut).toBeLessThan(10 / 0.5);
    }
  });

  it("moves the price toward the side bought", () => {
    expect(previewBuy(state, "yes", 10)!.priceAfter).toBeGreaterThan(0.5);
    expect(previewBuy(state, "no", 10)!.priceAfter).toBeLessThan(0.5);
  });

  it("returns null for no amount or an empty pool", () => {
    expect(previewBuy(state, "yes", 0)).toBeNull();
    expect(previewBuy({ ...state, lEff: 0 }, "yes", 10)).toBeNull();
  });
});
