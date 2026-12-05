import "server-only";

import seed from "@/data/ledger-corrections-seed.json";
import { SITE_URL } from "@/lib/brand";
import {
  computeCorrectionsStats,
  type MinisterialCorrection,
} from "@/lib/ledger/corrections";
import { getLedgerWeekSnapshot } from "@/lib/ledger/service";
import { loadPledges } from "@/lib/ledger/pledges";
import type { BriefSource } from "@/lib/day-brief-types";

// ============================================================================
// ASK — the site's own record as context.
//
// The Ask box on the home page answered only from 24 hours of headlines, so
// "when was the last PMQs?" got "the headlines don't say", even though the
// Claim Ledger holds that very session. This gathers the record (latest PMQs
// and its claims, the Corrections Register, pledges) as short numbered facts
// the model can cite like headlines. Every fact links to its page on the site.
// Each source has a short budget: the answer never waits on a cold cache.
// ============================================================================

export interface RecordFact {
  text: string;
  source: BriefSource;
}

const BUDGET_MS = 3_500;
const MAX_CLAIMS = 8;

function withinBudget<T>(p: Promise<T>): Promise<T | null> {
  return Promise.race([
    p.catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), BUDGET_MS)),
  ]);
}

function day(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function site(path: string, title: string, date: string): BriefSource {
  return { title, source: "pooter world", link: `${SITE_URL}${path}`, pubDate: date };
}

async function pmqsFacts(): Promise<RecordFact[]> {
  const snap = await withinBudget(getLedgerWeekSnapshot());
  if (!snap) return [];
  const when = day(snap.debate.date);
  const src = site("/ledger", `Claim Ledger: ${snap.debate.title}, ${when}`, snap.debate.date);
  const checkable = snap.claims.filter((c) => c.claimType !== "unfalsifiable");
  const facts: RecordFact[] = [
    {
      text:
        `Latest Prime Minister's Questions in the Claim Ledger: "${snap.debate.title}", ${snap.debate.house}, ${when}. ` +
        `${checkable.length} checkable claims recorded from it (Hansard: ${snap.debate.sourceUrl}).`,
      source: src,
    },
  ];
  for (const c of checkable.slice(0, MAX_CLAIMS)) {
    const who = c.speaker.party ? `${c.speaker.name} (${c.speaker.party})` : c.speaker.name;
    facts.push({ text: `At that PMQs ${who} said: "${c.normalizedClaim}"`, source: src });
  }
  return facts;
}

async function correctionsFacts(): Promise<RecordFact[]> {
  let rows = (seed as unknown as { corrections: MinisterialCorrection[] }).corrections;
  if (process.env.DATABASE_URL) {
    const db = await withinBudget(
      import("@/lib/db/ledger-corrections").then((m) => m.listCorrections()),
    );
    if (db && db.length > 0) rows = db;
  }
  if (rows.length === 0) return [];
  const stats = computeCorrectionsStats(rows);
  const dates = rows.map((c) => c.correctedOn).sort();
  const latest = [...rows].sort((a, b) => b.correctedOn.localeCompare(a.correctedOn)).slice(0, 3);
  const src = site("/ledger/corrections", "Corrections Register", dates[dates.length - 1]);
  const top = stats.byDepartment.slice(0, 3).map((d) => `${d.department} (${d.count})`).join(", ");
  return [
    {
      text:
        `Corrections Register: ${stats.total} ministerial corrections to the official record between ${day(dates[0])} and ${day(dates[dates.length - 1])}. ` +
        `Median ${stats.medianDays ?? "unknown"} days from statement to correction; ${Math.round(stats.over30Days * 100)}% took more than 30 days. ` +
        (top ? `Most corrections: ${top}.` : ""),
      source: src,
    },
    ...latest.map((c) => ({
      text: `Correction on ${day(c.correctedOn)} by ${c.member.name}${c.department ? ` (${c.department})` : ""}: ${c.heading}.`,
      source: src,
    })),
  ];
}

function pledgeFacts(): RecordFact[] {
  try {
    const pledges = loadPledges();
    if (pledges.length === 0) return [];
    const counts = new Map<string, number>();
    for (const p of pledges) counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
    const byStatus = [...counts].map(([s, n]) => `${n} ${s}`).join(", ");
    return [
      {
        text: `Pledges tracked: ${pledges.length} government spending pledges (${byStatus}).`,
        source: site("/ledger/pledges", "Pledges", new Date().toISOString()),
      },
    ];
  } catch {
    return [];
  }
}

/** The site's own record as citable facts. Never throws; missing parts are skipped. */
export async function loadRecordFacts(): Promise<RecordFact[]> {
  const [pmqs, corrections] = await Promise.all([pmqsFacts(), correctionsFacts()]);
  return [...pmqs, ...corrections, ...pledgeFacts()];
}
