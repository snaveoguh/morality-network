import "server-only";

import Link from "next/link";
import seed from "@/data/ledger-corrections-seed.json";
import {
  computeCorrectionsStats,
  type CorrectionsStats,
  type MinisterialCorrection,
} from "@/lib/ledger/corrections";
import { getLedgerWeekSnapshot } from "@/lib/ledger/service";
import { loadPledges } from "@/lib/ledger/pledges";
import { BRAND_NAME } from "@/lib/brand";

// Front-page "Accountability record" band: the first thing on the home page.
// Live figures from the same sources as /ledger/corrections, /ledger and
// /ledger/pledges. Nothing is hard-coded: without DATABASE_URL the
// corrections come from the checked-in seed, the PMQs count from the cached
// week snapshot, the pledges from the pledges seed. Plain figures and plain
// links; no badges or seals (pooter-brand).

/** The one line that says what the site is. Also the home meta description. */
export const RECORD_LINE = `${BRAND_NAME} is an independent public record of what politicians say and promise, checked against the official record, so anyone can follow politics and take part.`;

const PMQS_TIMEOUT_MS = 4_000;

interface SeedFile {
  window: { from: string; to: string };
  corrections: MinisterialCorrection[];
}

interface RecordFigures {
  corrections: CorrectionsStats;
  window: { from: string; to: string } | null;
  pmqs: { checkable: number; date: string } | null;
  pledges: number;
}

// Light read of the register: the corrections page also runs claim
// matching (and writes proposals), which the front page does not need.
async function loadCorrections(): Promise<{
  rows: MinisterialCorrection[];
  window: { from: string; to: string } | null;
}> {
  const file = seed as unknown as SeedFile;
  if (process.env.DATABASE_URL) {
    try {
      const { listCorrections } = await import("@/lib/db/ledger-corrections");
      const rows = await listCorrections();
      if (rows.length > 0) {
        const dates = rows.map((c) => c.correctedOn).sort();
        return { rows, window: { from: dates[0], to: dates[dates.length - 1] } };
      }
    } catch (error) {
      console.warn("[record-band] corrections DB read failed, using seed:", error);
    }
  }
  return { rows: file.corrections, window: file.window };
}

async function loadPmqs(): Promise<RecordFigures["pmqs"]> {
  // The snapshot is cached for 6h; on a cold cache it fetches Hansard, so it
  // gets a short budget and the band renders without it rather than wait.
  const snapshot = await Promise.race([
    getLedgerWeekSnapshot().catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), PMQS_TIMEOUT_MS)),
  ]);
  // An empty snapshot means extraction has not run (no DB, no AI provider),
  // not that PMQs had no claims: show no figure rather than a zero.
  if (!snapshot || snapshot.claims.length === 0) return null;
  return {
    checkable: snapshot.claims.filter((c) => c.claimType !== "unfalsifiable").length,
    date: snapshot.debate.date,
  };
}

async function loadFigures(): Promise<RecordFigures> {
  const [{ rows, window }, pmqs] = await Promise.all([loadCorrections(), loadPmqs()]);
  let pledges = 0;
  try {
    pledges = loadPledges().length;
  } catch {
    // Invalid seed: show the link without a count.
  }
  return { corrections: computeCorrectionsStats(rows), window, pmqs, pledges };
}

function shortDate(iso: string, year = true): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

function days(n: number | null): string {
  if (n === null) return "—";
  return n === 1 ? "1 day" : `${Number.isInteger(n) ? n : n.toFixed(1)} days`;
}

// ── Layout ──────────────────────────────────────────────────────────────────

/** Small grey pill for the links at the band's foot. */
const PILL = "ctl inline-flex min-h-9 items-center px-3.5 text-[13px] font-medium";

/** Shared frame, so the Suspense skeleton has the same footprint. One white
 *  card; it lays itself out by its own width (container queries). */
