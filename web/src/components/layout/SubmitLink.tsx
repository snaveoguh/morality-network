"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { useAccount, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { CONTRACTS, REGISTRY_ABI, CONTRACTS_CHAIN_ID } from "@/lib/contracts";

export function SubmitLink() {
  const { isConnected } = useAccount();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [url, setUrl] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const { writeContract, data: txHash, isPending } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash: txHash });

  useEffect(() => setMounted(true), []);

  // Focus input when modal opens
  useEffect(() => {
    if (open && inputRef.current) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open]);

  const handleSubmit = useCallback(() => {
    const trimmed = url.trim();
    if (!trimmed || !isConnected) return;

    // Normalize URL
    let normalized = trimmed;
    if (!normalized.startsWith("http://") && !normalized.startsWith("https://")) {
      normalized = "https://" + normalized;
    }

    // Register as URL entity — contract takes (identifier, entityType)
    // entityType 0 = URL in our Registry enum
    writeContract({
      chainId: CONTRACTS_CHAIN_ID,
      address: CONTRACTS.registry,
      abi: REGISTRY_ABI,
      functionName: "registerEntity",
      args: [normalized, 0],
    });
  }, [url, isConnected, writeContract]);

  // Reset on success
  useEffect(() => {
    if (isSuccess) {
      setTimeout(() => {
        setUrl("");
        setOpen(false);
      }, 1500);
    }
  }, [isSuccess]);

  if (!isConnected) return null;

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="ctl px-3 py-1 font-mono text-[9px] uppercase tracking-wider text-[var(--ink-light)]"
      >
        + Post
      </button>

      {mounted && open && createPortal(
        <>
          {/* Backdrop */}
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 99998,
              backgroundColor: "rgba(26,26,26,0.3)",
            }}
            onClick={() => setOpen(false)}
          />
          {/* Modal */}
          <div
            className="glass rounded-[var(--radius-card)] p-5"
            style={{
              position: "fixed",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 99999,
              width: 400,
              maxWidth: "calc(100vw - 32px)",
            }}
          >
            {/* Header */}
            <div className="mb-4">
              <p className="news-head text-lg text-[var(--ink)]">
                Submit a Link
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-light)]">
                Post any URL to the feed. It gets registered onchain as an entity that anyone can rate, discuss, and tip.
              </p>
            </div>

            {/* URL input */}
            <input
              ref={inputRef}
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
              placeholder="https://example.com/article"
              className="w-full rounded-full bg-[var(--surface)] px-4 py-2.5 font-mono text-xs text-[var(--ink)] shadow-[var(--shadow-1)] outline-none transition-shadow placeholder:text-[var(--ink-faint)] focus:shadow-[var(--shadow-2)]"
            />

            {/* Explainer */}
            <p className="mt-2 mb-4 font-mono text-[8px] uppercase leading-relaxed tracking-[0.08em] text-[var(--ink-faint)]">
              Registered on Base L2 &bull; Gas ~$0.01 &bull; Permanent &amp; permissionless
            </p>

            {/* Actions */}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setOpen(false)}
                className="ctl px-4 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--ink-light)]"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmit}
                disabled={!url.trim() || isPending || isConfirming}
                className={`rounded-full bg-[var(--ink)] px-4 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-[var(--paper)] transition-opacity disabled:opacity-50 ${
                  isPending || isConfirming ? "cursor-wait" : "cursor-pointer hover:opacity-85"
                }`}
              >
                {isSuccess
                  ? "\u2713 Posted"
                  : isPending
                    ? "Signing\u2026"
                    : isConfirming
                      ? "Confirming\u2026"
                      : "Post Onchain"}
              </button>
            </div>
          </div>
        </>,
        document.body
      )}
    </>
  );
}
