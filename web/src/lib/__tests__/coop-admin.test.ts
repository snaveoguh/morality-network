import { describe, expect, it } from "vitest";

import { coopBrandFrom, withCoopBrand } from "../brand";
import {
  checkAdjustment,
  canWrite,
  pageFrom,
  summariseReadiness,
  toUnits,
  weiToToken,
  wouldOverdraw,
} from "../coop-admin/rules";

const good = { accountId: "42", delta: "25", reason: "Correct double credit on 3 Dec", clientRef: "abc12345-xyz" };

describe("checkAdjustment", () => {
  it("accepts a valid credit and debit", () => {
    expect(checkAdjustment(good)).toEqual({ ok: true, value: good });
    const debit = checkAdjustment({ ...good, delta: "-12.5" });
    expect(debit.ok && debit.value.delta).toBe("-12.5");
  });

  it("strips a leading plus and collapses whitespace in the reason", () => {
    const r = checkAdjustment({ ...good, delta: "+3", reason: "  too   many\nspaces here  " });
    expect(r).toEqual({ ok: true, value: { ...good, delta: "3", reason: "too many spaces here" } });
  });

  it.each([
    [{ ...good, accountId: "0" }, /Account ID/],
    [{ ...good, accountId: "4a" }, /Account ID/],
    [{ ...good, delta: "0" }, /zero/],
    [{ ...good, delta: "-0.00000000" }, /zero/],
    [{ ...good, delta: "1.123456789" }, /8 decimal/],
    [{ ...good, delta: "1e5" }, /8 decimal/],
    [{ ...good, delta: 25 }, /8 decimal/],
    [{ ...good, delta: "1000001" }, /at most/],
    [{ ...good, reason: "too short" }, /at least/],
    [{ ...good, reason: "x".repeat(501) }, /under/],
    [{ ...good, clientRef: "" }, /reference/],
    [null, /JSON object/],
  ])("rejects %j", (body, pattern) => {
    const r = checkAdjustment(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(pattern);
  });
});

describe("ledger arithmetic", () => {
  it("converts 8-dp decimals to integer units without float error", () => {
    expect(toUnits("0.1")).toBe(BigInt(10_000_000));
    expect(toUnits("-1.00000001")).toBe(BigInt(-100_000_001));
    expect(toUnits("2814063.93910905")).toBe(BigInt("281406393910905"));
  });

  it("flags only debits that go below zero", () => {
    expect(wouldOverdraw("10", "-10")).toBe(false);
    expect(wouldOverdraw("10", "-10.00000001")).toBe(true);
    expect(wouldOverdraw("0.3", "-0.1")).toBe(false);
    expect(wouldOverdraw("0", "5")).toBe(false);
  });

  it("formats wei as whole tokens", () => {
    expect(weiToToken("0")).toBe("0");
    expect(weiToToken("1500000000000000000")).toBe("1.5");
    expect(weiToToken("2814063939109050000000000")).toBe("2814063.93910905");
    expect(weiToToken("1")).toBe("0.000000000000000001");
  });
});

describe("summariseReadiness", () => {
  it("derives the no-wallet count and ready share", () => {
    expect(summariseReadiness({ funded: 194, fundedWithPrimary: 50, fundedWithWalletNoPrimary: 4 })).toEqual({
      funded: 194,
      fundedWithPrimary: 50,
      fundedWithWalletNoPrimary: 4,
      fundedWithoutWallet: 140,
      readyPct: 25.8,
    });
  });

  it("is zero, not NaN, with no funded accounts", () => {
    expect(summariseReadiness({ funded: 0, fundedWithPrimary: 0, fundedWithWalletNoPrimary: 0 }).readyPct).toBe(0);
  });
});

describe("roles and paging", () => {
  it("only admins write", () => {
    expect(canWrite("admin")).toBe(true);
    expect(canWrite("viewer")).toBe(false);
    expect(canWrite(null)).toBe(false);
  });

  it("clamps page numbers", () => {
    expect(pageFrom(undefined)).toBe(1);
    expect(pageFrom("3")).toBe(3);
    expect(pageFrom(["2", "9"])).toBe(2);
    expect(pageFrom("-1")).toBe(1);
    expect(pageFrom("abc")).toBe(1);
    expect(pageFrom("99999")).toBe(1);
  });
});

describe("coopBrandFrom (white-label config)", () => {
  it("defaults to the home society", () => {
    const b = coopBrandFrom({});
    expect(b.societyName).toBe("Morality Co-operative Ltd");
    expect(b.shortName).toBe("Morality Co-operative");
    expect(b.registerNumber).toBe("4621");
    expect(b.registerUrl).toMatch(/^https:\/\/mutuals\.fca\.org\.uk\//);
    expect(b.tokenSymbol).toBe("MO");
    expect(b.colors.accent).toBe("#c8102e");
    expect(b.colors.ink).toBeNull();
  });

  it("lets a second co-op replace every identity field", () => {
    const b = coopBrandFrom({
      NEXT_PUBLIC_COOP_SOCIETY_NAME: "Downland Bakers Co-operative Limited",
      NEXT_PUBLIC_COOP_REGISTER_NUMBER: "9999",
      NEXT_PUBLIC_COOP_TOKEN_SYMBOL: "LOAF",
      NEXT_PUBLIC_COOP_COLOR_ACCENT: "#123",
      NEXT_PUBLIC_COOP_COLOR_INK: "not-a-colour",
      NEXT_PUBLIC_COOP_LOGO_SRC: "/brand/bakers.svg",
    });
    expect(b.shortName).toBe("Downland Bakers Co-operative");
    expect(b.monogram).toBe("DB");
    // Another society's register number must not inherit our FCA link.
    expect(b.registerUrl).toBeNull();
    expect(b.tokenSymbol).toBe("LOAF");
    expect(b.colors.accent).toBe("#123");
    expect(b.colors.ink).toBeNull();
    expect(b.logoSrc).toBe("/brand/bakers.svg");
    expect(JSON.stringify(b).toLowerCase()).not.toContain("morality");
    expect(withCoopBrand("Members", b)).toBe("Members — Co-op console · Downland Bakers Co-operative");
  });
});

describe("white-label guard", () => {
  it("admin UI files name no society, site or token directly", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const roots = [join(__dirname, "../../app/admin"), join(__dirname, "../../components/coop-admin")];
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name)) files.push(p);
      }
    };
    roots.forEach(walk);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/pooter|morality|\b4621\b|\bMO\b/i);
    }
  });
});
