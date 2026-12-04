"use client";

// Human review gate — operators approve or reject agent-proposed verdicts,
// and can propose verdicts themselves for claims the agent does not cover.
// Approval publishes; rejection returns the claim to the unresolved pool.
// Access: SIWE session address on the operator allowlist (or dev mode).

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ReviewerSignIn } from "@/components/ledger/ReviewerSignIn";

interface QueueItem {
  resolution: {
    id: string;
    verdict: "true" | "false" | "partial" | "unresolved";
    evidence: Array<{ url: string; excerpt: string; kind: string }>;
    reasoning: string;
    resolvedBy: string;
    createdAt: string;
  };
  claim: {
    id: string;
    speakerName: string;
    party: string | null;
    verbatimQuote: string;
    normalizedClaim: string;
    sourceUrl: string;
    utteredAt: string;
    topic: string;
  };
}

const VERDICT_LABEL: Record<string, string> = {
  true: "RESOLVED TRUE",
  false: "RESOLVED FALSE",
  partial: "PARTIALLY TRUE",
  unresolved: "UNRESOLVED",
};

const VERDICTS = ["true", "false", "partial", "unresolved"] as const;
const EVIDENCE_KINDS = ["division", "ons", "hansard", "obr", "other"] as const;

interface EvidenceDraft {
  url: string;
  excerpt: string;
  kind: string;
}

const EMPTY_EVIDENCE: EvidenceDraft = { url: "", excerpt: "", kind: "other" };

const FIELD_CLASS =
  "w-full rounded-full bg-[var(--surface)] px-4 py-2 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow placeholder:text-[var(--ink-faint)] focus:shadow-[var(--shadow-2)] focus:outline-none";
const TEXTAREA_CLASS = FIELD_CLASS.replace("rounded-full", "rounded-2xl");
const LABEL_CLASS = "mb-1 block text-[12px] text-[var(--ink-faint)]";