function RecordFrame({ figures, foot }: { figures: React.ReactNode; foot: React.ReactNode }) {
  return (
    <section aria-labelledby="record-band-title" className="card card-pad mb-4 @3xl:grid @3xl:grid-cols-12 @3xl:gap-x-8">
      <div className="@3xl:col-span-4">
        <h2 id="record-band-title" className="news-label text-[22px] leading-tight text-[var(--ink)] @3xl:text-[28px]">
          <Link href="/ledger" className="hover:underline hover:decoration-1 hover:underline-offset-4">
            Accountability record
          </Link>
        </h2>
        <p className="mt-1.5 text-[14px] leading-snug text-[var(--ink-light)] @3xl:mt-2 @3xl:text-[15px] @3xl:leading-normal">
          {RECORD_LINE}
        </p>
      </div>
      <div className="mt-4 @3xl:col-span-8 @3xl:mt-0">
        <div className="grid grid-cols-2 gap-2 @sm:grid-cols-3 @3xl:gap-3">{figures}</div>
        <div className="mt-3 text-xs leading-relaxed text-[var(--ink-faint)] @3xl:mt-4 @3xl:text-[13px]">{foot}</div>
      </div>
    </section>
  );
}

/** One figure: a soft tinted tile inside the card (no rules). */
const TILE = "flex flex-col gap-1.5 rounded-xl bg-[var(--paper-tint)] px-3 py-3 @3xl:px-4 @3xl:py-3.5";

function Figure({ value, label, href }: { value: React.ReactNode; label: string; href: string }) {
  return (
    <Link href={href} className={`group ${TILE} transition-colors hover:bg-[var(--paper-dark)]`}>
      <span className="news-head text-[26px] leading-none text-[var(--ink)] @3xl:text-4xl">{value}</span>
      <span className="text-[12px] leading-snug text-[var(--ink-light)] group-hover:underline group-hover:decoration-1 group-hover:underline-offset-2 @3xl:text-[13px]">
        {label}
      </span>
    </Link>
  );
}

export function RecordBandSkeleton() {
  const bar = (w: string) => <span className={`skel inline-block h-3 ${w} rounded-md`} />;
  return (
    <RecordFrame
      figures={[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className={TILE}>
          <span className="skel h-[26px] w-14 rounded-md @3xl:h-9" />
          {bar("w-20")}
        </div>
      ))}
      foot={bar("w-56")}
    />
  );
}

export async function RecordBand() {
  const { corrections: stats, window, pmqs, pledges } = await loadFigures();

  return (
    <RecordFrame
      figures={
        <>
          <Figure href="/ledger/corrections" value={stats.total.toLocaleString("en-GB")} label="corrections on record" />
          <Figure
            href="/ledger/corrections"
            value={days(stats.medianDays)}
            label="median, statement to correction"
          />
          <Figure
            href="/ledger/corrections"
            value={`${Math.round(stats.over30Days * 100)}%`}
            label="took more than 30 days"
          />
          <Figure href="/ledger/corrections" value={stats.byDepartment.length} label="departments" />
          <Figure
            href="/ledger"
            value={pmqs ? pmqs.checkable : "—"}
            label={pmqs ? `checkable claims, PMQs ${shortDate(pmqs.date, false)}` : "checkable claims, this week’s PMQs"}
          />
          <Figure href="/ledger/pledges" value={pledges || "—"} label="pledges tracked" />
        </>
      }
      foot={
        <>
          <p>
            Ministerial corrections to the official record
            {window ? `, ${shortDate(window.from)} to ${shortDate(window.to)}` : ""}. Source: Parliament written
            questions, statements and Hansard.
          </p>
          <p className="mt-3 flex flex-wrap gap-2">
            <Link href="/ledger" className={PILL}>
              Claim Ledger
            </Link>
            <Link href="/ledger/corrections" className={PILL}>
              Corrections Register
            </Link>
            <Link href="/ledger/pledges" className={PILL}>
              Pledges
            </Link>
          </p>
        </>
      }
    />
  );
}
