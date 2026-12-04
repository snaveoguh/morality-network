import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { LegalReviewBanner } from "@/components/mp/LegalReviewBanner";
import { withBrand } from "@/lib/brand";
import { mpLaunchGate } from "@/lib/mp-record/launch-gate";
import { formatLongDate } from "@/lib/mp-record/stats";

// Site-wide MP Record corrections log (MP_RECORD_SPEC §9). Our errors, what
// changed and when. Register-side changes are not listed here: they show as
// new versions of the entry.

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: withBrand("MP Record corrections"),
  robots: mpLaunchGate().signedOff ? undefined : { index: false, follow: false },
};

export default async function MpCorrectionsPage() {
  if (!mpLaunchGate().visible) notFound();
  const corrections = process.env.DATABASE_URL
    ? await (await import("@/lib/db/mp-record")).listAllCorrections()
    : [];
  return (
    <article className="mx-auto max-w-3xl py-6">
      <LegalReviewBanner />
      <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[36px]">MP Record corrections</h1>
      <p className="mb-5 mt-2 text-[15px] leading-relaxed text-[var(--ink-light)]">
        Every error we make on the MP Record is logged here: what was wrong, what changed and when. Nothing is changed
        silently. Changes made by a Member to their own register entries are not corrections; they appear in the
        entry&rsquo;s history.
      </p>
      {corrections.length === 0 ? (
        <p className="card card-pad text-sm text-[var(--ink-light)]">No corrections have been made.</p>
      ) : (
        <ul className="card card-pad">
          {corrections.map((c) => (
            <li key={c.id} className="-mx-3 rounded-xl px-3 py-3 text-sm text-[var(--ink)] transition-colors hover:bg-[var(--paper-tint)]">
              <p className="text-[12px] text-[var(--ink-faint)]">
                {formatLongDate(c.correctedAt)}
                {c.memberId !== null ? (
                  <> · <Link href={`/mp/${c.memberId}`} className="text-[var(--ink-light)] underline underline-offset-2 hover:text-[var(--ink)]">Member {c.memberId}</Link></>
                ) : " · site-wide"}
                {c.subjectRecord ? ` · ${c.subjectRecord}` : ""}
              </p>
              <p className="mt-1">Was wrong: {c.whatWasWrong}</p>
              <p>Changed: {c.whatChanged}</p>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
