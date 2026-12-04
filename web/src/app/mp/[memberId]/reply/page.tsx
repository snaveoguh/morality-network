"use client";

// Right of reply for the MP Record (MP_RECORD_SPEC §9). Replies are published
// only after an operator verifies the sender's office; the contact address is
// never published.

import { Suspense, use, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

const inputClass =
  "mt-1 w-full rounded-full bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow focus:shadow-[var(--shadow-2)] focus:outline-none";
const textareaClass = inputClass.replace("rounded-full", "rounded-2xl");
const labelClass = "text-[12px] text-[var(--ink-faint)]";

export default function MpReplyPage({ params }: { params: Promise<{ memberId: string }> }) {
  const { memberId } = use(params);
  return (
    <Suspense fallback={null}>
      <ReplyForm memberId={memberId} />
    </Suspense>
  );
}

function ReplyForm({ memberId }: { memberId: string }) {
  const search = useSearchParams();
  const [subjectRecord, setSubjectRecord] = useState(search.get("entry") ?? "");
  const [body, setBody] = useState("");
  const [contact, setContact] = useState("");
  const [identity, setIdentity] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("busy");
    try {
      const res = await fetch(`/api/mp/${memberId}/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, contact, identity: identity || undefined, subjectRecord: subjectRecord || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      setState(res.ok ? "done" : "error");
      setMessage(json.note ?? json.error ?? `HTTP ${res.status}`);
    } catch {
      setState("error");
      setMessage("Submission failed. Please try again.");
    }
  };

  return (
    <article className="mx-auto max-w-2xl py-6">
      <p className="mb-2 text-[13px] text-[var(--ink-faint)]">
        <Link href={`/mp/${memberId}`} className="transition-colors hover:text-[var(--ink)]">&larr; Back to the record</Link>
      </p>
      <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[36px]">Right of reply</h1>
      <p className="mb-5 mt-2 text-[15px] leading-relaxed text-[var(--ink-light)]">
        The Member, or their office, can attach a response to this record or to a specific entry. We check that a reply
        comes from the Member&rsquo;s office before publishing it, then show it in full beside the record. Use the same
        form to tell us about an error; corrections are published in the corrections log.
      </p>
      {state === "done" ? (
        <p className="card card-pad text-sm text-[var(--ink)]">{message}</p>
      ) : (
        <form onSubmit={submit} className="card card-pad space-y-4">
          <label className="block">
            <span className={labelClass}>Entry (optional — register entry id, ECRef or figure)</span>
            <input value={subjectRecord} onChange={(e) => setSubjectRecord(e.target.value)} className={inputClass} maxLength={200} />
          </label>
          <label className="block">
            <span className={labelClass}>Your reply (20–4,000 characters)</span>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} className={`${textareaClass} h-40`} required minLength={20} maxLength={4000} />
          </label>
          <label className="block">
            <span className={labelClass}>Who you are (e.g. office of the Member)</span>
            <input value={identity} onChange={(e) => setIdentity(e.target.value)} className={inputClass} maxLength={200} />
          </label>
          <label className="block">
            <span className={labelClass}>Contact email (not published)</span>
            <input type="email" value={contact} onChange={(e) => setContact(e.target.value)} className={inputClass} required maxLength={200} />
          </label>
          <button type="submit" disabled={state === "busy"} className="rounded-full bg-[var(--ink)] px-5 py-2.5 text-sm font-medium text-[var(--paper)] transition-shadow hover:shadow-[var(--shadow-2)] disabled:opacity-40">
            {state === "busy" ? "Sending…" : "Send"}
          </button>
          {state === "error" && message && <p className="text-sm text-[var(--ink)]">{message}</p>}
        </form>
      )}
    </article>
  );
}
