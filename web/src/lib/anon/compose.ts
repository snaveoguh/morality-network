// Build and sign one anonymous post in the browser (§2b, §2c). The payload is
// signed ONCE; the stored JSON body is what every retry sends.

import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { CLIENT_DEADLINE_SECONDS } from "./config";
import { deriveThreadKey } from "./handle";
import { anonPostTypedData, payloadFields, randomNonceHex, type RelayPayload } from "./typed-data";

export async function signAnonPost(input: {
  seed: Hex;
  entityHash: Hex;
  content: string;
  parentId: bigint;
  chainId: number;
  contract: Address;
  nowMs?: number;
}): Promise<Omit<RelayPayload, "pow">> {
  const account = privateKeyToAccount(deriveThreadKey(input.seed, input.entityHash));
  const unsigned = {
    entityHash: input.entityHash.toLowerCase() as Hex,
    content: input.content,
    parentId: input.parentId.toString(),
    handle: account.address,
    nonce: randomNonceHex(),
    deadline: Math.floor((input.nowMs ?? Date.now()) / 1000) + CLIENT_DEADLINE_SECONDS,
  };
  const sig = await account.signTypedData(
    anonPostTypedData(input.chainId, input.contract, payloadFields({ ...unsigned, sig: "0x", pow: "0x" })),
  );
  return { ...unsigned, sig };
}

/** Fixed key order so the body string is stable. */
export function payloadBody(p: RelayPayload): string {
  return JSON.stringify({
    entityHash: p.entityHash,
    content: p.content,
    parentId: p.parentId,
    handle: p.handle,
    nonce: p.nonce,
    deadline: p.deadline,
    sig: p.sig,
    pow: p.pow,
  });
}
