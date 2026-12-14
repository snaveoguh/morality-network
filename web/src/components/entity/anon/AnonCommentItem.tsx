"use client";

// One anonymous post (docs/PRIVACY_SPEC.md §2e, §2g): word handle + colour
// dot + "unverified handle". Never a wallet, ENS name or avatar. No tip or
// vote buttons in Phase 1. Replies (to anon posts only) nest underneath.

import { useState } from "react";
import { handleDisplay } from "@/lib/anon/handle";
import { timeAgo } from "@/lib/entity";
import { AnonCommentForm } from "./AnonCommentForm";
import { useAnonContext } from "./AnonContext";
import type { AnonCommentView } from "./useAnon";

const UNVERIFIED_TOOLTIP =
  "This handle can't be impersonated, but it doesn't prove the poster is a member.";

export function AnonCommentItem({
  comment,
  childMap,
  depth = 0,
  compact = false,
  canReply,
}: {
  comment: AnonCommentView;
  /** parentId → replies, for the threaded view. Omit in the flat view. */
  childMap?: Map<string, AnonCommentView[]>;
  depth?: number;
  compact?: boolean;
  canReply: boolean;
}) {
  const ctx = useAnonContext();
  const [replying, setReplying] = useState(false);
  const display = handleDisplay(comment.handle);
  const isMine = ctx.myHandle !== null && ctx.myHandle.toLowerCase() === comment.handle.toLowerCase();
  const children = childMap?.get(comment.id.toString()) ?? [];

  return (
    <div className={depth > 0 ? "ml-4 mt-2" : ""}>
      <div className={`rounded-xl bg-[var(--paper-tint)] ${compact ? "px-3 py-2.5" : "px-4 py-3"}`}>
        <div className="mb-1 flex items-center justify-between">
          <div className="flex items-center gap-2 font-mono text-[10px]">
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: display.colour }} aria-hidden />
            <span className="font-bold text-[var(--ink-light)]">{display.name}</span>
            {isMine && <span className="text-[9px] text-[var(--ink)]">you</span>}
            <span className="cursor-help text-[8px] text-[var(--ink-faint)]" title={UNVERIFIED_TOOLTIP}>
              {comment.mode === 2 ? "verified member" : "unverified handle"}
            </span>
            {!childMap && comment.parentId > BigInt(0) && (
              <span className="text-[8px] text-[var(--ink-faint)]">&rarr; anon #{comment.parentId.toString()}</span>
            )}
          </div>
          <span className="font-mono text-[8px] text-[var(--ink-faint)]">{timeAgo(comment.timestamp)}</span>
        </div>
        <p className="mb-1 whitespace-pre-wrap break-words font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
          {comment.content}
        </p>
        {canReply && (
          <button
            onClick={() => setReplying((v) => !v)}
            className="font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)] transition-colors hover:text-[var(--ink)]"
          >
            Reply anonymously
          </button>
        )}
        {replying && (
          <div className="mt-2">
            <AnonCommentForm
              parentId={comment.id}
              compact
              onCancel={() => setReplying(false)}
              onPosted={() => {
                setReplying(false);
                ctx.refetch();
              }}
            />
          </div>
        )}
      </div>
      {children.map((child) => (
        <AnonCommentItem
          key={child.id.toString()}
          comment={child}
          childMap={childMap}
          depth={Math.min(depth + 1, 4)}
          compact={compact}
          canReply={canReply}
        />
      ))}
    </div>
  );
}

/** Split anon comments into roots and a parent → replies map. */
export function buildAnonTree(comments: AnonCommentView[]) {
  const ids = new Set(comments.map((c) => c.id.toString()));
  const childMap = new Map<string, AnonCommentView[]>();
  const roots: AnonCommentView[] = [];
  for (const c of comments) {
    const key = c.parentId.toString();
    if (c.parentId > BigInt(0) && ids.has(key)) {
      if (!childMap.has(key)) childMap.set(key, []);
      childMap.get(key)!.push(c);
    } else {
      roots.push(c);
    }
  }
  return { roots, childMap };
}

/** The "Post anonymously" switch (§2g). */
export function AnonToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)]">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onChange(!on)}
        className={`relative h-4 w-7 rounded-full transition-colors ${on ? "bg-[var(--ink)]" : "bg-[var(--paper-dark)]"}`}
      >
        <span
          className={`absolute top-0.5 h-3 w-3 rounded-full bg-[var(--surface)] shadow-[var(--shadow-1)] transition-all ${
            on ? "left-3.5" : "left-0.5"
          }`}
        />
      </button>
      Post anonymously
    </label>
  );
}
