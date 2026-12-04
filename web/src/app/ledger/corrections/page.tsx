import Link from "next/link";
import { getCorrectionsRegister } from "@/lib/ledger/corrections-service";
import type { CorrectionKind, MinisterialCorrection } from "@/lib/ledger/corrections";
import { BRAND_NAME, withBrand } from "@/lib/brand";

export const revalidate = 3600;

export const metadata = {
  title: withBrand("The Corrections Register"),
  description:
    "Prototype: every time a minister corrected the official record in the last twelve months, dated and linked — and how long it took.",
};

// Same sworn style as /ledger: dates, sources, counts. A correction is a fact
// on the record; this page never characterises the original error or infers
// motive. Match proposals are labelled as proposals.

const KIND_LABEL: Record<CorrectionKind, string> = {
  "written-answer": "Written answer",
  "written-statement": "Correction statement",
  "oral-point-of-order": "Oral (point of order)",
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function days(n: number | null): string {
  if (n === null) return "—";
  return n === 1 ? "1 day" : `${Number.isInteger(n) ? n : n.toFixed(1)} days`;
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="card card-pad">
      <p className="font-mono text-[22px] text-[var(--ink)] @[12rem]:text-[26px]">{value}</p>
      <p className="mt-1 text-[12px] text-[var(--ink-faint)]">{label}</p>
    </div>
  );
}

function SectionHead({ title, note }: { title: string; note?: string }) {
  return (
    <div className="mb-3">
      <h2 className="news-label text-[21px] text-[var(--ink)]">{title}</h2>
      {note && (
        <p className="mt-1 text-sm leading-relaxed text-[var(--ink-light)]">{note}</p>
      )}
    </div>
  );
}

const ROW = "-mx-3 rounded-xl px-3 py-3.5 transition-colors hover:bg-[var(--paper-tint)]";
const META = "flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--ink-faint)]";
const LINK = "text-[var(--ink-light)] underline decoration-1 underline-offset-2 hover:text-[var(--ink)]";

