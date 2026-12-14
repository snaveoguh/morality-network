// Anonymous comments (docs/PRIVACY_SPEC.md §2, §6): the one place the env
// vars are read, with the spec's defaults.
//
// Everything is OFF unless NEXT_PUBLIC_ANON_COMMENTS_ADDRESS is set. The
// NEXT_PUBLIC_ values must be read as literal `process.env.X` expressions so
// Next inlines them into the client bundle.
//
// Client-safe: anonCommentsAddress, anonChainId, isAnonCommentsEnabled.
// Server-only values are behind getRelayerConfig(), which the client never
// calls (no secrets are read at module load).

import { isAddress, type Address } from "viem";

export const BASE_MAINNET_CHAIN_ID = 8453;
export const BASE_SEPOLIA_CHAIN_ID = 84532;

function readAddress(raw: string | undefined): Address | null {
  const value = raw?.trim();
  return value && isAddress(value) ? (value as Address) : null;
}

/** AnonComments proxy. null = feature off. */
export const anonCommentsAddress: Address | null = readAddress(
  process.env.NEXT_PUBLIC_ANON_COMMENTS_ADDRESS,
);

/** 84532 = Base Sepolia; anything else = Base mainnet. */
export const anonChainId: number =
  process.env.NEXT_PUBLIC_ANON_COMMENTS_CHAIN_ID?.trim() === String(BASE_SEPOLIA_CHAIN_ID)
    ? BASE_SEPOLIA_CHAIN_ID
    : BASE_MAINNET_CHAIN_ID;

export function isAnonCommentsEnabled(): boolean {
  return anonCommentsAddress !== null;
}

/** §2c: the client sets deadline = now + 1 hour. */
export const CLIENT_DEADLINE_SECONDS = 3600;
/** The relayer refuses a deadline further out than this (bounds queue life). */
export const MAX_DEADLINE_SECONDS = 2 * 3600;
/** §2d item 1. */
export const MAX_CONTENT_BYTES = 2000;
/** Upper bound on PoW bits, whatever the env and slow mode say. */
export const MAX_POW_BITS = 30;
/** Posts submitted per tick at most. */
export const MAX_BATCH_SIZE = 20;
/**
 * Fallback cost of one post (wei) for the per-IP budget share, used until a
 * post has landed today and the real average is known. ~150k gas at 0.01 gwei.
 */
export const DEFAULT_EST_POST_COST_WEI = BigInt(1_500_000_000_000);

export const DEFAULT_RELAYER_DAILY_SPEND_CAP_WEI = BigInt("5000000000000000");
export const DEFAULT_RELAYER_BATCH_INTERVAL_MS = 30_000;
export const DEFAULT_RELAYER_RATE_PER_HANDLE_PER_MIN = 10;
export const DEFAULT_RELAYER_RATE_PER_HANDLE_PER_DAY = 50;
export const DEFAULT_RELAYER_RATE_PER_IP_PER_DAY = 100;
export const DEFAULT_RELAYER_IP_SHARE_BPS = 500;
export const DEFAULT_RELAYER_POW_BITS = 18;

export interface RelayerConfig {
  dailySpendCapWei: bigint;
  batchIntervalMs: number;
  ratePerHandlePerMin: number;
  ratePerHandlePerDay: number;
  ratePerIpPerDay: number;
  ipShareBps: number;
  powBits: number;
  /** Empty = a random per-process salt (see ip-hash.ts). */
  ipSalt: string;
}

function intEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw?.trim());
  if (!raw?.trim() || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function weiEnv(raw: string | undefined, fallback: bigint): bigint {
  const value = raw?.trim();
  if (!value || !/^\d+$/.test(value)) return fallback;
  return BigInt(value);
}

export function getRelayerConfig(env: NodeJS.ProcessEnv = process.env): RelayerConfig {
  return {
    dailySpendCapWei: weiEnv(env.RELAYER_DAILY_SPEND_CAP_WEI, DEFAULT_RELAYER_DAILY_SPEND_CAP_WEI),
    batchIntervalMs: intEnv(env.RELAYER_BATCH_INTERVAL_MS, DEFAULT_RELAYER_BATCH_INTERVAL_MS, 5_000, 600_000),
    ratePerHandlePerMin: intEnv(env.RELAYER_RATE_PER_HANDLE_PER_MIN, DEFAULT_RELAYER_RATE_PER_HANDLE_PER_MIN, 1, 10_000),
    ratePerHandlePerDay: intEnv(env.RELAYER_RATE_PER_HANDLE_PER_DAY, DEFAULT_RELAYER_RATE_PER_HANDLE_PER_DAY, 1, 100_000),
    ratePerIpPerDay: intEnv(env.RELAYER_RATE_PER_IP_PER_DAY, DEFAULT_RELAYER_RATE_PER_IP_PER_DAY, 1, 1_000_000),
    ipShareBps: intEnv(env.RELAYER_IP_SHARE_BPS, DEFAULT_RELAYER_IP_SHARE_BPS, 1, 10_000),
    powBits: intEnv(env.RELAYER_POW_BITS, DEFAULT_RELAYER_POW_BITS, 1, MAX_POW_BITS),
    ipSalt: env.RELAYER_IP_SALT?.trim() ?? "",
  };
}

/** Server: the relayer key, or null. Never imported by client code paths. */
export function getRelayerPrivateKey(env: NodeJS.ProcessEnv = process.env): `0x${string}` | null {
  const key = env.RELAYER_PRIVATE_KEY?.trim();
  if (!key) return null;
  const hex = key.startsWith("0x") ? key : `0x${key}`;
  return /^0x[0-9a-fA-F]{64}$/.test(hex) ? (hex as `0x${string}`) : null;
}

/** Server: RPC for the anon chain. */
export function getAnonRpcUrl(env: NodeJS.ProcessEnv = process.env): string {
  const pick = (...values: Array<string | undefined>) =>
    values.map((v) => v?.trim()).find((v) => !!v);
  if (anonChainId === BASE_SEPOLIA_CHAIN_ID) {
    return pick(env.BASE_SEPOLIA_RPC_URL, env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL) ?? "https://sepolia.base.org";
  }
  return (
    pick(env.BASE_MAINNET_RPC_URL, env.BASE_RPC_URL, env.NEXT_PUBLIC_BASE_RPC_URL) ??
    "https://mainnet.base.org"
  );
}
