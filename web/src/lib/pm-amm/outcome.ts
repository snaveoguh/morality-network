// Resolution rule for Claim Ledger markets.
//
// The pm-AMM is binary and has no void outcome, while the ledger has four
// verdicts. The least-bad mapping is to ask a question only one verdict can
// answer YES:
//
//   "Will the Claim Ledger publish a verdict of TRUE on this claim?"
//
//   true                         → YES
//   false, partial, unresolved   → NO
//   nothing published by the review deadline → NO
//
// The review deadline exists so collateral can never be stuck: without it a
// claim nobody reviews would leave its market unresolvable. The rule is shown
// on every market page before anyone trades (RESOLUTION_RULE_LINES).
// Pure module — no chain or database access.

import type { LedgerResolution, LedgerVerdict } from "../ledger/types";

export type MarketOutcome = "yes" | "no";

/** Bumped if the rule ever changes; stored on every receipt. */
export const RESOLUTION_RULE_VERSION = "rated-true-v1";

/** Days after trading closes that the ledger has to publish a verdict. */
export const DEFAULT_REVIEW_WINDOW_DAYS = 14;

export const MARKET_QUESTION =
  "Will the Claim Ledger publish a verdict of TRUE on this claim?";

export function resolutionRuleLines(reviewWindowDays: number): string[] {
  return [
    "YES pays 1 mUSDC if the Claim Ledger's published, human-reviewed verdict on this claim is TRUE.",
    "NO pays 1 mUSDC for any other published verdict: FALSE, PARTIALLY TRUE or UNRESOLVED.",
    `If no verdict has been published within ${reviewWindowDays} days of trading closing, the market resolves NO.`,
    "There is no void or refund outcome. A partially true claim resolves NO.",
    "The market is resolved by the ledger's own account from the published verdict. There is no oracle and no on-chain dispute step; ledger verdicts can be disputed at /ledger/dispute before they are used.",
  ];
}

/** The only verdict that resolves YES is `true`. */
export function outcomeForVerdict(verdict: LedgerVerdict): MarketOutcome {
  return verdict === "true" ? "yes" : "no";
}

export type ResolutionDecision =
  | { action: "wait"; reason: "trading-open" | "awaiting-verdict" }
  | {
      action: "resolve";
      outcome: MarketOutcome;
      basis: "published-verdict" | "review-window-elapsed";
    };

/**
 * Decide what the resolver should do with one market.
 * Only a `published` resolution counts; proposals and rejections are ignored.
 */
export function decideResolution(params: {
  nowMs: number;
  endTsMs: number;
  resolution: Pick<LedgerResolution, "verdict" | "status"> | null | undefined;
  reviewWindowDays?: number;
}): ResolutionDecision {
  const { nowMs, endTsMs, resolution } = params;
  const windowDays = params.reviewWindowDays ?? DEFAULT_REVIEW_WINDOW_DAYS;

  // The program rejects resolve_market before end_ts.
  if (nowMs < endTsMs) return { action: "wait", reason: "trading-open" };

  if (resolution && resolution.status === "published") {
    return {
      action: "resolve",
      outcome: outcomeForVerdict(resolution.verdict),
      basis: "published-verdict",
    };
  }

  if (nowMs >= endTsMs + windowDays * 86_400_000) {
    return { action: "resolve", outcome: "no", basis: "review-window-elapsed" };
  }
  return { action: "wait", reason: "awaiting-verdict" };
}

/** Whether a claim may have a market opened on it at all. */
export function isMarketableClaimType(claimType: string): boolean {
  return claimType === "retrodictable" || claimType === "predictive";
}
