import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CiteThis } from "@/components/mp/CiteThis";
import { LegalReviewBanner } from "@/components/mp/LegalReviewBanner";
import { BRAND_NAME, withBrand } from "@/lib/brand";
import { mpLaunchGate } from "@/lib/mp-record/launch-gate";
import { formatGbp } from "@/lib/mp-record/parse-utils";
import { loadMpStat, parseMemberId, todayIso } from "@/lib/mp-record/record";
import { formatLongDate, isStatId, STAT_DEFINITIONS } from "@/lib/mp-record/stats";

// Stat permalink (MP_RECORD_SPEC §7): the same URL returns the same figure
// forever, because it is recomputed from stored register versions as they
// stood at the end of the as-of day.

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ memberId: string; statId: string }>;
  searchParams: Promise<{ asOf?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { statId } = await params;
  const def = isStatId(statId) ? STAT_DEFINITIONS[statId] : null;
  return {
    title: withBrand(def ? def.label : "MP Record figure"),
    robots: mpLaunchGate().signedOff ? undefined : { index: false, follow: false },
  };
}

const linkClass = "text-[var(--ink-light)] underline decoration-1 underline-offset-2 hover:text-[var(--ink)]";
const labelClass = "text-[13px] text-[var(--ink-faint)]";
const headClass = "news-label text-[19px] text-[var(--ink)]";

export default async function StatPage({ params, searchParams }: Props) {
  if (!mpLaunchGate().visible) notFound();
  const { memberId: rawId, statId } = await params;
  const memberId = parseMemberId(rawId);
  if (memberId === null || !isStatId(statId)) notFound();
  const asOf = (await searchParams).asOf ?? todayIso();
  const result = await loadMpStat(memberId, statId, asOf);
  if (!result.ok) {
    if (result.status === 404) notFound();
    return (
      <article className="mx-auto max-w-3xl py-6">
        <p className="card card-pad text-base text-[var(--ink)]">{result.error}</p>
      </article>
    );
  }
  const s = result.stat;

  return (
    <article className="mx-auto max-w-3xl py-6">
      <LegalReviewBanner />
      <p className={labelClass}>
        <Link href={`/mp/${memberId}`} className={linkClass}>{s.memberName}</Link> · {BRAND_NAME} MP Record
      </p>
      <h1 className="news-label mt-1 mb-4 text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">{s.label}</h1>
      <div className="card card-pad mb-4">
      <p className="font-mono text-[36px] leading-tight text-[var(--ink)] @lg:text-[48px]">{s.available ? s.headline : "—"}</p>
      <p className="mt-2 text-sm leading-relaxed text-[var(--ink-light)]">
        As of {formatLongDate(s.asOf)}
        {s.available ? <> · register data as of {formatLongDate(s.dataAsOf!)}</> : <> · not available: {s.unavailableReason}</>}
        {s.window.from ? (
          <> · covers {s.window.fromInclusive ? "from" : "after"} {formatLongDate(s.window.from)} up to and including {formatLongDate(s.window.to)}</>
        ) : null}
        {" · "}date basis: {s.window.basis}
      </p>
      <CiteThis citation={s.citation} permalink={s.permalink} />
      </div>

      {s.breakdown.length > 0 && (
        <section className="card mb-4 overflow-x-auto">
          <h2 className={`${headClass} px-4 pt-4 @lg:px-5`}>Breakdown</h2>
          <table className="mt-2 mb-3 w-full border-collapse text-sm">
            <tbody>
              {s.breakdown.map((b) => (
                <tr key={b.key} className="transition-colors hover:bg-[var(--paper-tint)]">
                  <td className="py-2 pl-4 pr-4 text-[var(--ink)] @lg:pl-5">{b.label}</td>
                  <td className="py-2 pr-4 text-right font-mono text-[var(--ink-light)]">{b.count}</td>
                  <td className="py-2 pr-4 text-right font-mono text-[var(--ink)] @lg:pr-5">{b.display}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {s.notes.length > 0 && (
        <section className="card card-pad mb-4">
          <h2 className={headClass}>Not included</h2>
          <ul className="mt-2 list-disc pl-5 text-sm leading-relaxed text-[var(--ink)]">
            {s.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        </section>
      )}

      <section className="card card-pad mb-4">
        <h2 className={headClass}>Methodology</h2>
        <ol className="mt-2 list-decimal pl-5 text-sm leading-relaxed text-[var(--ink)]">
          {s.methodology.map((m) => <li key={m}>{m}</li>)}
        </ol>
        <p className="mt-3 text-[12px] text-[var(--ink-light)]">
          Source: <a href={s.sourceUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>{s.source}</a>. Computation version {s.version}.
        </p>
      </section>

      {s.rowsUsed.length > 0 && (
        <section className="card card-pad mb-4">
          <h2 className={headClass}>Entries used ({s.rowsUsed.length})</h2>
          <ul className="mt-2 font-mono text-[12px]">
            {s.rowsUsed.map((r) => (
              <li key={r.sourceRecordId} className="-mx-3 flex justify-between gap-4 rounded-lg px-3 py-1.5 transition-colors hover:bg-[var(--paper-tint)]">
                <a href={r.sourceUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>{r.sourceRecordId}</a>
                <span className="text-[var(--ink-light)]">{r.valuePence === null ? "" : formatGbp(r.valuePence)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-6 text-[12px] text-[var(--ink-light)]">
        JSON: <a href={s.apiUrl} className={linkClass}>{s.apiUrl}</a>
      </p>
    </article>
  );
}
