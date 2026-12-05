import Link from "next/link";
import { notFound } from "next/navigation";
import {
  PLEDGE_STATUSES,
  formatGbp,
  getPledge,
  loadPledges,
  pledgeLeafHash,
  pledgeLines,
} from "@/lib/ledger/pledges";
import { BRAND_NAME, withBrand } from "@/lib/brand";
import { DeclaredInterest } from "../declared-interest";
import { STATUS_LABEL, StatusBadge } from "../status-badge";

export const revalidate = 3600;

export function generateStaticParams() {
  return loadPledges().map((p) => ({ id: p.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const pledge = getPledge(id);
  return {
    title: withBrand(
      pledge ? `${pledge.title} — The Pledge Ledger` : "The Pledge Ledger",
    ),
    description: pledge?.verbatimQuote,
  };
}

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

// The delivery track, left to right. "unknown" sits off the track.
const TRACK = PLEDGE_STATUSES.filter((s) => s !== "unknown");

export default async function PledgePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const pledge = getPledge(id);
  if (!pledge) notFound();

  const parent = pledge.parentId ? getPledge(pledge.parentId) : null;
  const lines = pledgeLines(pledge.id);
  const reached = TRACK.indexOf(pledge.status as (typeof TRACK)[number]);

  return (
    <section className="mx-auto max-w-4xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link href="/ledger/pledges" className="transition-colors hover:text-[var(--ink)]">
            &larr; Pledges
          </Link>
          {parent && (
            <>
              <span aria-hidden>&middot;</span>
              <Link
                href={`/ledger/pledges/${parent.id}`}
                className="transition-colors hover:text-[var(--ink)]"
              >
                Part of {parent.title}
              </Link>
            </>
          )}
        </div>
        <p className="font-mono text-[34px] leading-tight text-[var(--ink)] sm:text-[48px]">
          {formatGbp(pledge.amountGbp, pledge.approx)}
        </p>
        <h1 className="news-label mt-1 text-[24px] leading-snug text-[var(--ink)] sm:text-[30px]">
          {pledge.title}
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[var(--ink-faint)]">
          <StatusBadge status={pledge.status} />
          <span>{pledge.owner}</span>
          <span>{pledge.jurisdiction}</span>
        </div>
      </header>

      <div className="card card-pad mb-4">
        <blockquote className="font-news text-[20px] leading-relaxed text-[var(--ink)] @lg:text-[23px]">
          &ldquo;{pledge.verbatimQuote}&rdquo;
        </blockquote>
        <p className="mt-3 text-[13px] text-[var(--ink-faint)]">
          Source:{" "}
          <a
            href={pledge.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--ink-light)] underline decoration-1 underline-offset-2 hover:text-[var(--ink)]"
          >
            {pledge.sourceTitle}
          </a>
        </p>
      </div>

      <section className="card card-pad mb-4">
        <h2 className="news-label text-[19px] text-[var(--ink)]">Delivery</h2>
        <ol className="mt-3 grid grid-cols-2 gap-2 @md:grid-cols-4">
          {TRACK.map((s, i) => {
            const done = reached >= 0 && i <= reached;
            return (
              <li
                key={s}
                className={`rounded-full px-3 py-2 text-center text-[13px] ${
                  done
                    ? "bg-[var(--ink)] font-medium text-[var(--paper)]"
                    : "bg-[var(--paper-tint)] text-[var(--ink-faint)]"
                }`}
              >
                {STATUS_LABEL[s]}
              </li>
            );
          })}
        </ol>
        {pledge.status === "unknown" && (
          <p className="mt-2 text-[13px] italic text-[var(--ink-light)]">
            Status unknown — the record does not yet settle this pledge.
          </p>
        )}

        <dl className="mt-5 grid grid-cols-1 gap-x-8 gap-y-3 @md:grid-cols-3">
          <div>
            <dt className="text-[12px] text-[var(--ink-faint)]">Announced</dt>
            <dd className="mt-0.5 text-[15px] text-[var(--ink)]">{formatDate(pledge.announcedOn)}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-[var(--ink-faint)]">Last checked</dt>
            <dd className="mt-0.5 text-[15px] text-[var(--ink)]">{formatDate(pledge.lastCheckedOn)}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-[var(--ink-faint)]">Owner</dt>
            <dd className="mt-0.5 text-[15px] text-[var(--ink)]">{pledge.owner}</dd>
          </div>
        </dl>

        {pledge.notes && (
          <p className="mt-5 text-[15px] leading-relaxed text-[var(--ink-light)]">
            {pledge.notes}
          </p>
        )}
      </section>

      <section className="card card-pad mb-4">
        <h2 className="news-label text-[19px] text-[var(--ink)]">Evidence</h2>
        {pledge.evidence.length === 0 ? (
          <p className="mt-2 text-sm italic text-[var(--ink-faint)]">
            No delivery evidence on the record yet beyond the announcement.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {pledge.evidence.map((e) => (
              <li key={e.url} className="text-sm text-[var(--ink)]">
                <a
                  href={e.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-1 underline-offset-2 hover:text-[var(--ink-light)]"
                >
                  {e.label}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      {lines.length > 0 && (
        <section className="card px-1 py-4 mb-4 @lg:px-2">
          <h2 className="news-label px-3 text-[19px] text-[var(--ink)] @lg:px-4">
            Lines in this package
          </h2>
          <ul className="mt-1">
            {lines.map((line) => (
              <li key={line.id}>
                <Link
                  href={`/ledger/pledges/${line.id}`}
                  className="group flex flex-wrap items-baseline justify-between gap-4 rounded-xl px-3 py-2.5 transition-colors hover:bg-[var(--paper-tint)] @lg:px-4"
                >
                  <span className="flex items-center gap-3">
                    <StatusBadge status={line.status} />
                    <span className="text-[15px] font-medium text-[var(--ink)] group-hover:underline">
                      {line.title}
                    </span>
                  </span>
                  <span className="font-mono text-[15px] text-[var(--ink)]">
                    {formatGbp(line.amountGbp, line.approx)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mb-4">
        <DeclaredInterest />
        {pledge.declaredInterest && (
          <p className="mt-2 px-1 text-[13px] font-medium text-[var(--ink)]">
            This programme is one Morality Co-operative may apply to.
          </p>
        )}
      </div>

      <footer className="mt-8 pb-8">
        <p className="text-[12px] text-[var(--ink-faint)]">
          Leaf hash{" "}
          <code className="break-all font-mono text-[var(--ink-light)]">
            {pledgeLeafHash(pledge)}
          </code>
        </p>
        <p className="mt-6 text-center text-[12px] text-[var(--ink-faint)]">
          {BRAND_NAME} &middot; the pledge ledger
        </p>
      </footer>
    </section>
  );
}
