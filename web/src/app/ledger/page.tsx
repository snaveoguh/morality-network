import Link from "next/link";
import {
  getAnsweredDisputes,
  getLedgerWeekSnapshot,
  getPublishedVerdicts,
} from "@/lib/ledger/service";
import type { LedgerDispute } from "@/lib/db/ledger-disputes";
import type {
  LedgerClaim,
  LedgerResolution,
  LedgerWeekSnapshot,
} from "@/lib/ledger/types";
import { BRAND_NAME, withBrand } from "@/lib/brand";

export const revalidate = 1800; // 30 min ISR
export const maxDuration = 120; // first render may run live extraction

export const metadata = {
  title: withBrand("The Claim Ledger"),
  description:
    "Checkable claims made at Prime Minister's Questions, quoted verbatim and linked to Hansard. No verdicts — sources only.",
};

// Ledger style is sworn: quote, source, date, classification. The copy on
// this page must never editorialise a claim or infer motive (spec Principles).

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

const CLAIM_TYPE_LABEL: Record<LedgerClaim["claimType"], string> = {
  retrodictable: "Checkable now",
  predictive: "Checkable later",
  unfalsifiable: "Not checkable",
};

const TOPIC_LABEL: Record<LedgerClaim["topic"], string> = {
  statistics: "Statistics",
  "voting-record": "Voting record",
  "policy-outcome": "Policy outcome",
  spending: "Spending",
  other: "Other",
};

function formatSittingDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function groupBySpeaker(claims: LedgerClaim[]): Array<[string, LedgerClaim[]]> {
  const groups = new Map<string, LedgerClaim[]>();
  for (const claim of claims) {
    const key = claim.speaker.name;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(claim);
  }
  return [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
}

// Published verdict vocabulary (spec Principles §4 — fixed, no motive).
const VERDICT_LABEL: Record<LedgerResolution["verdict"], string> = {
  true: "Resolved true",
  false: "Resolved false",
  partial: "Partially true",
  unresolved: "Unresolved",
};

function ClaimRow({
  claim,
  resolution,
  disputes,
}: {
  claim: LedgerClaim;
  resolution?: LedgerResolution;
  disputes?: LedgerDispute[];
}) {
  return (
    <li className="rounded-xl px-3 py-4 transition-colors hover:bg-[var(--paper-tint)] @lg:px-4">
      <blockquote className="font-news text-[17px] leading-relaxed text-[var(--ink)] @lg:text-[19px]">
        &ldquo;{claim.verbatimQuote}&rdquo;
      </blockquote>

      <p className="mt-2 text-sm leading-relaxed text-[var(--ink-light)]">
        {claim.normalizedClaim}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ink-faint)]">
        {resolution ? (
          <span className="font-medium text-[var(--ink)]">
            {VERDICT_LABEL[resolution.verdict]}
          </span>
        ) : (
          <span className="font-medium text-[var(--ink)]">
            {CLAIM_TYPE_LABEL[claim.claimType]}
          </span>
        )}
        <span className="text-[var(--ink-light)]">
          {TOPIC_LABEL[claim.topic]}
        </span>
        {claim.resolutionDue && <span>due {claim.resolutionDue}</span>}
        {claim.occurrences > 1 && (
          <span>repeated &times;{claim.occurrences}</span>
        )}
        <a
          href={claim.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--ink-light)] underline decoration-1 underline-offset-2 transition-colors hover:text-[var(--ink)]"
        >
          Source: Hansard
        </a>
        <Link
          href={`/ledger/dispute?claim=${claim.id}`}
          className="underline decoration-1 underline-offset-2 transition-colors hover:text-[var(--ink)]"
        >
          Dispute
        </Link>
      </div>

      {disputes && disputes.length > 0 && (
        <div className="mt-3 space-y-2 rounded-xl bg-[var(--paper-tint)] p-3">
          {disputes.map((d) => (
            <div key={d.id}>
              <p className="text-[12px] font-medium text-[var(--ink)]">
                Disputed — right of reply
              </p>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--ink-light)]">
                {d.body}
              </p>
              {d.response && (
                <p className="mt-1 text-[13px] italic leading-relaxed text-[var(--ink-faint)]">
                  Ledger response: {d.response}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {resolution && resolution.evidence.length > 0 && (
        <div className="mt-3">
          <p className="text-[12px] text-[var(--ink-faint)]">Evidence</p>
          <ul className="mt-1 space-y-1">
            {resolution.evidence.map((e, i) => (
              <li
                key={i}
                className="text-[13px] leading-relaxed text-[var(--ink-light)]"
              >
                <a
                  href={e.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--ink)] underline decoration-1 underline-offset-2"
                >
                  [{e.kind}]
                </a>{" "}
                {e.excerpt}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

const LEDGER_SECTIONS: Array<{ href: string; title: string; dek: string; current?: boolean }> = [
  { href: "/ledger", title: "This Week\u2019s Claims", dek: "PMQs, quoted & sourced", current: true },
  { href: "/ledger/manifestos", title: "Manifesto Commitments", dek: "What the parties wrote down" },
  { href: "/ledger/funding", title: "Who Funds the Parties", dek: "Electoral Commission register" },
  { href: "/ledger/pledges", title: "Pledges", dek: "Public money, promised & tracked" },
  { href: "/ledger/corrections", title: "Corrections Register", dek: "Prototype \u00b7 days to correct the record" },
];

export default async function LedgerPage() {
  const snapshot = await withTimeout<LedgerWeekSnapshot | null>(
    getLedgerWeekSnapshot(),
    90_000,
    null,
  );

  const claims = snapshot?.claims ?? [];
  const claimIds = claims.map((c) => c.id);
  const [verdicts, disputes] = await Promise.all([
    getPublishedVerdicts(claimIds),
    getAnsweredDisputes(claimIds),
  ]);
  const bySpeaker = groupBySpeaker(claims);
  const checkable = claims.filter((c) => c.claimType !== "unfalsifiable");

  return (
    <section className="mx-auto max-w-4xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link href="/" className="transition-colors hover:text-[var(--ink)]">
            &larr; Front Page
          </Link>
          <span aria-hidden>&middot;</span>
          <span>The Claim Ledger</span>
        </div>
        <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[40px]">
          This Week&rsquo;s Checkable Claims
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-light)]">
          Claims made at Prime Minister&rsquo;s Questions, quoted verbatim and
          linked to the official record. No verdicts are published here. Each
          claim is classified by whether records could check it — resolution
          against primary sources comes next.
        </p>
      </header>

      {/* Ledger section grid — same hub pattern as /coop's Playground:
          a visible card grid beats a nav dropdown for a growing set of
          sub-pages. */}
      <nav
        aria-label="Claim Ledger sections"
        className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5"
      >
        {LEDGER_SECTIONS.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            aria-current={s.current ? "page" : undefined}
            className={`card lift card-pad block ${
              s.current ? "!bg-[var(--ink)]" : ""
            }`}
          >
            <span
              className={`news-label text-[16px] leading-snug ${
                s.current ? "text-[var(--paper)]" : "text-[var(--ink)]"
              }`}
            >
              {s.title}
            </span>
            <p
              className={`mt-1 text-[12px] leading-snug ${
                s.current ? "text-[var(--paper)]/70" : "text-[var(--ink-faint)]"
              }`}
            >
              {s.dek}
            </p>
          </Link>
        ))}
      </nav>

      {snapshot && (
        <div className="card card-pad mb-4">
          <p className="text-[13px] text-[var(--ink-faint)]">
            <strong className="font-medium text-[var(--ink)]">
              {formatSittingDate(snapshot.debate.date)}
            </strong>
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-3 @md:grid-cols-4">
            {(
              [
                ["Claims", claims.length],
                ["Checkable", checkable.length],
                ["Resolved", verdicts.size],
                ["Contributions scanned", snapshot.contributionsScanned],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-[12px] text-[var(--ink-faint)]">{label}</dt>
                <dd className="font-mono text-[20px] text-[var(--ink)]">{value}</dd>
              </div>
            ))}
          </dl>
          <a
            href={snapshot.debate.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 inline-block text-[13px] text-[var(--ink-light)] underline decoration-1 underline-offset-2 hover:text-[var(--ink)]"
          >
            Full transcript
          </a>
        </div>
      )}

      {snapshot &&
        Date.now() - new Date(snapshot.debate.date).getTime() >
          13 * 24 * 60 * 60 * 1000 && (
          <div className="card card-pad mb-4">
            <p className="news-label text-[17px] text-[var(--ink)]">
              The House is not sitting
            </p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--ink-light)]">
              No Prime Minister&rsquo;s Questions has been held since{" "}
              {formatSittingDate(snapshot.debate.date)} — the Commons is in
              recess. The ledger checks Hansard every Wednesday and resumes
              automatically at the next sitting PMQs.
            </p>
          </div>
        )}

      {claims.length === 0 && (
        <div className="card card-pad py-10 text-center">
          <p className="news-label text-xl text-[var(--ink)]">
            {snapshot
              ? "Extraction for the latest session has not run yet."
              : "The latest session is still being prepared."}
          </p>
          <p className="mt-2 text-sm text-[var(--ink-light)]">
            Claims publish after each Prime Minister&rsquo;s Questions. Check
            back shortly.
          </p>
        </div>
      )}

      <div className="space-y-4">
        {bySpeaker.map(([speaker, speakerClaims]) => {
          const meta = speakerClaims[0].speaker;
          return (
            <section key={speaker} className="card px-1 py-4 @lg:px-2">
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 px-3 @lg:px-4">
                <h2 className="news-label text-[20px] text-[var(--ink)]">
                  {meta.memberId ? (
                    <Link
                      href={`/ledger/member/${meta.memberId}`}
                      className="transition-colors hover:underline"
                    >
                      {speaker}
                    </Link>
                  ) : (
                    speaker
                  )}
                </h2>
                <span className="text-[12px] text-[var(--ink-faint)]">
                  {[meta.constituency, meta.party].filter(Boolean).join(" · ") ||
                    "—"}{" "}
                  · {speakerClaims.length}{" "}
                  {speakerClaims.length === 1 ? "claim" : "claims"}
                </span>
              </div>
              <ul className="space-y-1">
                {speakerClaims.map((claim) => (
                  <ClaimRow
                    key={claim.id}
                    claim={claim}
                    resolution={verdicts.get(claim.id)}
                    disputes={disputes.get(claim.id)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <footer className="mt-10 pb-8 text-center text-[12px] leading-relaxed text-[var(--ink-faint)]">
        <p>
          {BRAND_NAME} &middot; the claim ledger &middot; quotes are verbatim from
          Hansard &middot; classifications are machine-proposed
          {claims[0] &&
            ` (${claims[0].extractedBy.model}, ${claims[0].extractedBy.version})`}
        </p>
        <p className="mt-1">
          errors in extraction are visible by construction — every quote links
          its source
        </p>
      </footer>
    </section>
  );
}
