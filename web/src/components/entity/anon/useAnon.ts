"use client";

// Hooks for anonymous comments (docs/PRIVACY_SPEC.md §2g). Reads go straight
// to the AnonComments contract, like the wallet thread; no indexer and never
// a per-handle query.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfig, useReadContract, useReadContracts } from "wagmi";
import { readContract } from "wagmi/actions";
import type { Address, Hex } from "viem";
import { ANON_COMMENTS_ABI } from "@/lib/anon-comments-abi";
import { COMMENTS_ABI, CONTRACTS, CONTRACTS_CHAIN_ID, ZERO_ADDRESS } from "@/lib/contracts";
import { anonChainId, anonCommentsAddress, DEFAULT_RELAYER_BATCH_INTERVAL_MS } from "@/lib/anon/config";
import { deriveHandleAddress, handleFromPseudonym } from "@/lib/anon/handle";
import {
  deletePending,
  listPending,
  loadOptIn,
  loadSeed,
  putPending,
  recordVisit,
  saveOptIn,
  saveSeed,
  type PendingPost,
  type SeedRecord,
} from "@/lib/anon/store";

const PAGE_SIZE = 100;

export interface AnonCommentView {
  id: bigint;
  pseudonym: Hex;
  handle: Address;
  parentId: bigint;
  content: string;
  timestamp: number;
  mode: number;
}

export function useAnonComments(entityHash: Hex, enabled: boolean) {
  const address = anonCommentsAddress ?? ZERO_ADDRESS;
  const { data: count, refetch: refetchCount } = useReadContract({
    address,
    abi: ANON_COMMENTS_ABI,
    functionName: "getEntityCommentCount",
    args: [entityHash],
    chainId: anonChainId,
    query: { enabled },
  });
  const n = count !== undefined ? Number(count) : 0;
  const offset = n > PAGE_SIZE ? BigInt(n - PAGE_SIZE) : BigInt(0);
  const { data: ids, refetch: refetchIds } = useReadContract({
    address,
    abi: ANON_COMMENTS_ABI,
    functionName: "getEntityComments",
    args: [entityHash, offset, BigInt(PAGE_SIZE)],
    chainId: anonChainId,
    query: { enabled: enabled && n > 0 },
  });
  const { data: rows, refetch: refetchRows } = useReadContracts({
    contracts: (ids ?? []).map((id) => ({
      address,
      abi: ANON_COMMENTS_ABI,
      functionName: "getComment" as const,
      args: [id] as const,
      chainId: anonChainId,
    })),
    query: { enabled: enabled && !!ids && ids.length > 0 },
  });

  const comments = useMemo<AnonCommentView[]>(() => {
    if (!ids || !rows) return [];
    const out: AnonCommentView[] = [];
    rows.forEach((r, i) => {
      if (r.status !== "success" || !r.result?.exists) return;
      const c = r.result;
      out.push({
        id: ids[i],
        pseudonym: c.pseudonym,
        handle: handleFromPseudonym(c.pseudonym),
        parentId: c.parentId,
        content: c.content,
        timestamp: Number(c.timestamp),
        mode: c.mode,
      });
    });
    return out.sort((a, b) => a.timestamp - b.timestamp || Number(a.id - b.id));
  }, [ids, rows]);

  const refetch = useCallback(() => {
    void refetchCount();
    void refetchIds();
    void refetchRows();
  }, [refetchCount, refetchIds, refetchRows]);

  return { comments, refetch };
}

/** Timestamps of wallet comments, only fetched when there's something to merge. */
export function useWalletCommentTimes(commentIds: readonly bigint[], enabled: boolean): Map<string, number> {
  const { data } = useReadContracts({
    contracts: commentIds.map((id) => ({
      address: CONTRACTS.comments,
      abi: COMMENTS_ABI,
      functionName: "getComment" as const,
      args: [id] as const,
      chainId: CONTRACTS_CHAIN_ID,
    })),
    query: { enabled: enabled && commentIds.length > 0 },
  });
  return useMemo(() => {
    const map = new Map<string, number>();
    data?.forEach((r, i) => {
      if (r.status === "success" && r.result) {
        map.set(commentIds[i].toString(), Number((r.result as { timestamp: bigint }).timestamp));
      }
    });
    return map;
  }, [data, commentIds]);
}

