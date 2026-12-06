import { describe, expect, it } from "vitest";
import { consecutiveLosses } from "@/lib/trading/kelly";
import { formatDecimal, stripFractionZeros } from "@/lib/trading/hyperliquid";
import type { TradeJournalEntry } from "@/lib/trading/types";

function close(pnlUsd: number, exitTimestamp: number): TradeJournalEntry {
  return {
    id: `t${exitTimestamp}`,
    symbol: "DOGE",
    direction: "short",
    entryTimestamp: exitTimestamp - 1000,
    exitTimestamp,
    entryPrice: 1,
    leverage: 3,
    notionalUsd: 30,
    pnlUsd,
    signalSource: "test",
    compositeConfidence: 0.8,
    kellyFraction: 0.1,
  };
}

describe("HL size formatting", () => {
  it("keeps the zeros of whole-number sizes", () => {
    expect(formatDecimal(680, 0)).toBe("680");
    expect(formatDecimal(700.2, 0)).toBe("700");
    expect(stripFractionZeros("100")).toBe("100");
  });

  it("still trims zeros after the decimal point", () => {
    expect(formatDecimal(1.5, 4)).toBe("1.5");
    expect(formatDecimal(100, 6)).toBe("100");
    expect(formatDecimal(0.0012, 6)).toBe("0.0012");
  });
});

describe("consecutiveLosses", () => {
  const journal = [close(2, 1000), close(-1, 2000), close(-1, 3000), close(-1, 4000), close(-1, 5000)];

  it("counts the trailing streak", () => {
    expect(consecutiveLosses(journal)).toBe(4);
  });

  it("ignores losses closed before a served pause", () => {
    expect(consecutiveLosses(journal, 4500)).toBe(1);
    expect(consecutiveLosses(journal, 6000)).toBe(0);
  });
});
