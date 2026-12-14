"use client";

// Anonymous comment form and posting state (docs/PRIVACY_SPEC.md §2g, §2h).
// Submit: sign once with the thread key → mine PoW in a Web Worker → store
// the body in IndexedDB → POST. Retries resend the stored body verbatim.
// Only the post-deadline retry re-signs, and it asks first.

import { useState } from "react";
import type { Hex } from "viem";
import { anonChainId, anonCommentsAddress, MAX_CONTENT_BYTES } from "@/lib/anon/config";
import { payloadBody, signAnonPost } from "@/lib/anon/compose";
import { handleDisplay } from "@/lib/anon/handle";
import { minePowInWorker } from "@/lib/anon/pow-client";
import { deletePending, pendingKey, putPending, type PendingPost } from "@/lib/anon/store";
import type { RelayPayload } from "@/lib/anon/typed-data";
import { utf8ByteLength } from "@/lib/anon/validate";
import { AnonOptIn } from "./AnonOptIn";
import { useAnonContext } from "./AnonContext";
import { submitBody } from "./useAnon";

interface Difficulty {
  bits: number;
  paused: boolean;
  message: string | null;
  batchIntervalMs: number;
}

async function fetchDifficulty(entityHash: Hex): Promise<Difficulty> {
  const res = await fetch(`/api/relay/pow?entityHash=${entityHash}`, { credentials: "omit", cache: "no-store" });
  if (!res.ok) throw new Error("Anonymous posting is unavailable right now.");
  return (await res.json()) as Difficulty;
}

/** Sign (once), mine, store, submit. Returns the stored pending record. */
async function composeAndSend(
  ctx: ReturnType<typeof useAnonContext>,
  content: string,
  parentId: bigint,
  onProgress: (f: number) => void,
): Promise<PendingPost> {
  const contract = anonCommentsAddress;
  if (!contract || !ctx.seed) throw new Error("Anonymous posting is off.");
  const difficulty = await fetchDifficulty(ctx.entityHash);
  ctx.setBatchInterval(difficulty.batchIntervalMs);
  if (difficulty.paused) throw new Error(difficulty.message ?? "Anonymous posting is paused until 00:00 UTC.");

  const signed = await signAnonPost({
    seed: ctx.seed.seed,
    entityHash: ctx.entityHash,
    content,
    parentId,
    chainId: anonChainId,
    contract,
  });
  const pow = await minePowInWorker(
    { entityHash: signed.entityHash, content, handle: signed.handle, bits: difficulty.bits },
    onProgress,
  );
  const payload: RelayPayload = { ...signed, pow };
  const record: PendingPost = {
    key: pendingKey(payload.handle, payload.nonce),
    entityHash: payload.entityHash,
    handle: payload.handle,
    nonce: payload.nonce,
    deadline: payload.deadline,
    parentId: payload.parentId,
    content,
    body: payloadBody(payload),
    lastSubmitMs: Date.now(),
    status: "posting",
  };
  await putPending(record); // stored before it leaves the browser
  const result = await submitBody(record.body);
  const updated = { ...record, ...result };
  await putPending(updated);
  return updated;
}