// Operator tool: propose a verdict for any claim directly. The proposal
// enters the queue above and still publishes only through approval.
function ProposeVerdict({ onProposed }: { onProposed: () => Promise<void> }) {
  const [claimId, setClaimId] = useState("");
  const [verdict, setVerdict] = useState<string>("true");
  const [reasoning, setReasoning] = useState("");
  const [evidence, setEvidence] = useState<EvidenceDraft[]>([EMPTY_EVIDENCE]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const setRow = (i: number, patch: Partial<EvidenceDraft>) =>
    setEvidence((rows) =>
      rows.map((row, j) => (j === i ? { ...row, ...patch } : row)),
    );

  const submit = useCallback(async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/ledger/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "propose",
          claimId: claimId.trim(),
          verdict,
          reasoning,
          // Rows left fully blank are omitted, not rejected.
          evidence: evidence.filter((e) => e.url.trim() || e.excerpt.trim()),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice(body.error || `HTTP ${res.status}`);
        return;
      }
      setClaimId("");
      setReasoning("");
      setEvidence([EMPTY_EVIDENCE]);
      setNotice(`queued for review: ${body.resolutionId}`);
      await onProposed();
    } catch {
      setNotice("failed to submit proposal");
    } finally {
      setBusy(false);
    }
  }, [claimId, verdict, reasoning, evidence, onProposed]);

  return (
    <section className="mt-6">
      <h2 className="news-label text-[22px] text-[var(--ink)]">
        Propose a verdict
      </h2>
      <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--ink-light)]">
        For claims outside the agent&rsquo;s coverage (policy outcomes,
        spending). The proposal joins the queue above and publishes only on
        approval. Every verdict except unresolved needs a document chain.
      </p>

      <div className="card card-pad mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
          <div>
            <label className={LABEL_CLASS} htmlFor="propose-claim-id">
              Claim id (32 hex)
            </label>
            <input
              id="propose-claim-id"
              value={claimId}
              onChange={(e) => setClaimId(e.target.value)}
              placeholder="e.g. 3f2a…"
              className={FIELD_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS} htmlFor="propose-verdict">
              Verdict
            </label>
            <select
              id="propose-verdict"
              value={verdict}
              onChange={(e) => setVerdict(e.target.value)}
              className={FIELD_CLASS}
            >
              {VERDICTS.map((v) => (
                <option key={v} value={v}>
                  {VERDICT_LABEL[v]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS} htmlFor="propose-reasoning">
            Basis for the reviewer (20&ndash;1200 chars)
          </label>
          <textarea
            id="propose-reasoning"
            value={reasoning}
            onChange={(e) => setReasoning(e.target.value)}
            rows={3}
            placeholder="What the records show, stated plainly."
            className={TEXTAREA_CLASS}
          />
        </div>

        <div>
          <p className={LABEL_CLASS}>Evidence chain (https sources)</p>
          <div className="space-y-2">
            {evidence.map((row, i) => (
              <div
                key={i}
                className="grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto]"
              >
                <input
                  value={row.url}
                  onChange={(e) => setRow(i, { url: e.target.value })}
                  placeholder="https://…"
                  aria-label={`evidence ${i + 1} url`}
                  className={FIELD_CLASS}
                />
                <input
                  value={row.excerpt}
                  onChange={(e) => setRow(i, { excerpt: e.target.value })}
                  placeholder="what the record shows (10-600 chars)"
                  aria-label={`evidence ${i + 1} excerpt`}
                  className={FIELD_CLASS}
                />
                <select
                  value={row.kind}
                  onChange={(e) => setRow(i, { kind: e.target.value })}
                  aria-label={`evidence ${i + 1} kind`}
                  className={FIELD_CLASS}
                >
                  {EVIDENCE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() =>
                    setEvidence((rows) => rows.filter((_, j) => j !== i))
                  }
                  disabled={evidence.length === 1}
                  className="ctl h-9 w-9 self-center text-[15px] text-[var(--ink-faint)] disabled:opacity-40"
                  aria-label={`remove evidence ${i + 1}`}
                >
                  &times;
                </button>
              </div>
            ))}
          </div>
          {evidence.length < 3 && (
            <button
              onClick={() => setEvidence((rows) => [...rows, EMPTY_EVIDENCE])}
              className="ctl mt-2 px-3 py-1.5 text-[13px] text-[var(--ink-light)]"
            >
              + add evidence row
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => void submit()}
            disabled={busy}
            className="rounded-full bg-[var(--ink)] px-5 py-2 text-sm font-medium text-[var(--paper)] transition-shadow hover:shadow-[var(--shadow-2)] disabled:opacity-40"
          >
            Submit proposal
          </button>
          {notice && (
            <span className="text-[13px] text-[var(--ink-light)]">
              {notice}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

export default function LedgerReviewPage() {
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // "loading" until the first fetch; "signin" = no session; "forbidden" =
  // session exists but the address is not a reviewer; "ok" = queue visible.
  const [access, setAccess] = useState<"loading" | "signin" | "forbidden" | "ok">("loading");
  const [sessionAddress, setSessionAddress] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ledger/review", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        const body = (await res.json().catch(() => ({}))) as { reason?: string; address?: string };
        setAccess(res.status === 403 || body.reason === "not-reviewer" ? "forbidden" : "signin");
        setSessionAddress(body.address ?? null);
        setQueue([]);
        setError(null);
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || `HTTP ${res.status}`);
        setQueue([]);
        return;
      }
      const body = await res.json();
      setAccess("ok");
      setQueue(body.queue || []);
      setError(null);
    } catch {
      setError("failed to load queue");
      setQueue([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = useCallback(
    async (resolutionId: string, action: "approve" | "reject") => {
      setBusy(resolutionId);
      try {
        const res = await fetch("/api/ledger/review", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ resolutionId, action }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          setError(body.error || `HTTP ${res.status}`);
        }
        await load();
      } finally {
        setBusy(null);
      }
    },
    [load],
  );

  return (
    <section className="mx-auto max-w-4xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link href="/ledger" className="transition-colors hover:text-[var(--ink)]">
            &larr; The Ledger
          </Link>
          <span aria-hidden>&middot;</span>
          <span>Review Queue</span>
        </div>
        <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[40px]">
          Verdict Review
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-light)]">
          Proposed verdicts (agent and human alike) await sign-off here. Approval
          publishes; rejection returns the claim to the unresolved pool. No
          negative verdict can publish any other way.
        </p>
      </header>

      {error && (
        <p className="card card-pad mb-4 text-sm text-[var(--ink)]">
          {error}
        </p>
      )}

      {access === "loading" && queue === null && (
        <p className="text-sm text-[var(--ink-faint)]">
          Loading queue&hellip;
        </p>
      )}

      {(access === "signin" || access === "forbidden") && (
        <ReviewerSignIn reason={access} sessionAddress={sessionAddress} onSignedIn={load} />
      )}

      {access === "ok" && queue !== null && queue.length === 0 && !error && (
        <div className="card card-pad py-10 text-center">
          <p className="news-label text-xl text-[var(--ink)]">
            The queue is clear.
          </p>
          <p className="mt-2 text-sm text-[var(--ink-light)]">
            New proposals arrive when the resolution pass runs.
          </p>
        </div>
      )}

      <ul className="space-y-4">
        {(access === "ok" ? queue ?? [] : []).map(({ resolution, claim }) => (
          <li key={resolution.id} className="card card-pad">
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
              <span className="font-semibold uppercase tracking-[0.06em] text-[var(--ink)]">
                {VERDICT_LABEL[resolution.verdict]}
              </span>
              <span className="text-[var(--ink-light)]">{claim.topic}</span>
              <span className="text-[var(--ink-faint)]">{resolution.resolvedBy}</span>
            </div>

            <p className="news-label text-[18px] text-[var(--ink)]">
              {claim.speakerName}
              {claim.party ? ` (${claim.party})` : ""} · {claim.utteredAt}
            </p>
            <blockquote className="mt-2 font-news text-[17px] leading-relaxed text-[var(--ink)]">
              &ldquo;{claim.verbatimQuote}&rdquo;
            </blockquote>
            <p className="mt-1 text-[13px] text-[var(--ink-light)]">
              {claim.normalizedClaim} &middot;{" "}
              <a
                href={claim.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--ink)] underline underline-offset-2"
              >
                Hansard
              </a>
            </p>

            <div className="mt-4 rounded-xl bg-[var(--paper-tint)] p-3 @lg:p-4">
              <p className="text-[12px] text-[var(--ink-faint)]">
                Proposer&rsquo;s basis (not published)
              </p>
              <p className="mt-1 text-sm text-[var(--ink-light)]">
                {resolution.reasoning}
              </p>
              <p className="mt-3 text-[12px] text-[var(--ink-faint)]">
                Evidence chain
              </p>
              <ul className="mt-1 space-y-1">
                {resolution.evidence.map((e, i) => (
                  <li key={i} className="text-[13px] text-[var(--ink-light)]">
                    <a
                      href={e.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--ink)] underline underline-offset-2"
                    >
                      [{e.kind}]
                    </a>{" "}
                    {e.excerpt}
                  </li>
                ))}
                {resolution.evidence.length === 0 && (
                  <li className="text-[13px] italic text-[var(--ink-faint)]">
                    none (unresolved proposals carry no evidence)
                  </li>
                )}
              </ul>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={() => decide(resolution.id, "approve")}
                disabled={busy === resolution.id}
                className="rounded-full bg-[var(--ink)] px-5 py-2 text-sm font-medium text-[var(--paper)] transition-shadow hover:shadow-[var(--shadow-2)] disabled:opacity-40"
              >
                Approve &amp; publish
              </button>
              <button
                onClick={() => decide(resolution.id, "reject")}
                disabled={busy === resolution.id}
                className="ctl px-5 py-2 text-sm text-[var(--ink-light)] disabled:opacity-40"
              >
                Reject
              </button>
            </div>
          </li>
        ))}
      </ul>

      {access === "ok" && <ProposeVerdict onProposed={load} />}
    </section>
  );
}