/** Seed and the per-device switch, from IndexedDB. */
export function useAnonIdentity(entityHash: Hex, enabled: boolean) {
  const [seed, setSeedState] = useState<SeedRecord | null>(null);
  const [optIn, setOptInState] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([loadSeed(), loadOptIn()])
      .then(([s, o]) => {
        if (cancelled) return;
        setSeedState(s);
        setOptInState(o);
      })
      .catch(() => {})
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  // Remember visited threads for the /account panel (§2g), only once opted in.
  // TODO(§2g): "Your anonymous posts" panel on /account reads this list in
  // the browser; never query by handle.
  useEffect(() => {
    if (enabled && seed) void recordVisit(entityHash).catch(() => {});
  }, [enabled, seed, entityHash]);

  const setOptIn = useCallback((on: boolean) => {
    setOptInState(on);
    void saveOptIn(on).catch(() => {});
  }, []);

  const setSeed = useCallback(async (record: SeedRecord) => {
    await saveSeed(record);
    setSeedState(record);
  }, []);

  const myHandle = useMemo(
    () => (seed ? deriveHandleAddress(seed.seed, entityHash) : null),
    [seed, entityHash],
  );

  return { seed, setSeed, optIn, setOptIn, loaded, myHandle };
}

/**
 * §2g posting state. Each signed payload stays in IndexedDB until its nonce
 * is used onchain. Every resubmit sends the stored body byte for byte.
 */
export function useAnonPending(entityHash: Hex, enabled: boolean, onLanded: () => void) {
  const config = useConfig();
  const [pending, setPending] = useState<PendingPost[]>([]);
  const intervalRef = useRef(DEFAULT_RELAYER_BATCH_INTERVAL_MS);
  const onLandedRef = useRef(onLanded);
  useEffect(() => {
    onLandedRef.current = onLanded;
  }, [onLanded]);

  const reload = useCallback(async () => {
    if (!enabled) return;
    setPending(await listPending(entityHash).catch(() => []));
  }, [enabled, entityHash]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listPending(entityHash)
      .then((items) => !cancelled && setPending(items))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled, entityHash]);

  const setBatchInterval = useCallback((ms: number) => {
    if (Number.isFinite(ms) && ms > 0) intervalRef.current = ms;
  }, []);

  const check = useCallback(async () => {
    const address = anonCommentsAddress;
    if (!enabled || !address) return;
    const items = await listPending(entityHash).catch(() => [] as PendingPost[]);
    let landed = false;
    for (const p of items) {
      if (p.status === "rejected") continue;
      const used = await readContract(config, {
        address,
        abi: ANON_COMMENTS_ABI,
        functionName: "usedNonce",
        args: [p.handle, BigInt(p.nonce)],
        chainId: anonChainId,
      }).catch(() => false);
      if (used) {
        await deletePending(p.key);
        landed = true;
        continue;
      }
      const now = Date.now();
      if (now / 1000 > p.deadline) {
        if (p.status !== "expired") await putPending({ ...p, status: "expired" });
        continue;
      }
      // Resubmit after 3 ticks without it landing.
      if (now - p.lastSubmitMs >= 3 * intervalRef.current) {
        const res = await submitBody(p.body);
        await putPending({ ...p, ...res, lastSubmitMs: now });
      }
    }
    if (landed) onLandedRef.current();
    await reload();
  }, [config, enabled, entityHash, reload]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => void check(), Math.max(5_000, intervalRef.current / 2));
    return () => clearInterval(timer);
  }, [enabled, check]);

  return { pending, reload, setBatchInterval, check };
}

/** POST the stored body unchanged; map the answer to a pending status. */
export async function submitBody(body: string): Promise<Pick<PendingPost, "status" | "error">> {
  try {
    const res = await fetch("/api/relay/comment", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      credentials: "omit",
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (res.status === 202) return { status: "posting", error: undefined };
    if (res.status === 429) return { status: "paused", error: json.error ?? "Anonymous posting is paused." };
    if (res.status === 400) return { status: "rejected", error: json.error ?? "The relayer refused this post." };
    return { status: "posting", error: json.error ?? "Relay unavailable; will retry." };
  } catch {
    return { status: "posting", error: "Network error; will retry." };
  }
}
