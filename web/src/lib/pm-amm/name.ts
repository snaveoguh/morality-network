// Market names. The pm-AMM stores a market name of 1–64 BYTES of UTF-8, so a
// name is cut on a code-point boundary, never mid-character.

import type { LedgerClaim } from "../ledger/types";

export const MARKET_NAME_MAX_BYTES = 64;

const encoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return encoder.encode(value).length;
}

/**
 * Cut `value` to at most `maxBytes` bytes of UTF-8 without splitting a
 * character. When something is cut, the result ends in "…" (3 bytes) and
 * still fits. Iterating the string yields whole code points, so surrogate
 * pairs stay together.
 */
export function truncateUtf8(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (utf8ByteLength(value) <= maxBytes) return value;

  const ellipsis = "…";
  const budget = maxBytes - utf8ByteLength(ellipsis);
  if (budget <= 0) return "";

  let out = "";
  let used = 0;
  for (const char of value) {
    const size = utf8ByteLength(char);
    if (used + size > budget) break;
    out += char;
    used += size;
  }
  return out.trimEnd() + ellipsis;
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * "<speaker>: <normalized claim>", at most 64 bytes. The name is a label for
 * wallets and explorers; the full question and rule live on the market page.
 */
export function marketNameForClaim(
  claim: Pick<LedgerClaim, "speaker" | "normalizedClaim">,
): string {
  const speaker = collapse(claim.speaker.name) || "Unattributed";
  const statement = collapse(claim.normalizedClaim);
  const name = truncateUtf8(
    statement ? `${speaker}: ${statement}` : speaker,
    MARKET_NAME_MAX_BYTES,
  );
  if (!name) throw new Error("cannot derive a market name from this claim");
  return name;
}
