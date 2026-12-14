// Validation of a relayed post (docs/PRIVACY_SPEC.md §2c, §2d, §6), shared by
// the relay route and the tests. Everything here is a check the contract
// makes anyway, done first so bad posts are refused for free.

import { getAddress, isAddress, isHex, recoverTypedDataAddress, type Address, type Hex } from "viem";
import { MAX_CONTENT_BYTES, MAX_DEADLINE_SECONDS } from "./config";
import { verifyPow } from "./pow";
import { anonPostTypedData, payloadFields, type RelayPayload } from "./typed-data";

export type ValidationResult =
  | { ok: true; payload: RelayPayload }
  | { ok: false; error: string };

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const UINT = /^\d{1,78}$/;
const MAX_UINT256 = (BigInt(1) << BigInt(256)) - BigInt(1);

export function utf8ByteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

export interface ShapeOptions {
  /** Unix seconds. */
  nowSeconds: number;
  batchIntervalMs: number;
}

/**
 * Field formats, content length and deadline window. Returns a normalised
 * payload (checksummed handle) so the queue key is canonical.
 */
export function checkPayloadShape(body: unknown, opts: ShapeOptions): ValidationResult {
  if (!body || typeof body !== "object") return { ok: false, error: "body must be a JSON object" };
  const b = body as Record<string, unknown>;

  if (typeof b.entityHash !== "string" || !BYTES32.test(b.entityHash)) {
    return { ok: false, error: "entityHash must be 32 bytes hex" };
  }
  if (typeof b.content !== "string") return { ok: false, error: "content must be a string" };
  const bytes = utf8ByteLength(b.content);
  if (bytes < 1) return { ok: false, error: "content is empty" };
  if (bytes > MAX_CONTENT_BYTES) return { ok: false, error: `content is over ${MAX_CONTENT_BYTES} bytes` };

  if (typeof b.parentId !== "string" || !UINT.test(b.parentId) || BigInt(b.parentId) > MAX_UINT256) {
    return { ok: false, error: "parentId must be a decimal uint256 string" };
  }
  if (typeof b.handle !== "string" || !isAddress(b.handle, { strict: false })) {
    return { ok: false, error: "handle must be an address" };
  }
  if (typeof b.nonce !== "string" || !BYTES32.test(b.nonce)) {
    return { ok: false, error: "nonce must be 32 bytes hex" };
  }
  if (typeof b.deadline !== "number" || !Number.isSafeInteger(b.deadline)) {
    return { ok: false, error: "deadline must be an integer (unix seconds)" };
  }
  const minDeadline = opts.nowSeconds + Math.ceil((2 * opts.batchIntervalMs) / 1000);
  if (b.deadline < minDeadline) {
    return { ok: false, error: "deadline is too close: it must be at least two batch ticks away" };
  }
  if (b.deadline > opts.nowSeconds + MAX_DEADLINE_SECONDS) {
    return { ok: false, error: "deadline is too far in the future" };
  }
  if (typeof b.sig !== "string" || !isHex(b.sig) || (b.sig.length !== 132 && b.sig.length !== 130)) {
    return { ok: false, error: "sig must be a 64- or 65-byte hex signature" };
  }
  if (typeof b.pow !== "string" || !/^0x[0-9a-fA-F]{16}$/.test(b.pow)) {
    return { ok: false, error: "pow must be 8 bytes hex" };
  }

  return {
    ok: true,
    payload: {
      entityHash: b.entityHash.toLowerCase() as Hex,
      content: b.content,
      parentId: BigInt(b.parentId).toString(),
      handle: getAddress(b.handle),
      nonce: b.nonce.toLowerCase() as Hex,
      deadline: b.deadline,
      sig: b.sig as Hex,
      pow: b.pow.toLowerCase() as Hex,
    },
  };
}

export async function recoverPayloadSigner(
  payload: RelayPayload,
  chainId: number,
  verifyingContract: Address,
): Promise<Address | null> {
  try {
    return await recoverTypedDataAddress({
      ...anonPostTypedData(chainId, verifyingContract, payloadFields(payload)),
      signature: payload.sig,
    });
  } catch {
    return null;
  }
}

export interface FullValidationOptions extends ShapeOptions {
  chainId: number;
  verifyingContract: Address;
  powBits: number;
}

/** Shape, then PoW (cheap), then the EIP-712 signer == handle. */
export async function validateRelayPayload(
  body: unknown,
  opts: FullValidationOptions,
): Promise<ValidationResult> {
  const shape = checkPayloadShape(body, opts);
  if (!shape.ok) return shape;
  const p = shape.payload;
  if (!verifyPow(p.entityHash, p.content, p.handle, p.pow, opts.powBits)) {
    return { ok: false, error: "proof of work is missing or too weak" };
  }
  const signer = await recoverPayloadSigner(p, opts.chainId, opts.verifyingContract);
  if (!signer || signer.toLowerCase() !== p.handle.toLowerCase()) {
    return { ok: false, error: "signature does not match handle" };
  }
  return shape;
}
