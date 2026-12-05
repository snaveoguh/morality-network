"use client";

// Right of reply — dispute submission form (spec §Legal guardrails).
// Quoted figures (or anyone) can dispute a claim; disputes display inline
// only after verification and an operator response.

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

function DisputeForm() {
  const params = useSearchParams();
  const [claimId, setClaimId] = useState(params.get("claim") ?? "");
  const [body, setBody] = useState("");
  const [contact, setContact] = useState("");
  const [identity, setIdentity] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    try {
      const res = await fetch("/api/ledger/dispute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimId, body, contact, identity: identity || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setState("done");
        setMessage(json.note ?? "Submitted.");
      } else {
        setState("error");
        setMessage(json.error ?? `HTTP ${res.status}`);
      }
    } catch {
      setState("error");
      setMessage("submission failed — try again");
    }
  };

  if (state === "done") {
    return (
      <div className="card card-pad py-10 text-center">
        <p className="news-label text-xl text-[var(--ink)]">
          Dispute received.
        </p>
        <p className="mt-2 text-sm text-[var(--ink-light)]">
          {message}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="card card-pad space-y-5">
      <div>
        <label className="text-[12px] text-[var(--ink-faint)]">
          Claim id (from the claim&rsquo;s dispute link)
        </label>
        <input
          value={claimId}
          onChange={(e) => setClaimId(e.target.value.trim())}
          required
          pattern="[a-f0-9]{32}"
          className="mt-1 w-full rounded-full bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow focus:shadow-[var(--shadow-2)] focus:outline-none"
        />
      </div>
      <div>
        <label className="text-[12px] text-[var(--ink-faint)]">
          Your dispute — what the record shows, with links where possible
        </label>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          required
          minLength={20}
          maxLength={4000}
          rows={6}
          className="mt-1 w-full rounded-2xl bg-[var(--surface)] px-4 py-3 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow focus:shadow-[var(--shadow-2)] focus:outline-none"
        />
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <label className="text-[12px] text-[var(--ink-faint)]">
            Contact email (for verification; never displayed)
          </label>
          <input
            type="email"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            required
            className="mt-1 w-full rounded-full bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow focus:shadow-[var(--shadow-2)] focus:outline-none"
          />
        </div>
        <div>
          <label className="text-[12px] text-[var(--ink-faint)]">
            Acting for the quoted figure? Name your office (optional)
          </label>
          <input
            value={identity}
            onChange={(e) => setIdentity(e.target.value)}
            className="mt-1 w-full rounded-full bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow focus:shadow-[var(--shadow-2)] focus:outline-none"
          />
        </div>
      </div>
      {state === "error" && (
        <p className="rounded-xl bg-[var(--paper-tint)] px-3 py-2 text-sm text-[var(--ink)]">
          {message}
        </p>
      )}
      <button
        type="submit"
        disabled={state === "busy"}
        className="rounded-full bg-[var(--ink)] px-5 py-2.5 text-sm font-medium text-[var(--paper)] transition-shadow hover:shadow-[var(--shadow-2)] disabled:opacity-40"
      >
        Submit dispute
      </button>
    </form>
  );
}

export default function LedgerDisputePage() {
  return (
    <section className="mx-auto max-w-2xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link href="/ledger" className="transition-colors hover:text-[var(--ink)]">
            &larr; The Ledger
          </Link>
          <span aria-hidden>&middot;</span>
          <span>Right of Reply</span>
        </div>
        <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[40px]">
          Dispute a Claim
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-[var(--ink-light)]">
          Any quoted figure — or anyone with better records — can dispute an
          entry. Verified disputes and their responses display inline with the
          claim. Corrections are published, versioned, and fast.
        </p>
      </header>
      <Suspense fallback={null}>
        <DisputeForm />
      </Suspense>
    </section>
  );
}
