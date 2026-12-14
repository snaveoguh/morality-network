// Batch submitter for anonymous comments (docs/PRIVACY_SPEC.md §6).
//
// One tick: settle in-flight sends, then take queued posts in random order,
// eth_call-simulate each (never pay for a revert), reserve its cost against
// the daily cap in Postgres, send from RELAYER_PRIVATE_KEY, and reconcile the
// real cost once the receipt lands. A row is deleted when it lands, and
// dropped when its nonce is already used or it can never succeed.
//
// Ticks are serialised across processes with a Postgres advisory lock.
// Wired in src/instrumentation.ts (every RELAYER_BATCH_INTERVAL_MS) and
// GET /api/cron/anon-relay (manual drain, CRON_SECRET).
//
// Logging: counts and error classes only. Never content, handles or hashes.

import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
  nonceManager,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { base, baseSepolia } from "viem/chains";
import { estimateContractL1Fee } from "viem/op-stack";
import { ANON_COMMENTS_ABI } from "../anon-comments-abi";
import {
  anonChainId,
  anonCommentsAddress,
  BASE_SEPOLIA_CHAIN_ID,
  getAnonRpcUrl,
  getRelayerConfig,
  getRelayerPrivateKey,
  MAX_BATCH_SIZE,
} from "./config";
import { reservationWei } from "./rate-limit";
import {
  deleteQueueRow,
  listInFlight,
  markSent,
  pickQueued,
  pruneOldCounters,
  reconcileAndDelete,
  releaseAndRequeue,
  reserveForSend,
  withRelayLock,
  type QueueRow,
} from "./relay-store";
import type { RelayPayload } from "./typed-data";

export const anonChain = anonChainId === BASE_SEPOLIA_CHAIN_ID ? baseSepolia : base;

let cachedPublic: PublicClient | null = null;
export function getAnonPublicClient(): PublicClient {
  if (!cachedPublic) {
    cachedPublic = createPublicClient({
      chain: anonChain,
      transport: http(getAnonRpcUrl(), { timeout: 15_000 }),
    }) as PublicClient;
  }
  return cachedPublic;
}

let cachedAccount: { key: string; account: PrivateKeyAccount } | null = null;
function getRelayerAccount(key: Hex): PrivateKeyAccount {
  if (!cachedAccount || cachedAccount.key !== key) {
    cachedAccount = { key, account: privateKeyToAccount(key, { nonceManager }) };
  }
  return cachedAccount.account;
}

export interface RelayBatchResult {
  skipped?: "disabled" | "no-key" | "no-db" | "locked";
  settled: number;
  sent: number;
  landed: number;
  dropped: number;
  stoppedBy?: "cap" | "relayer-revert" | "rpc";
}

function postArgs(p: RelayPayload) {
  return [
    p.entityHash,
    p.content,
    BigInt(p.parentId),
    p.handle,
    BigInt(p.nonce),
    BigInt(p.deadline),
    p.sig,
  ] as const;
}

async function nonceUsed(client: PublicClient, contract: Address, p: RelayPayload): Promise<boolean> {
  return client.readContract({
    address: contract,
    abi: ANON_COMMENTS_ABI,
    functionName: "usedNonce",
    args: [p.handle, BigInt(p.nonce)],
  });
}

function revertOf(error: unknown): ContractFunctionRevertedError | null {
  if (!(error instanceof BaseError)) return null;
  const found = error.walk((e) => e instanceof ContractFunctionRevertedError);
  return found instanceof ContractFunctionRevertedError ? found : null;
}

/** Reverts that are about the relayer, not the post: keep the row, stop. */
const RELAYER_LEVEL = /relayer|unauthori[sz]ed|ownable|paused|accesscontrol/i;

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

async function settleInFlight(client: PublicClient, contract: Address, rows: QueueRow[], result: RelayBatchResult) {
  for (const row of rows) {
    try {
      if (row.status === "sent" && row.txHash) {
        const receipt = await client.getTransactionReceipt({ hash: row.txHash }).catch(() => null);
        if (receipt) {
          const l1Fee = (receipt as { l1Fee?: bigint | null }).l1Fee ?? BigInt(0);
          const actual = receipt.gasUsed * receipt.effectiveGasPrice + l1Fee;
          await reconcileAndDelete(row, actual, receipt.status === "success");
          result.settled++;
          if (receipt.status === "success") result.landed++;
          continue;
        }
        const pending = await client.getTransaction({ hash: row.txHash }).catch(() => null);
        if (pending) continue; // still in the mempool
      }
      // 'sending' (crashed before broadcast was recorded) or a dropped tx.
      if (await nonceUsed(client, contract, row.payload)) {
        // It landed (or a copy did); cost unknown, so keep the reservation as the cost.
        await reconcileAndDelete(row, row.reservedWei ?? BigInt(0), false);
        result.settled++;
      } else {
        // A 'sending' row may have been broadcast: don't refund. A dropped 'sent' tx cost nothing.
        await releaseAndRequeue(row, row.status === "sent");
        result.settled++;
      }
    } catch (error) {
      console.error(`[relay] settle failed: ${errorClass(error)}`);
    }
  }
}

