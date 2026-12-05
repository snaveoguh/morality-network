import Link from "next/link";
import { notFound } from "next/navigation";
import {
  MANIFESTOS,
  manifestoDebateExtId,
} from "@/lib/ledger/sources/manifestos";
import { getPublishedVerdicts } from "@/lib/ledger/service";
import type { LedgerClaim, LedgerResolution } from "@/lib/ledger/types";
import { BRAND_NAME, withBrand } from "@/lib/brand";

export const revalidate = 3600;

export const metadata = {
  title: withBrand("Manifesto Record — The Claim Ledger"),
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

async function loadClaims(extId: string): Promise<LedgerClaim[]> {
  if (!process.env.DATABASE_URL) return [];
  try {
    const { listLedgerClaimsForDebate } = await import("@/lib/db/ledger-claims");
    return await listLedgerClaimsForDebate(extId);
  } catch {
    return [];
  }
}

export default async function ManifestoRecordPage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params;
  const manifesto = MANIFESTOS.find((m) => m.key === key);
  if (!manifesto) notFound();

  const claims = await loadClaims(manifestoDebateExtId(manifesto.key));
  const verdicts = await getPublishedVerdicts(claims.map((c) => c.id));
  const checkable = claims.filter((c) => c.claimType !== "unfalsifiable");

  return (
    <section className="mx-auto max-w-4xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link
            href="/ledger/manifestos"
            className="transition-colors hover:text-[var(--ink)]"
          >
            &larr; Manifestos
          </Link>
        </div>
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[38px]">
          {manifesto.title}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--ink-faint)]">
          <span>
            <strong className="font-mono font-medium text-[var(--ink)]">{claims.length}</strong> claims
          </span>
          <span>
            <strong className="font-mono font-medium text-[var(--ink)]">{checkable.length}</strong>{" "}
            checkable
          </span>
          <span>
            <strong className="font-mono font-medium text-[var(--ink)]">{verdicts.size}</strong>{" "}
            resolved
          </span>
          <a
            href={manifesto.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--ink-light)] underline decoration-1 underline-offset-2 hover:text-[var(--ink)]"
          >
            Source document
          </a>
        </div>
      </header>

      {claims.length === 0 && (
        <div className="card card-pad py-10 text-center">
          <p className="news-label text-xl text-[var(--ink)]">
            Ingest pending.
          </p>
          <p className="mt-2 text-sm text-[var(--ink-light)]">
            The backfill runs daily; this manifesto&rsquo;s claims will appear
            once extraction completes.
          </p>
        </div>
      )}

      {claims.length > 0 && (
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
                  {claim.resolutionDue && <span>due {claim.resolutionDue}</span>}
                  <a
                    href={claim.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--ink-light)] underline decoration-1 underline-offset-2 hover:text-[var(--ink)]"
                  >
                    Source: manifesto
                  </a>
                  <Link
                    href={`/ledger/dispute?claim=${claim.id}`}
                    className="underline decoration-1 underline-offset-2 transition-colors hover:text-[var(--ink)]"
                  >
                    Dispute
                  </Link>
                </div>
                {resolution && resolution.evidence.length > 0 && (
                  <ul className="mt-2 space-y-1">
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
                )}
              </li>
            );
          })}
        </ul>
      )}

      <footer className="mt-10 pb-8 text-center">
        <p className="text-[12px] text-[var(--ink-faint)]">
          {BRAND_NAME} &middot; the claim ledger &middot; commitments resolve
          against the enacted record
        </p>
      </footer>
    </section>
  );
}
