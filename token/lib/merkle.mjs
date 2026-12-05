// Merkle tree for legacy-credit claims, one epoch at a time.
//
// Leaf = sha256(0x00 ‖ epoch u32 LE ‖ index u32 LE ‖ wallet (32 bytes) ‖ amount u64 LE)
// Node = sha256(0x01 ‖ min(a,b) ‖ max(a,b))   (sorted pairs, so proofs need no left/right bits)
//
// The domain prefixes stop a node being passed off as a leaf. The epoch in the leaf stops a
// proof from one epoch working in another. Before mainnet this encoding must be matched to
// the distributor program actually used (docs/MO_TOKEN_SPEC.md, "Legacy credits").

import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";

const sha256 = (...parts) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};

const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

export function leafHash({ epoch, index, wallet, amount }) {
  return sha256(Buffer.from([0]), u32(epoch), u32(index), new PublicKey(wallet).toBuffer(), u64(amount));
}

function nodeHash(a, b) {
  const [lo, hi] = Buffer.compare(a, b) <= 0 ? [a, b] : [b, a];
  return sha256(Buffer.from([1]), lo, hi);
}

/**
 * Build a claim tree. `entries` = [{ wallet, amount }] with amount in base units.
 * Duplicate wallets are merged (one claim per wallet per epoch); zero amounts are dropped.
 * Returns { epoch, root (hex), total, claims: [{ index, wallet, amount, proof: hex[] }] }.
 */
export function buildClaimTree(entries, epoch) {
  const merged = new Map();
  for (const e of entries) {
    const wallet = new PublicKey(e.wallet).toBase58(); // throws on a bad address
    const amount = BigInt(e.amount);
    if (amount < 0n) throw new Error(`negative amount for ${wallet}`);
    merged.set(wallet, (merged.get(wallet) ?? 0n) + amount);
  }
  const claims = [...merged.entries()]
    .filter(([, a]) => a > 0n)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([wallet, amount], index) => ({ index, wallet, amount }));
  if (claims.length === 0) throw new Error("no claims");

  const levels = [claims.map((c) => leafHash({ epoch, ...c }))];
  while (levels.at(-1).length > 1) {
    const prev = levels.at(-1);
    const next = [];
    for (let i = 0; i < prev.length; i += 2) next.push(i + 1 < prev.length ? nodeHash(prev[i], prev[i + 1]) : prev[i]);
    levels.push(next);
  }

  for (const c of claims) {
    const proof = [];
    let i = c.index;
    for (const level of levels.slice(0, -1)) {
      const sib = i ^ 1;
      if (sib < level.length) proof.push(level[sib].toString("hex"));
      i >>= 1;
    }
    c.proof = proof;
  }

  return {
    epoch,
    root: levels.at(-1)[0].toString("hex"),
    total: claims.reduce((s, c) => s + c.amount, 0n),
    claims,
  };
}

/** Check a proof the way the distributor program would. */
export function verifyClaim(rootHex, { epoch, index, wallet, amount, proof }) {
  let h = leafHash({ epoch, index, wallet, amount });
  for (const p of proof) h = nodeHash(h, Buffer.from(p, "hex"));
  return h.toString("hex") === rootHex;
}