export async function runRelayBatch(nowMs = Date.now()): Promise<RelayBatchResult> {
  const result: RelayBatchResult = { settled: 0, sent: 0, landed: 0, dropped: 0 };
  const contract = anonCommentsAddress;
  if (!contract) return { ...result, skipped: "disabled" };
  const key = getRelayerPrivateKey();
  if (!key) return { ...result, skipped: "no-key" };
  if (!process.env.DATABASE_URL) return { ...result, skipped: "no-db" };

  const cfg = getRelayerConfig();
  const client = getAnonPublicClient();
  const account = getRelayerAccount(key);
  const wallet = createWalletClient({
    account,
    chain: anonChain,
    transport: http(getAnonRpcUrl(), { timeout: 15_000 }),
  });

  const ran = await withRelayLock(async () => {
    await settleInFlight(client, contract, await listInFlight(), result);

    const rows = await pickQueued(MAX_BATCH_SIZE);
    const sent: Array<{ row: QueueRow; hash: Hex }> = [];

    for (const row of rows) {
      const p = row.payload;
      const nowSec = Math.floor(nowMs / 1000);
      if (p.deadline <= nowSec + 5) {
        await deleteQueueRow(row.id);
        result.dropped++;
        continue;
      }

      const args = postArgs(p);
      try {
        await client.simulateContract({
          account,
          address: contract,
          abi: ANON_COMMENTS_ABI,
          functionName: "postSigned",
          args,
        });
      } catch (error) {
        const revert = revertOf(error);
        if (!revert) {
          console.error(`[relay] simulate failed: ${errorClass(error)}`);
          result.stoppedBy = "rpc";
          break;
        }
        if (await nonceUsed(client, contract, p).catch(() => false)) {
          await deleteQueueRow(row.id);
          result.dropped++;
          continue;
        }
        const reason = `${revert.data?.errorName ?? ""} ${revert.reason ?? ""} ${revert.shortMessage}`;
        if (RELAYER_LEVEL.test(reason)) {
          console.error("[relay] contract refused the relayer; batch stopped");
          result.stoppedBy = "relayer-revert";
          break;
        }
        // The post itself can never succeed (bad sig, parent, length, deadline).
        await deleteQueueRow(row.id);
        result.dropped++;
        continue;
      }

      let reserved: bigint;
      let gas: bigint;
      let fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
      try {
        gas = await client.estimateContractGas({
          account,
          address: contract,
          abi: ANON_COMMENTS_ABI,
          functionName: "postSigned",
          args,
        });
        const est = await client.estimateFeesPerGas();
        fees = { maxFeePerGas: est.maxFeePerGas, maxPriorityFeePerGas: est.maxPriorityFeePerGas };
        const l1Fee = await estimateContractL1Fee(client, {
          account,
          chain: undefined, // use the client's chain
          address: contract,
          abi: ANON_COMMENTS_ABI,
          functionName: "postSigned",
          args,
        }).catch(() => BigInt(0));
        reserved = reservationWei(gas, fees.maxFeePerGas, l1Fee);
      } catch (error) {
        console.error(`[relay] estimate failed: ${errorClass(error)}`);
        result.stoppedBy = "rpc";
        break;
      }

      if (!(await reserveForSend(row.id, reserved, cfg.dailySpendCapWei, nowMs))) {
        result.stoppedBy = "cap";
        break;
      }
      const booked: QueueRow = { ...row, status: "sending", reservedWei: reserved, reservedDay: new Date(nowMs).toISOString().slice(0, 10) };

      try {
        const hash = await wallet.writeContract({
          address: contract,
          abi: ANON_COMMENTS_ABI,
          functionName: "postSigned",
          args,
          gas: (gas * BigInt(12)) / BigInt(10),
          ...fees,
        });
        await markSent(row.id, hash);
        sent.push({ row: { ...booked, status: "sent", txHash: hash }, hash });
        result.sent++;
      } catch (error) {
        console.error(`[relay] send failed: ${errorClass(error)}`);
        await releaseAndRequeue(booked, true);
        result.stoppedBy = "rpc";
        break;
      }
    }

    await Promise.all(
      sent.map(async ({ row, hash }) => {
        try {
          const receipt = await client.waitForTransactionReceipt({ hash, timeout: 60_000 });
          const l1Fee = (receipt as { l1Fee?: bigint | null }).l1Fee ?? BigInt(0);
          await reconcileAndDelete(row, receipt.gasUsed * receipt.effectiveGasPrice + l1Fee, receipt.status === "success");
          if (receipt.status === "success") result.landed++;
        } catch (error) {
          // Left as 'sent'; the next tick settles it.
          console.error(`[relay] receipt pending: ${errorClass(error)}`);
        }
      }),
    );

    await pruneOldCounters(nowMs);
  });

  if (ran === null) return { ...result, skipped: "locked" };
  return result;
}
