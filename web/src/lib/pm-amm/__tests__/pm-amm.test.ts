import { describe, expect, it } from "vitest";
import {
  DEVNET_GENESIS_HASH,
  DEVNET_RPC_URL,
  NotDevnetError,
  assertDevnetGenesis,
  assertDevnetRpcUrl,
} from "../config";
import {
  MARKET_NAME_MAX_BYTES,
  marketNameForClaim,
  truncateUtf8,
  utf8ByteLength,
} from "../name";
import {
  decideResolution,
  isMarketableClaimType,
  outcomeForVerdict,
  resolutionRuleLines,
} from "../outcome";

const claim = (name: string, normalizedClaim: string) => ({
  speaker: { memberId: 1, name, party: "Lab", constituency: null },
  normalizedClaim,
});

describe("truncateUtf8", () => {
  it("leaves short strings alone", () => {
    expect(truncateUtf8("NHS waiting lists fell", 64)).toBe("NHS waiting lists fell");
  });

  it("keeps a string of exactly the limit", () => {
    const s = "a".repeat(64);
    expect(truncateUtf8(s, 64)).toBe(s);
  });

  it("cuts ASCII to the byte limit with an ellipsis", () => {
    const out = truncateUtf8("a".repeat(200), 64);
    expect(utf8ByteLength(out)).toBe(64);
    expect(out.endsWith("…")).toBe(true);
  });

  it("never splits a multi-byte character", () => {
    // "£" is 2 bytes, "€" is 3, "𝔘" is 4 (a surrogate pair in UTF-16).
    for (const char of ["£", "€", "𝔘", "é"]) {
      for (let max = 4; max <= 40; max++) {
        const out = truncateUtf8(char.repeat(50), max);
        expect(utf8ByteLength(out)).toBeLessThanOrEqual(max);
        // Round-tripping through UTF-8 must not produce replacement chars.
        expect(new TextDecoder("utf-8", { fatal: true }).decode(
          new TextEncoder().encode(out),
        )).toBe(out);
        expect(out).not.toContain("�");
        expect(out.replace(/…$/, "")).toBe(
          char.repeat([...out.replace(/…$/, "")].length),
        );
      }
    }
  });

  it("returns an empty string when not even the ellipsis fits", () => {
    expect(truncateUtf8("abcdef", 2)).toBe("");
    expect(truncateUtf8("abcdef", 0)).toBe("");
  });
});

describe("marketNameForClaim", () => {
  it("joins speaker and normalized claim", () => {
    expect(marketNameForClaim(claim("Keir Starmer", "Inflation fell to 2%"))).toBe(
      "Keir Starmer: Inflation fell to 2%",
    );
  });

  it("stays within 64 bytes for long and non-ASCII input", () => {
    const name = marketNameForClaim(
      claim(
        "Siân Ní Dhomhnaill-Ó Súilleabháin",
        "Spending on schools rose by £2.3 billion — more than €2.6bn — since 2024",
      ),
    );
    expect(utf8ByteLength(name)).toBeLessThanOrEqual(MARKET_NAME_MAX_BYTES);
    expect(name.endsWith("…")).toBe(true);
    expect(name.startsWith("Siân Ní Dhomhnaill")).toBe(true);
  });

  it("collapses whitespace and handles a missing speaker name", () => {
    expect(marketNameForClaim(claim("  ", " Crime \n fell  "))).toBe(
      "Unattributed: Crime fell",
    );
  });
});

