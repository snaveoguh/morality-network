import { afterEach, describe, expect, it, vi } from "vitest";
import { askMinMoPoints, askVisitorKey, resolveAskAccess, type AskAccessDeps } from "../ask-access";

const none = async () => ({ operator: false, holder: false });

function deps(over: Partial<AskAccessDeps>): AskAccessDeps {
  return {
    accountId: async () => null,
    balanceOf: async () => 0,
    wallet: none,
    minPoints: 0,
    ...over,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ASK_MIN_MO_POINTS;
});

describe("Ask box MO gate", () => {
  it("locks a signed-out visitor with gate signin, without reading a balance", async () => {
    const balanceOf = vi.fn(async () => 1000);
    const access = await resolveAskAccess(deps({ balanceOf }));
    expect(access).toEqual({ allowed: false, accountId: null, gate: "signin" });
    expect(balanceOf).not.toHaveBeenCalled();
  });

  it("locks a signed-in account with zero points with gate no_points", async () => {
    const access = await resolveAskAccess(deps({ accountId: async () => "42", balanceOf: async () => 0 }));
    expect(access).toEqual({ allowed: false, accountId: "42", gate: "no_points" });
  });

  it("opens for a signed-in account with points, without the wallet check", async () => {
    const wallet = vi.fn(none);
    const access = await resolveAskAccess(
      deps({ accountId: async () => "42", balanceOf: async () => 0.5, wallet }),
    );
    expect(access).toEqual({ allowed: true, accountId: "42", via: "points" });
    expect(wallet).not.toHaveBeenCalled();
  });

  it("opens for an operator or an onchain holder, signed out", async () => {
    expect(await resolveAskAccess(deps({ wallet: async () => ({ operator: true, holder: false }) }))).toMatchObject({
      allowed: true,
      via: "operator",
    });
    expect(await resolveAskAccess(deps({ wallet: async () => ({ operator: false, holder: true }) }))).toMatchObject({
      allowed: true,
      via: "onchain",
    });
  });

  it("fails closed and logs when the ledger cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const access = await resolveAskAccess(
      deps({ accountId: async () => "42", balanceOf: async () => Promise.reject(new Error("db down")) }),
    );
    expect(access).toEqual({ allowed: false, accountId: "42", gate: "no_points" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("MO points unavailable"), "db down");
  });

  it("locks when the wallet check throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const access = await resolveAskAccess(deps({ wallet: async () => Promise.reject(new Error("rpc")) }));
    expect(access).toMatchObject({ allowed: false, gate: "signin" });
  });

  it("needs a balance strictly above ASK_MIN_MO_POINTS", async () => {
    process.env.ASK_MIN_MO_POINTS = "100";
    expect(askMinMoPoints()).toBe(100);
    const at = await resolveAskAccess({ accountId: async () => "7", balanceOf: async () => 100, wallet: none });
    expect(at).toMatchObject({ allowed: false, gate: "no_points" });
    const above = await resolveAskAccess({ accountId: async () => "7", balanceOf: async () => 100.01, wallet: none });
    expect(above).toMatchObject({ allowed: true, via: "points" });
  });

  it("defaults the threshold to 0 and ignores bad values", () => {
    expect(askMinMoPoints()).toBe(0);
    process.env.ASK_MIN_MO_POINTS = "lots";
    expect(askMinMoPoints()).toBe(0);
    process.env.ASK_MIN_MO_POINTS = "-5";
    expect(askMinMoPoints()).toBe(0);
  });

  it("keys the visitor on the account id when signed in, else the IP hash", () => {
    expect(askVisitorKey("42", "abc")).toBe("acct:42");
    expect(askVisitorKey(null, "abc")).toBe("ip:abc");
  });
});
