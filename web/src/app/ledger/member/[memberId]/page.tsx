import Link from "next/link";
import { notFound } from "next/navigation";
import { getPublishedVerdicts } from "@/lib/ledger/service";
import { computeCalibration } from "@/lib/ledger/score";
import type { LedgerClaim, LedgerResolution } from "@/lib/ledger/types";
import { BRAND_NAME, withBrand } from "@/lib/brand";
import { getMemberInterestEdges } from "@/lib/funding/member-profile";

export const revalidate = 1800;

// Per-entity record page (spec Phase C). Sworn style: quotes, sources,
// verdicts with evidence. The calibration score is WITHHELD below the n≥20
// display threshold — progress toward it is shown instead, and the
// checkability rate publishes regardless (it is itself signal).

export const metadata = {
  title: withBrand("Member Record — The Claim Ledger"),
  description:
    "Longitudinal claim record for a UK Member of Parliament: verbatim quotes, sources, resolved verdicts.",
};

const VERDICT_LABEL: Record<LedgerResolution["verdict"], string> = {
  true: "Resolved true",
  false: "Resolved false",
  partial: "Partially true",
  unresolved: "Unresolved",
};

const CLAIM_TYPE_LABEL: Record<LedgerClaim["claimType"], string> = {
  retrodictable: "Checkable now",
  predictive: "Checkable later",
  unfalsifiable: "Not checkable",
};

async function loadMemberClaims(memberId: number): Promise<LedgerClaim[]> {
  if (!process.env.DATABASE_URL) return [];
  try {
    const { listLedgerClaimsForMember } = await import(
      "@/lib/db/ledger-claims"
    );
    return await listLedgerClaimsForMember(memberId);
  } catch (error) {
    console.warn("[ledger/member] claims read failed:", error);
    return [];
  }
}

