// EIP-712 typed data for anonymous comments, shared by the browser (signs),
// the relay route (verifies) and the tests (cross-check against viem).
//
// 1. AnonIdentity (§2a): signed by the WALLET, twice, at opt-in. The seed is
//    keccak256 of the signature. Fixed domain + warning text; never reuse.
// 2. AnonPost (§2d item 5): signed by the per-thread handle key. Must match
//    AnonComments.sol exactly.

import {
  concatHex,
  encodeAbiParameters,
  keccak256,
  stringToHex,
  toHex,
  type Address,
  type Hex,
} from "viem";

// ── §2a identity ─────────────────────────────────────────────────────────────

export const ANON_IDENTITY_DOMAIN = {
  name: "pooter.world anonymous identity",
  version: "1",
  chainId: 8453,
} as const;

export const ANON_IDENTITY_TYPES = {
  AnonIdentity: [
    { name: "purpose", type: "string" },
    { name: "version", type: "uint256" },
  ],
} as const;

export const ANON_IDENTITY_MESSAGE = {
  purpose: "Create my anonymous pooter.world identity. Only sign this on pooter.world.",
  version: BigInt(1),
} as const;

export function anonIdentityTypedData() {
  return {
    domain: ANON_IDENTITY_DOMAIN,
    types: ANON_IDENTITY_TYPES,
    primaryType: "AnonIdentity" as const,
    message: ANON_IDENTITY_MESSAGE,
  };
}

// ── AnonPost ─────────────────────────────────────────────────────────────────

export const ANON_POST_TYPES = {
  AnonPost: [
    { name: "entityHash", type: "bytes32" },
    { name: "contentHash", type: "bytes32" },
    { name: "parentId", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const ANON_POST_TYPE_STRING =
  "AnonPost(bytes32 entityHash,bytes32 contentHash,uint256 parentId,uint256 nonce,uint256 deadline)";

export interface AnonPostFields {
  entityHash: Hex;
  content: string;
  parentId: bigint;
  nonce: bigint;
  deadline: bigint;
}

export function anonPostDomain(chainId: number, verifyingContract: Address) {
  return { name: "AnonComments", version: "1", chainId, verifyingContract } as const;
}

/** keccak256(bytes(content)), UTF-8, as the contract computes it. */
export function contentHashOf(content: string): Hex {
  return keccak256(stringToHex(content));
}

export function anonPostTypedData(chainId: number, verifyingContract: Address, fields: AnonPostFields) {
  return {
    domain: anonPostDomain(chainId, verifyingContract),
    types: ANON_POST_TYPES,
    primaryType: "AnonPost" as const,
    message: {
      entityHash: fields.entityHash,
      contentHash: contentHashOf(fields.content),
      parentId: fields.parentId,
      nonce: fields.nonce,
      deadline: fields.deadline,
    },
  };
}

/**
 * The EIP-712 digest written out by hand, the way the contract builds it
 * (domain separator + struct hash). A test pins it to viem's hashTypedData so
 * a drift in either shows up before it reaches the chain.
 */
export function hashAnonPost(chainId: number, verifyingContract: Address, fields: AnonPostFields): Hex {
  const domainTypeHash = keccak256(
    stringToHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
  );
  const domainSeparator = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [
        domainTypeHash,
        keccak256(stringToHex("AnonComments")),
        keccak256(stringToHex("1")),
        BigInt(chainId),
        verifyingContract,
      ],
    ),
  );
  const structHash = keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "uint256" },
      ],
      [
        keccak256(stringToHex(ANON_POST_TYPE_STRING)),
        fields.entityHash,
        contentHashOf(fields.content),
        fields.parentId,
        fields.nonce,
        fields.deadline,
      ],
    ),
  );
  return keccak256(concatHex(["0x1901", domainSeparator, structHash]));
}

/** The JSON body of POST /api/relay/comment (§2c). Numbers travel as strings. */
export interface RelayPayload {
  entityHash: Hex;
  content: string;
  parentId: string;
  handle: Address;
  /** 0x + 64 hex: 32 random bytes, read as uint256 by the contract. */
  nonce: Hex;
  deadline: number;
  sig: Hex;
  /** 0x + 16 hex (§2h). */
  pow: Hex;
}

export function payloadFields(p: RelayPayload): AnonPostFields {
  return {
    entityHash: p.entityHash,
    content: p.content,
    parentId: BigInt(p.parentId),
    nonce: BigInt(p.nonce),
    deadline: BigInt(p.deadline),
  };
}

export function randomNonceHex(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}