function CorrectionRow({ c }: { c: MinisterialCorrection }) {
  return (
    <li className={ROW}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="news-label text-[18px] text-[var(--ink)]">
          {c.member.memberId ? (
            <Link
              href={`/ledger/member/${c.member.memberId}`}
              className="transition-colors hover:underline"
            >
              {c.member.name}
            </Link>
          ) : (
            c.member.name
          )}
          <span className="ml-2 font-sans text-sm font-normal text-[var(--ink-light)]">
            {c.heading}
          </span>
        </p>
        <span
          className={`text-[12px] ${
            c.daysToCorrect !== null && c.daysToCorrect > 30
              ? "font-semibold text-[var(--ink)]"
              : "text-[var(--ink-light)]"
          }`}
        >
          {c.daysToCorrect === null ? "date unknown" : `${days(c.daysToCorrect)} to correct`}
        </span>
      </div>

      <div className={`mt-1 ${META}`}>
        <span>{KIND_LABEL[c.kind]}</span>
        <span>{c.house}{c.alsoLaidIn ? ` + ${c.alsoLaidIn}` : ""}</span>
        {c.department && <span>{c.department}</span>}
        <span>
          said {formatDate(c.originalDate)} &rarr; corrected {formatDate(c.correctedOn)}
        </span>
      </div>

      <details className="mt-2">
        <summary className="cursor-pointer text-[12px] text-[var(--ink-light)] hover:text-[var(--ink)]">
          Show the record
        </summary>
        <div className="mt-2 space-y-2 rounded-xl bg-[var(--paper-tint)] p-3">
          {c.originalText && (
            <blockquote className="font-news text-[15px] leading-relaxed text-[var(--ink-faint)] line-through decoration-[var(--ink-faint)]/60">
              {c.originalText}
            </blockquote>
          )}
          <blockquote className="font-news text-[15px] leading-relaxed text-[var(--ink)]">
            {c.correctedText}
          </blockquote>
        </div>
      </details>

      <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
        <a
          href={c.correctionUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={LINK}
        >
          Correction
        </a>
        {c.originalUrl && c.originalUrl !== c.correctionUrl && (
          <a
            href={c.originalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
          >
            Original statement{c.originalRef ? ` (${c.originalRef})` : ""}
          </a>
        )}
      </div>
    </li>
  );
}

export default async function CorrectionsPage() {
  const register = await getCorrectionsRegister();
  const { stats } = register;
  const confirmed = register.corrections.filter((c) => !c.needsReview);
  const candidates = register.corrections.filter((c) => c.needsReview);
  const slowest = [...confirmed]
    .filter((c) => c.daysToCorrect !== null)
    .sort((a, b) => (b.daysToCorrect ?? 0) - (a.daysToCorrect ?? 0))
    .slice(0, 5);

  return (
    <section className="mx-auto max-w-4xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link href="/ledger" className="transition-colors hover:text-[var(--ink)]">
            &larr; The Claim Ledger
          </Link>
          <span aria-hidden>&middot;</span>
          <span>Corrections Register</span>
          <span aria-hidden>&middot;</span>
          <span className="font-medium text-[var(--ink-light)]">Prototype</span>
        </div>
        <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[40px]">
          The Corrections Register
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-light)]">
          The Ministerial Code says ministers should correct any inadvertent
          error to Parliament &ldquo;at the earliest opportunity&rdquo;. Nobody
          measures what that means in practice. This register lists every
          correction ministers placed on the official record in the last twelve
          months, the date of the statement it corrects, and the time between
          the two.
        </p>
        <p className="mt-2 max-w-2xl text-sm italic text-[var(--ink-faint)]">
          Prototype. Built from the public written questions and statements
          record and Hansard. Figures are machine-collected and may contain
          parsing errors; every entry links its source.
        </p>
        {register.window && (
          <p className="mt-2 text-[12px] text-[var(--ink-faint)]">
            Window {formatDate(register.window.from)} &ndash; {formatDate(register.window.to)}
            {" · "}source: {register.source === "seed" ? "checked-in backfill" : "database"}
          </p>
        )}
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat value={String(stats.total)} label="Corrections on record" />
        <Stat value={days(stats.medianDays)} label="Median: statement → correction" />
        <Stat value={`${Math.round(stats.over30Days * 100)}%`} label="Took more than 30 days" />
        <Stat value={String(stats.byDepartment.length)} label="Departments" />
      </div>
      <p className="mt-2 text-[12px] text-[var(--ink-faint)]">
        Median by route:{" "}
        {(Object.entries(stats.medianDaysByKind) as Array<[CorrectionKind, number | null]>)
          .map(([kind, d]) => `${KIND_LABEL[kind]} ${days(d)}`)
          .join(" · ")}
        {" · "}
        {stats.dated} of {stats.total} dated
      </p>

      <section className="card card-pad mt-4">
        <SectionHead
          title="Corrections owed"
          note="Claims from the ledger that a human reviewer has marked inaccurate, with the days elapsed since they were made. Nothing appears here on a machine's say-so."
        />
        {register.owed.length === 0 ? (
          <div className="rounded-xl bg-[var(--paper-tint)] p-6 text-center">
            <p className="news-label text-lg text-[var(--ink)]">
              No claims are currently marked inaccurate by a reviewer.
            </p>
            <p className="mt-1 text-sm text-[var(--ink-light)]">
              {register.claimsAvailable
                ? "When a reviewer publishes a false or partially-true verdict on a ledger claim, it is listed here until a matching correction appears."
                : "The ledger database is not connected in this environment, so reviewed claims cannot be listed."}
            </p>
          </div>
        ) : (
          <ul>
            {register.owed.map((o) => (
              <li key={o.claim.id} className={ROW}>
                <blockquote className="font-news text-[17px] leading-relaxed text-[var(--ink)]">
                  &ldquo;{o.claim.verbatimQuote}&rdquo;
                </blockquote>
                <div className={`mt-2 ${META}`}>
                  <span className="font-medium text-[var(--ink)]">{o.claim.speaker.name}</span>
                  <span>{formatDate(o.claim.utteredAt)}</span>
                  <span className="font-medium text-[var(--ink)]">
                    {o.verdict === "false" ? "Resolved false" : "Partially true"}
                  </span>
                  <span>{days(o.daysOutstanding)} since statement</span>
                  <span>
                    {o.possibleCorrection
                      ? `possible correction ${formatDate(o.possibleCorrection.correctedOn)} — needs review`
                      : "no correction found"}
                  </span>
                  <a
                    href={o.claim.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={LINK}
                  >
                    Source: Hansard
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {register.matches.length > 0 && (
        <section className="card card-pad mt-4">
          <SectionHead
            title="Proposed claim matches"
            note="Corrections that may relate to a claim in the ledger. Same speaker, then date and wording. Proposals for human review only — a match never sets a verdict."
          />
          <ul>
            {register.matches.slice(0, 20).map((m) => (
              <li
                key={`${m.correctionId}:${m.claimId}`}
                className="-mx-3 rounded-xl px-3 py-2.5 text-sm text-[var(--ink-light)] transition-colors hover:bg-[var(--paper-tint)]"
              >
                <span className="font-mono text-[12px] text-[var(--ink)]">
                  {m.confidence} · {m.score.toFixed(2)}
                </span>{" "}
                &ldquo;{m.claim.verbatimQuote.slice(0, 160)}&rdquo; — {m.reasons.join("; ")}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="card overflow-x-auto">
          <div className="px-4 pt-4 @lg:px-5">
            <SectionHead title="By department" />
          </div>
          <table className="w-full border-collapse text-sm">
            <thead className="text-left text-[12px] text-[var(--ink-faint)]">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium @lg:pl-5">Department</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">Count</th>
                <th scope="col" className="px-4 py-2 text-right font-medium @lg:pr-5">Median</th>
              </tr>
            </thead>
            <tbody>
              {stats.byDepartment.map((d) => (
                <tr key={d.department} className="text-[var(--ink)] transition-colors hover:bg-[var(--paper-tint)]">
                  <td className="px-4 py-2 @lg:pl-5">{d.department}</td>
                  <td className="px-2 py-2 text-right font-mono font-semibold">{d.count}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-[var(--ink-light)] @lg:pr-5">{days(d.medianDays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="h-3" />
        </section>
        <section className="card overflow-x-auto">
          <div className="px-4 pt-4 @lg:px-5">
            <SectionHead title="By minister" />
          </div>
          <table className="w-full border-collapse text-sm">
            <thead className="text-left text-[12px] text-[var(--ink-faint)]">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium @lg:pl-5">Minister</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">Count</th>
                <th scope="col" className="px-4 py-2 text-right font-medium @lg:pr-5">Median</th>
              </tr>
            </thead>
            <tbody>
              {stats.byMinister.slice(0, 25).map((m) => (
                <tr key={`${m.memberId ?? m.name}`} className="text-[var(--ink)] transition-colors hover:bg-[var(--paper-tint)]">
                  <td className="px-4 py-2 @lg:pl-5">{m.name}</td>
                  <td className="px-2 py-2 text-right font-mono font-semibold">{m.count}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-[var(--ink-light)] @lg:pr-5">{days(m.medianDays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {stats.byMinister.length > 25 ? (
            <p className="px-4 pb-4 pt-2 text-[12px] text-[var(--ink-faint)] @lg:px-5">
              + {stats.byMinister.length - 25} more ministers
            </p>
          ) : (
            <div className="h-3" />
          )}
        </section>
      </div>

      {slowest.length > 0 && (
        <section className="card card-pad mt-4">
          <SectionHead title="Longest gaps" note="Corrections made furthest from the statement they correct." />
          <ul>
            {slowest.map((c) => (
              <CorrectionRow key={c.id} c={c} />
            ))}
          </ul>
        </section>
      )}

      <section className="card card-pad mt-4">
        <SectionHead
          title="The running register"
          note={`${confirmed.length} corrections, newest first.`}
        />
        <ul>
          {confirmed.map((c) => (
            <CorrectionRow key={c.id} c={c} />
          ))}
        </ul>
      </section>

      {candidates.length > 0 && (
        <section className="card card-pad mt-4">
          <SectionHead
            title="Awaiting review"
            note="Possible oral self-corrections found in points of order, and entries with no recoverable original date. Not counted in any figure above until a human confirms them."
          />
          <ul className="opacity-80">
            {candidates.map((c) => (
              <CorrectionRow key={c.id} c={c} />
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-10 pb-8">
        <p className="text-center text-[12px] leading-relaxed text-[var(--ink-faint)]">
          {BRAND_NAME} &middot; corrections register (prototype) &middot; sources:
          questions-statements.parliament.uk &amp; hansard.parliament.uk &middot;
          no AI is used to collect or match corrections
        </p>
      </footer>
    </section>
  );
}