export default async function MemberLedgerPage({
  params,
}: {
  params: Promise<{ memberId: string }>;
}) {
  const { memberId: rawId } = await params;
  const memberId = Number.parseInt(rawId, 10);
  if (!Number.isFinite(memberId) || memberId <= 0) notFound();

  const claims = await loadMemberClaims(memberId);
  if (claims.length === 0) notFound();

  const [verdicts, interestGroups] = await Promise.all([
    getPublishedVerdicts(claims.map((c) => c.id)),
    getMemberInterestEdges(memberId),
  ]);
  const calibration = computeCalibration(claims, verdicts);
  const speaker = claims[0].speaker;

  return (
    <section className="mx-auto max-w-4xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link href="/ledger" className="transition-colors hover:text-[var(--ink)]">
            &larr; The Ledger
          </Link>
          <span aria-hidden>&middot;</span>
          <span>Member Record</span>
        </div>
        <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[40px]">
          {speaker.name}
        </h1>
        <p className="mt-1 text-sm text-[var(--ink-light)]">
          {[speaker.constituency, speaker.party].filter(Boolean).join(" · ") || "—"}
          {" · "}
          <a
            href={`https://members.parliament.uk/member/${memberId}`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-1 underline-offset-2 hover:text-[var(--ink)]"
          >
            Parliament profile
          </a>
        </p>
      </header>

      <div className="mb-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="card card-pad">
            <p className="font-mono text-[22px] text-[var(--ink)]">
              {calibration.nClaims}
            </p>
            <p className="text-[12px] text-[var(--ink-faint)]">claims on record</p>
          </div>
          <div className="card card-pad">
            <p className="font-mono text-[22px] text-[var(--ink)]">
              {calibration.nResolved}
            </p>
            <p className="text-[12px] text-[var(--ink-faint)]">resolved</p>
          </div>
          <div className="card card-pad">
            <p className="font-mono text-[22px] text-[var(--ink)]">
              {calibration.checkabilityRate}%
            </p>
            <p className="text-[12px] text-[var(--ink-faint)]">checkability rate</p>
          </div>
          <div className="card card-pad">
            {calibration.scoreVisible ? (
              <>
                <p className="font-mono text-[22px] text-[var(--ink)]">
                  {calibration.pctTrue}%
                </p>
                <p className="text-[12px] text-[var(--ink-faint)]">
                  resolved true (n={calibration.nResolved})
                </p>
              </>
            ) : (
              <>
                <p className="font-mono text-[22px] text-[var(--ink-faint)]">
                  &mdash;
                </p>
                <p className="text-[12px] text-[var(--ink-faint)]">
                  score at 20 resolved ({calibration.resolvedNeeded} to go)
                </p>
              </>
            )}
          </div>
        </div>
        <p className="mt-2 text-[12px] text-[var(--ink-faint)]">
          no score displays below 20 resolved claims — small samples mislead
          in both directions
        </p>
      </div>

      <ul className="card space-y-1 px-1 py-2 @lg:px-2">
        {claims.map((claim) => {
          const resolution = verdicts.get(claim.id);
          return (
            <li
              key={claim.id}
              className="rounded-xl px-3 py-4 transition-colors hover:bg-[var(--paper-tint)] @lg:px-4"
            >
              <blockquote className="font-news text-[17px] leading-relaxed text-[var(--ink)] @lg:text-[19px]">
                &ldquo;{claim.verbatimQuote}&rdquo;
              </blockquote>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ink-light)]">
                {claim.normalizedClaim}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ink-faint)]">
                {resolution && resolution.verdict !== "unresolved" ? (
                  <span className="font-medium text-[var(--ink)]">
                    {VERDICT_LABEL[resolution.verdict]}
                  </span>
                ) : (
                  <span className="font-medium text-[var(--ink)]">
                    {CLAIM_TYPE_LABEL[claim.claimType]}
                  </span>
                )}
                <span className="text-[var(--ink-light)]">
                  {claim.context === "budget" ? "Budget" : "PMQs"} ·{" "}
                  {claim.utteredAt}
                </span>
                <a
                  href={claim.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--ink-light)] underline decoration-1 underline-offset-2 hover:text-[var(--ink)]"
                >
                  Source: Hansard
                </a>
              </div>
              {resolution && resolution.evidence.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {resolution.evidence.map((e, i) => (
                    <li key={i} className="text-[13px] leading-relaxed text-[var(--ink-light)]">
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
              )}
            </li>
          );
        })}
      </ul>

      {/* Register of Members' Financial Interests — registry edges only, no inferred. */}
      <section className="card card-pad mt-4">
        <h2 className="news-label text-[20px] text-[var(--ink)]">
          Register of Members&rsquo; Financial Interests
        </h2>
        <p className="mb-4 mt-1 text-[12px] text-[var(--ink-faint)]">
          Registry-based only &mdash; every row is a stated entry in the
          Parliament register &mdash; no inferred edges
        </p>

        {interestGroups.length === 0 ? (
          <p className="text-sm text-[var(--ink-light)]">
            No entries with stated counterparties in the Register of Members&rsquo; Financial Interests.
          </p>
        ) : (
          <div className="space-y-5">
            {interestGroups.map((group) => (
              <div key={group.category}>
                <h3 className="mb-1 text-[13px] font-semibold text-[var(--ink)]">
                  {group.category}
                </h3>
                <ul>
                  {group.edges.map((edge) => (
                    <li
                      key={edge.registryRef}
                      className="-mx-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-[var(--paper-tint)]"
                    >
                      <p className="text-sm text-[var(--ink)]">
                        {edge.description ?? edge.from.name}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                        <span className="text-[var(--ink-light)]">
                          {edge.from.name}
                          {edge.from.role && edge.from.role !== "(status not stated in register)"
                            ? ` · ${edge.from.role}`
                            : ""}
                        </span>
                        {edge.amountGbp !== undefined && (
                          <span className="font-mono text-[var(--ink-light)]">
                            £{edge.amountGbp.toLocaleString("en-GB")}
                          </span>
                        )}
                        {edge.date && (
                          <span className="text-[var(--ink-faint)]">{edge.date}</span>
                        )}
                        <a
                          href={edge.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[var(--ink-light)] underline decoration-1 underline-offset-2 hover:text-[var(--ink)]"
                        >
                          Source: Register
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      <footer className="mt-10 pb-8 text-center text-[12px] text-[var(--ink-faint)]">
        <p>
          {BRAND_NAME} &middot; the claim ledger &middot; every verdict links its
          records &middot; disputes: any quoted figure may attach a response
        </p>
      </footer>
    </section>
  );
}
