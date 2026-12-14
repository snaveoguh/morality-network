// Proof of work for relayed posts (docs/PRIVACY_SPEC.md §2h). One module for
// the browser miner (run inside pow.worker.ts) and the relay route's check.
//
//   sha256(entityHash ‖ keccak256(content) ‖ handle ‖ powNonce)
//   must have `bits` leading zero bits.
//
// entityHash 32 bytes, contentHash 32 bytes, handle 20 bytes, powNonce 8
// bytes big-endian. Synchronous sha256 from @noble/hashes (1.8: `/sha2`), so
// the mining loop never awaits.

import { sha256 } from "@noble/hashes/sha2";
import { hexToBytes, toHex, type Address, type Hex } from "viem";
import { contentHashOf } from "./typed-data";

export const POW_NONCE_BYTES = 8;
const PREFIX_BYTES = 32 + 32 + 20;

export function powPrefix(entityHash: Hex, content: string, handle: Address): Uint8Array {
  const buf = new Uint8Array(PREFIX_BYTES + POW_NONCE_BYTES);
  buf.set(hexToBytes(entityHash), 0);
  buf.set(hexToBytes(contentHashOf(content)), 32);
  buf.set(hexToBytes(handle.toLowerCase() as Hex), 64);
  return buf;
}

export function leadingZeroBits(hash: Uint8Array): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}

function writeNonce(buf: Uint8Array, nonce: bigint): void {
  let n = nonce;
  for (let i = POW_NONCE_BYTES - 1; i >= 0; i--) {
    buf[PREFIX_BYTES + i] = Number(n & BigInt(0xff));
    n >>= BigInt(8);
  }
}

/** The one check, used by the client (self-test) and the relay route. */
export function verifyPow(entityHash: Hex, content: string, handle: Address, pow: Hex, bits: number): boolean {
  if (!/^0x[0-9a-fA-F]{16}$/.test(pow)) return false;
  const buf = powPrefix(entityHash, content, handle);
  buf.set(hexToBytes(pow), PREFIX_BYTES);
  return leadingZeroBits(sha256(buf)) >= bits;
}

/**
 * Mine synchronously. Call from a Web Worker, never the main thread.
 * `onProgress` gets the number of hashes tried, every 16k.
 */
export function minePow(
  entityHash: Hex,
  content: string,
  handle: Address,
  bits: number,
  onProgress?: (tried: number) => void,
  startNonce = BigInt(0),
): Hex {
  const buf = powPrefix(entityHash, content, handle);
  // The first 64-byte block never changes: hash it once and clone the state
  // per try, which roughly halves the work. Same digest as sha256(buf).
  const head = sha256.create().update(buf.subarray(0, 64));
  const tail = buf.subarray(64);
  const scratch = sha256.create();
  let tried = 0;
  for (let nonce = startNonce; ; nonce++) {
    writeNonce(buf, nonce);
    const h = head._cloneInto(scratch);
    if (leadingZeroBits(h.update(tail).digest()) >= bits) {
      return toHex(buf.slice(PREFIX_BYTES));
    }
    tried++;
    if (onProgress && (tried & 0x3fff) === 0) onProgress(tried);
  }
}

/**
 * §2h: bits = base + floor(4 × spentToday / cap) + slow-mode extra, capped.
 */
export function requiredPowBits(
  baseBits: number,
  spentTodayWei: bigint,
  dailyCapWei: bigint,
  slowModeExtraBits = 0,
  maxBits = 30,
): number {
  const spent = spentTodayWei < BigInt(0) ? BigInt(0) : spentTodayWei;
  const quarters =
    dailyCapWei > BigInt(0) ? Number((BigInt(4) * spent) / dailyCapWei) : 4;
  return Math.min(maxBits, baseBits + Math.min(4, quarters) + Math.max(0, slowModeExtraBits));
}
