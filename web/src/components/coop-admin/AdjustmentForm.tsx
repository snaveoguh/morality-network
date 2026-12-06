"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ADJUSTMENT_REASON_MAX, ADJUSTMENT_REASON_MIN, checkAdjustment } from "@/lib/coop-admin/rules";

const FIELD =
  "w-full rounded-full bg-[var(--paper-tint)] px-4 py-2 text-sm text-[var(--ink)] transition-shadow placeholder:text-[var(--ink-faint)] focus:shadow-[var(--shadow-2)] focus:outline-none";
const LABEL = "mb-1 block text-[12px] text-[var(--ink-faint)]";

function newRef(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Append-only adjustment: writes a new ledger row with a required reason.
 * Two steps (check, then confirm) so nothing is recorded by a stray Enter.
 */
export function AdjustmentForm({ defaultAccountId, tokenSymbol }: { defaultAccountId?: string; tokenSymbol: string }) {
  const router = useRouter();
  const [accountId, setAccountId] = useState(defaultAccountId ?? "");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [clientRef, setClientRef] = useState(newRef);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "done"; text: string } | null>(null);

  const draft = { accountId, delta, reason, clientRef };

  function review(event: React.FormEvent) {
    event.preventDefault();
    const checked = checkAdjustment(draft);
    if (!checked.ok) {
      setMessage({ kind: "error", text: checked.error });
      return;
    }
    setMessage(null);
    setConfirming(true);
  }

  async function submit() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/ledger/adjust", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; balanceAfter?: string };
      if (!res.ok) {
        setMessage({ kind: "error", text: data.error ?? `Request failed (${res.status}).` });
        return;
      }
      setMessage({ kind: "done", text: `Recorded. Account ${accountId} balance is now ${data.balanceAfter} ${tokenSymbol}.` });
      setDelta("");
      setReason("");
      setClientRef(newRef());
      setConfirming(false);
      router.refresh();
    } catch {
      setMessage({ kind: "error", text: "Network error. Nothing was confirmed; check the ledger before retrying." });
    } finally {
      setBusy(false);
    }
  }

  const isDebit = delta.trim().startsWith("-");
  const amount = delta.trim().replace(/^[+-]/, "");

  return (
    <form onSubmit={review} className="card card-pad">
      <h2 className="news-label text-[19px] text-[var(--ink)]">Record an adjustment</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-[var(--ink-light)]">
        Adds a new ledger entry; nothing is edited or deleted. To undo one, record the opposite amount with its own
        reason. Your account and the reason are kept with the entry.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr]">
        <label>
          <span className={LABEL}>Account ID</span>
          <input
            className={FIELD}
            inputMode="numeric"
            value={accountId}
            onChange={(e) => {
              setAccountId(e.target.value);
              setConfirming(false);
            }}
            placeholder="e.g. 42"
            required
          />
        </label>
        <label>
          <span className={LABEL}>Amount ({tokenSymbol}; negative to debit)</span>
          <input
            className={FIELD}
            inputMode="decimal"
            value={delta}
            onChange={(e) => {
              setDelta(e.target.value);
              setConfirming(false);
            }}
            placeholder="e.g. 25 or -12.5"
            required
          />
        </label>
      </div>
      <label className="mt-3 block">
        <span className={LABEL}>
          Reason (required, {ADJUSTMENT_REASON_MIN}–{ADJUSTMENT_REASON_MAX} characters)
        </span>
        <textarea
          className={`${FIELD} min-h-[84px] rounded-2xl`}
          value={reason}
          maxLength={ADJUSTMENT_REASON_MAX}
          onChange={(e) => {
            setReason(e.target.value);
            setConfirming(false);
          }}
          placeholder="What happened and where it was agreed, e.g. 'Correct double credit on 3 Dec, ticket #12'"
          required
        />
      </label>

      {message && (
        <p role="status" className="mt-3 text-[13px] text-[var(--ink)]">
          {message.kind === "error" ? "✕ " : "✓ "}
          {message.text}
        </p>
      )}

      {confirming ? (
        <div className="mt-4 rounded-2xl bg-[var(--paper-tint)] p-4">
          <p className="text-[14px] text-[var(--ink)]">
            {isDebit ? "Debit" : "Credit"} <span className="numeral">{amount}</span> {tokenSymbol}{" "}
            {isDebit ? "from" : "to"} account <span className="numeral">{accountId}</span>?
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={submit}
              disabled={busy}
              className="rounded-full bg-[var(--ink)] px-5 py-2 text-[13px] text-[var(--paper)] disabled:opacity-50"
            >
              {busy ? "Recording…" : "Confirm and record"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="ctl px-4 py-2 text-[13px]">
              Back
            </button>
          </div>
        </div>
      ) : (
        <button type="submit" className="mt-4 rounded-full bg-[var(--ink)] px-5 py-2 text-[13px] text-[var(--paper)]">
          Check
        </button>
      )}
    </form>
  );
}