export function AnonCommentForm({
  parentId = BigInt(0),
  onCancel,
  onPosted,
  compact = false,
}: {
  parentId?: bigint;
  onCancel?: () => void;
  onPosted?: () => void;
  compact?: boolean;
}) {
  const ctx = useAnonContext();
  const [content, setContent] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needSeed, setNeedSeed] = useState(false);

  const bytes = utf8ByteLength(content.trim());
  const busy = progress !== null;
  const me = ctx.myHandle ? handleDisplay(ctx.myHandle) : null;

  async function submit() {
    const text = content.trim();
    if (!text || bytes > MAX_CONTENT_BYTES || busy) return;
    if (!ctx.seed) {
      setNeedSeed(true);
      return;
    }
    setError(null);
    setProgress(0);
    try {
      const rec = await composeAndSend(ctx, text, parentId, setProgress);
      setContent("");
      if (rec.status === "rejected" || rec.status === "paused") setError(rec.error ?? null);
      await ctx.reloadPending();
      onPosted?.();
    } catch (e) {
      setError(e instanceof Error ? e.message.split("\n")[0] : "Posting failed");
    } finally {
      setProgress(null);
    }
  }

  if (needSeed && !ctx.seed) {
    return (
      <AnonOptIn
        onCancel={() => setNeedSeed(false)}
        onDone={async (record) => {
          await ctx.setSeed(record);
          setNeedSeed(false);
        }}
      />
    );
  }

  return (
    <div className="space-y-2">
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder={parentId > BigInt(0) ? "Reply anonymously…" : "Post anonymously…"}
        rows={compact ? 2 : 3}
        disabled={busy}
        className="w-full resize-y rounded-xl bg-[var(--surface)] px-3 py-2 font-body-serif text-sm text-[var(--ink)] shadow-[var(--shadow-1)] outline-none placeholder:text-[var(--ink-faint)]"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[9px] text-[var(--ink-faint)]">
        <span className="flex items-center gap-1.5">
          {me ? (
            <>
              <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: me.colour }} aria-hidden />
              posting as <span className="font-bold text-[var(--ink-light)]">{me.name}</span>
            </>
          ) : (
            "You'll set up an anonymous identity first"
          )}
          <span className={bytes > MAX_CONTENT_BYTES ? "font-bold text-[var(--ink)]" : ""}>
            · {bytes}/{MAX_CONTENT_BYTES}
          </span>
        </span>
        <span className="flex gap-2">
          {onCancel && (
            <button onClick={onCancel} className="uppercase tracking-wider hover:text-[var(--ink)]">
              Cancel
            </button>
          )}
          <button
            onClick={() => void submit()}
            disabled={!content.trim() || bytes > MAX_CONTENT_BYTES || busy}
            className="rounded-full bg-[var(--ink)] px-3 py-1 uppercase tracking-wider text-[var(--paper)] disabled:opacity-40"
          >
            {busy ? `Working… ${Math.round((progress ?? 0) * 100)}%` : "Post anonymously"}
          </button>
        </span>
      </div>
      {error && <p className="font-mono text-[9px] text-[var(--ink)]">{error}</p>}
    </div>
  );
}

/** Posts waiting to land, with their state (§2g). */
export function AnonPendingList() {
  const ctx = useAnonContext();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  if (ctx.pending.length === 0) return null;

  async function resign(p: PendingPost) {
    const ok = window.confirm(
      "This post's signature has expired. Sign a new copy of the same text and send it? " +
        "Only do this if the post never appeared, or it may be posted twice.",
    );
    if (!ok) return;
    setBusyKey(p.key);
    try {
      await composeAndSend(ctx, p.content, BigInt(p.parentId), () => {});
      await deletePending(p.key);
    } catch {
      // the new copy keeps its own pending entry and error
    } finally {
      setBusyKey(null);
      await ctx.reloadPending();
    }
  }

  async function discard(p: PendingPost) {
    await deletePending(p.key);
    await ctx.reloadPending();
  }

  return (
    <ul className="space-y-1.5">
      {ctx.pending.map((p) => (
        <li
          key={p.key}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--paper-tint)] px-3 py-2 font-mono text-[9px] text-[var(--ink-faint)]"
        >
          <span className="min-w-0 flex-1 truncate font-body-serif text-xs text-[var(--ink-light)]">{p.content}</span>
          <span>
            {p.status === "posting" && "posting…"}
            {p.status === "paused" && (p.error ?? "paused")}
            {p.status === "rejected" && `refused: ${p.error ?? "invalid"}`}
            {p.status === "expired" && "not posted: signature expired"}
          </span>
          {p.status === "expired" && (
            <button
              onClick={() => void resign(p)}
              disabled={busyKey === p.key}
              className="uppercase tracking-wider text-[var(--ink)] underline underline-offset-2 disabled:opacity-40"
            >
              Retry
            </button>
          )}
          {(p.status === "expired" || p.status === "rejected") && (
            <button onClick={() => void discard(p)} className="uppercase tracking-wider hover:text-[var(--ink)]">
              Discard
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