describe("verdict → outcome", () => {
  it("resolves YES only for a verdict of true", () => {
    expect(outcomeForVerdict("true")).toBe("yes");
    expect(outcomeForVerdict("false")).toBe("no");
    expect(outcomeForVerdict("partial")).toBe("no");
    expect(outcomeForVerdict("unresolved")).toBe("no");
  });

  const end = Date.UTC(2026, 11, 2);
  const day = 86_400_000;

  it("waits while trading is open, whatever the verdict", () => {
    expect(
      decideResolution({
        nowMs: end - 1,
        endTsMs: end,
        resolution: { verdict: "true", status: "published" },
      }),
    ).toEqual({ action: "wait", reason: "trading-open" });
  });

  it("uses a published verdict after the end time", () => {
    for (const [verdict, outcome] of [
      ["true", "yes"],
      ["false", "no"],
      ["partial", "no"],
      ["unresolved", "no"],
    ] as const) {
      expect(
        decideResolution({
          nowMs: end,
          endTsMs: end,
          resolution: { verdict, status: "published" },
        }),
      ).toEqual({ action: "resolve", outcome, basis: "published-verdict" });
    }
  });

  it("ignores proposed and rejected resolutions", () => {
    for (const status of ["proposed", "rejected"] as const) {
      expect(
        decideResolution({
          nowMs: end + day,
          endTsMs: end,
          resolution: { verdict: "true", status },
        }),
      ).toEqual({ action: "wait", reason: "awaiting-verdict" });
    }
  });

  it("resolves NO once the review window has passed with nothing published", () => {
    expect(
      decideResolution({ nowMs: end + 14 * day - 1, endTsMs: end, resolution: null }),
    ).toEqual({ action: "wait", reason: "awaiting-verdict" });
    expect(
      decideResolution({ nowMs: end + 14 * day, endTsMs: end, resolution: null }),
    ).toEqual({ action: "resolve", outcome: "no", basis: "review-window-elapsed" });
    expect(
      decideResolution({
        nowMs: end + 3 * day,
        endTsMs: end,
        resolution: null,
        reviewWindowDays: 3,
      }),
    ).toEqual({ action: "resolve", outcome: "no", basis: "review-window-elapsed" });
  });

  it("only opens markets on checkable claims", () => {
    expect(isMarketableClaimType("retrodictable")).toBe(true);
    expect(isMarketableClaimType("predictive")).toBe(true);
    expect(isMarketableClaimType("unfalsifiable")).toBe(false);
  });

  it("states the rule without motive language", () => {
    const text = resolutionRuleLines(14).join(" ").toLowerCase();
    expect(text).toContain("partially true");
    for (const word of ["lie", "lied", "lying", "mislead", "dishonest", "deceiv"]) {
      expect(text).not.toMatch(new RegExp(`\\b${word}`));
    }
  });
});

describe("devnet guard", () => {
  it("defaults to the public devnet endpoint", () => {
    expect(assertDevnetRpcUrl(undefined)).toBe(DEVNET_RPC_URL);
    expect(assertDevnetRpcUrl("  ")).toBe(DEVNET_RPC_URL);
  });

  it("accepts devnet endpoints", () => {
    expect(assertDevnetRpcUrl("https://api.devnet.solana.com/")).toBe(DEVNET_RPC_URL);
    expect(assertDevnetRpcUrl("https://devnet.helius-rpc.com/?api-key=x")).toContain(
      "devnet.helius-rpc.com",
    );
    expect(
      assertDevnetRpcUrl("https://example-name.solana-devnet.quiknode.pro/abc"),
    ).toContain("solana-devnet");
  });

  it("refuses mainnet, testnet, unlabelled and non-https endpoints", () => {
    for (const url of [
      "https://api.mainnet-beta.solana.com",
      "https://mainnet.helius-rpc.com/?api-key=x",
      "https://api.testnet.solana.com",
      "https://rpc.example.com",
      "https://devnet-mainnet.example.com",
      "https://notdevnet.example.com",
      "http://api.devnet.solana.com",
      "http://localhost:8899",
      "not a url",
    ]) {
      expect(() => assertDevnetRpcUrl(url), url).toThrow(NotDevnetError);
    }
  });

  it("checks the cluster genesis hash", () => {
    expect(() => assertDevnetGenesis(DEVNET_GENESIS_HASH)).not.toThrow();
    // Mainnet-beta genesis hash.
    expect(() =>
      assertDevnetGenesis("5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d"),
    ).toThrow(NotDevnetError);
  });
});
