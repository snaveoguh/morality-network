// Shared server helpers for the relay routes: current PoW difficulty and the
// onchain pre-checks. No cookies, no session, no request logging.

import { ANON_COMMENTS_ABI } from "../anon-comments-abi";
import { anonCommentsAddress, getRelayerConfig, MAX_POW_BITS, type RelayerConfig } from "./config";
import { requiredPowBits } from "./pow";
import { getSlowMode, getSpendState, type SlowMode, type SpendState } from "./relay-store";
import { getAnonPublicClient } from "./relay-submitter";
import type { RelayPayload } from "./typed-data";

export interface Difficulty {
  cfg: RelayerConfig;
  spend: SpendState;
  slowMode: SlowMode;
  bits: number;
  paused: boolean;
}

export async function currentDifficulty(entityHash: string, nowMs: number): Promise<Difficulty> {
  const cfg = getRelayerConfig();
  const [spend, slowMode] = await Promise.all([getSpendState(nowMs), getSlowMode(entityHash)]);
  const bits = requiredPowBits(cfg.powBits, spend.spentWei, cfg.dailySpendCapWei, slowMode.extraPowBits, MAX_POW_BITS);
  return { cfg, spend, slowMode, bits, paused: spend.spentWei >= cfg.dailySpendCapWei };
}

/** What the contract would reject anyway: used nonce, missing/foreign parent. */
export async function onchainPrecheck(p: RelayPayload): Promise<string | null> {
  const address = anonCommentsAddress;
  if (!address) return "anonymous comments are off";
  const client = getAnonPublicClient();
  const used = await client.readContract({
    address,
    abi: ANON_COMMENTS_ABI,
    functionName: "usedNonce",
    args: [p.handle, BigInt(p.nonce)],
  });
  if (used) return "nonce already used";
  if (p.parentId !== "0") {
    const parent = await client.readContract({
      address,
      abi: ANON_COMMENTS_ABI,
      functionName: "getComment",
      args: [BigInt(p.parentId)],
    });
    if (!parent.exists) return "parent comment does not exist";
    if (parent.entityHash.toLowerCase() !== p.entityHash.toLowerCase()) {
      return "parent comment belongs to another entity";
    }
  }
  return null;
}
