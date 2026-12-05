import Link from "next/link";
import {
  PLEDGE_STATUSES,
  countByStatus,
  formatGbp,
  loadPledges,
  pledgeLeafHash,
  type Pledge,
} from "@/lib/ledger/pledges";
import { merkleRoot } from "@/lib/ledger/merkle";
import { BRAND_NAME, withBrand } from "@/lib/brand";
import { DeclaredInterest } from "./declared-interest";
import { STATUS_LABEL, StatusBadge } from "./status-badge";

export const revalidate = 3600;

export const metadata = {
  title: withBrand("Pledges — The Ledger"),
  description:
    "What governments and strategic authorities promise with public money, quoted verbatim, and whether it is delivered.",
};

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function PledgeRow({ pledge, lines }: { pledge: Pledge; lines: Pledge[] }) {
  return (
    <li className="card lift">
      <Link href={`/ledger/pledges/${pledge.id}`} className="group block card-pad">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h3 className="news-label text-[19px] leading-snug text-[var(--ink)] group-hover:underline @lg:text-[21px]">
            {pledge.title}
          </h3>
          <span className="font-mono text-[20px] text-[var(--ink)] @lg:text-[24px]">
            {formatGbp(pledge.amountGbp, pledge.approx)}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ink-faint)]">
          <StatusBadge status={pledge.status} />
          <span>{pledge.owner}</span>
          <span>announced {formatDate(pledge.announcedOn)}</span>
          {pledge.declaredInterest && (
            <span className="font-medium text-[var(--ink)]">declared interest</span>
          )}
        </div>
        <blockquote className="mt-3 font-news text-[16px] italic leading-relaxed text-[var(--ink-light)]">
          &ldquo;{pledge.verbatimQuote}&rdquo;
        </blockquote>
      </Link>

      {lines.length > 0 && (
        <ul className="mx-3 mb-3 rounded-xl bg-[var(--paper-tint)] p-1 @lg:mx-4 @lg:mb-4">
          {lines.map((line) => (
            <li key={line.id}>
              <Link
                href={`/ledger/pledges/${line.id}`}
                className="group flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-lg px-3 py-2.5 transition-colors hover:bg-[var(--surface)]"
              >
                <span className="flex flex-wrap items-center gap-3">
                  <StatusBadge status={line.status} />
                  <span className="text-[15px] font-medium text-[var(--ink)] group-hover:underline">
                    {line.title}
                  </span>
                  {line.declaredInterest && (
                    <span className="text-[12px] font-medium text-[var(--ink)]">
                      declared interest
                    </span>
                  )}
                </span>
                <span className="font-mono text-[15px] text-[var(--ink)]">
                  {formatGbp(line.amountGbp, line.approx)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function PledgesPage() {
  const pledges = loadPledges();
  const counts = countByStatus(pledges);
  const registerRoot = merkleRoot(pledges.map(pledgeLeafHash));
  const lastChecked = pledges.map((p) => p.lastCheckedOn).sort().at(-1);

  const topLevel = pledges.filter((p) => p.parentId === null);
  const groups = new Map<string, Pledge[]>();
  for (const p of topLevel) {
    const list = groups.get(p.jurisdiction) ?? [];
    list.push(p);
    groups.set(p.jurisdiction, list);
  }

  return (
    <section className="mx-auto max-w-4xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link href="/ledger" className="transition-colors hover:text-[var(--ink)]">
            &larr; The Ledger
          </Link>
          <span aria-hidden>&middot;</span>
          <span>Pledges</span>
        </div>
        <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[40px]">
          The Pledge Ledger
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-light)]">
          What government and strategic authorities say they will spend, quoted
          verbatim from their own announcements, and whether the money is
          allocated, spent and delivered. A pledge moves along the track only
          when the public record shows it. Where the record can&rsquo;t settle
          it, the status is unknown.
        </p>
      </header>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-6">
        <div className="card card-pad col-span-2">
          <span className="font-mono text-[22px] text-[var(--ink)]">{pledges.length}</span>
          <p className="mt-1 text-[12px] text-[var(--ink-faint)]">
            pledges tracked &middot; figures overlap, so no grand total
          </p>
        </div>
        {PLEDGE_STATUSES.filter((s) => s !== "spent").map((s) => (
          <div key={s} className="card card-pad">
            <span className="font-mono text-[22px] text-[var(--ink)]">{counts[s]}</span>
            <p className="mt-1 text-[12px] text-[var(--ink-faint)]">
              {STATUS_LABEL[s]}
              {s === "delivered" && counts.spent > 0 ? ` · ${counts.spent} spent` : ""}
            </p>
          </div>
        ))}
      </div>

      <div className="mb-6">
        <DeclaredInterest />
      </div>

      {[...groups.entries()].map(([jurisdiction, list]) => (
        <section key={jurisdiction} className="mb-8">
          <h2 className="news-label mb-3 text-[20px] text-[var(--ink)]">
            {jurisdiction}
          </h2>
          <ul className="space-y-3">
            {list.map((p) => (
              <PledgeRow
                key={p.id}
                pledge={p}
                lines={pledges.filter((l) => l.parentId === p.id)}
              />
            ))}
          </ul>
        </section>
      ))}

      <footer className="card card-pad mt-8">
        <p className="text-[12px] text-[var(--ink-faint)]">
          Register fingerprint{" "}
          <code className="break-all font-mono text-[var(--ink-light)]">
            {registerRoot}
          </code>
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-[var(--ink-light)]">
          Every pledge state is hashed into the same daily Merkle root as the
          Claim Ledger on the day it is checked, so a status can&rsquo;t be
          quietly rewritten later. Last checked {lastChecked ? formatDate(lastChecked) : "—"}.
        </p>
      </footer>
      <p className="mt-6 pb-8 text-center text-[12px] text-[var(--ink-faint)]">
        {BRAND_NAME} &middot; the pledge ledger &middot; quotes are verbatim from
        the published announcements
      </p>
    </section>
  );
}
