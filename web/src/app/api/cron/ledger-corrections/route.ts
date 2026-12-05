// Cron: keep the Corrections Register current. Daily.
//
// Incremental: fetches from a week before the newest correction already
// stored (or the seed's window end on first run) up to today, so nothing is
// missed and the front-page "corrections on record" figure keeps growing.
// On first run it also loads the checked-in seed into the DB, so switching
// the band from seed to DB never shrinks the record. Idempotent upserts; no
// AI calls.

import { NextResponse } from "next/server";
import { verifyCronAuth } from "@/lib/cron-auth";
import { fetchCorrectionsWindow, type MinisterialCorrection } from "@/lib/ledger/corrections";
import seed from "@/data/ledger-corrections-seed.json";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const OVERLAP_DAYS = 7;

function isoDaysBefore(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  const authError = verifyCronAuth(request);
  if (authError) return authError;

  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ ok: false, reason: "requires DATABASE_URL" }, { status: 503 });
  }

  const { listCorrections, upsertCorrections } = await import("@/lib/db/ledger-corrections");
  const file = seed as unknown as { window: { to: string }; corrections: MinisterialCorrection[] };

  let existing = await listCorrections();
  let seeded = 0;
  if (existing.length === 0) {
    seeded = await upsertCorrections(file.corrections);
    existing = file.corrections;
  }

  const newest = existing.map((c) => c.correctedOn).sort().at(-1) ?? file.window.to;
  const from = isoDaysBefore(newest, OVERLAP_DAYS);
  const to = new Date().toISOString().slice(0, 10);

  try {
    const rows = await fetchCorrectionsWindow(from, to);
    const upserted = await upsertCorrections(rows);
    return NextResponse.json({ ok: true, window: { from, to }, fetched: rows.length, upserted, seeded });
  } catch (error) {
    return NextResponse.json(
      { ok: false, reason: error instanceof Error ? error.message : String(error), window: { from, to }, seeded },
      { status: 503 },
    );
  }
}
