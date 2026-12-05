// Fee and split arithmetic. Pure functions, no chain access, all in base units (bigint).

/**
 * Token-2022 transfer fee for one transfer: ceil(amount × bps / 10_000), capped at maxFee.
 * Matches the on-chain TransferFeeConfig rule (spl-token-2022 `calculate_fee`).
 */
export function transferFee(amount, feeBps, maxFee) {
  if (amount <= 0n || feeBps === 0) return 0n;
  const raw = (amount * BigInt(feeBps) + 9_999n) / 10_000n;
  return raw > maxFee ? maxFee : raw;
}

/** What the recipient receives when `amount` is sent. */
export const netOfFee = (amount, feeBps, maxFee) => amount - transferFee(amount, feeBps, maxFee);

/**
 * Smallest gross amount whose net is at least `net`, so a payer can send enough for the
 * treasury to receive a price in full.
 */
export function grossForNet(net, feeBps, maxFee) {
  if (net <= 0n) return 0n;
  // Net never decreases as gross rises (the fee grows at most 1 per unit), and
  // net(net + maxFee) >= net, so binary search between those bounds is exact.
  let lo = net;
  let hi = net + maxFee;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (netOfFee(mid, feeBps, maxFee) >= net) hi = mid;
    else lo = mid + 1n;
  }
  return lo;
}

/**
 * Split harvested ZEC by basis points. Rounds down per bucket; the remainder goes to the
 * treasury, so the parts always add up to the whole.
 */
export function splitAmount(total, split) {
  const sum = Object.values(split).reduce((a, b) => a + b, 0);
  if (sum !== 10_000) throw new Error(`split must add to 10000 bps, got ${sum}`);
  if (!("treasury" in split)) throw new Error("split needs a treasury bucket for the remainder");
  const out = {};
  let used = 0n;
  for (const [k, bps] of Object.entries(split)) {
    out[k] = (total * BigInt(bps)) / 10_000n;
    used += out[k];
  }
  out.treasury += total - used;
  return out;
}

/** Decimal string ("1.25") to base units, exact. Throws on too many decimals. */
export function toUnits(text, decimals) {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(String(text).trim());
  if (!m) throw new Error(`not a positive decimal: ${text}`);
  const frac = m[2] ?? "";
  if (frac.length > decimals) throw new Error(`${text} has more than ${decimals} decimals`);
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Base units to an exact decimal string with no trailing zeros ("1.5", "0"). */
export function fromUnits(raw, decimals) {
  const neg = raw < 0n;
  const s = (neg ? -raw : raw).toString().padStart(decimals + 1, "0");
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return `${neg ? "-" : ""}${s.slice(0, -decimals)}${frac ? `.${frac}` : ""}`;
}
