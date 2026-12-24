import "server-only";

import { getLedgerWeekSnapshot } from "@/lib/ledger/service";

const TIMEOUT_MS = 4_000;

interface Figures {
  date: string;
  total: number;
  checkable: number;
  /** Null when the verdicts couldn't be read: shown as nothing, not as zero. */
  checked: number | null;
}

async function loadFigures(): Promise<Figures | null> {
  const snapshot = await getLedgerWeekSnapshot();
  // Empty means extraction has not run, not that nobody claimed anything.
  if (!snapshot || snapshot.claims.length === 0) return null;
  let checked: number | null = null;
  if (process.env.DATABASE_URL) {
    try {
      const { publishedResolutionsForClaims } = await import("@/lib/db/ledger-resolutions");
      checked = (await publishedResolutionsForClaims(snapshot.claims.map((c) => c.id))).size;
    } catch (error) {
      console.warn("[front] ledger verdicts read failed:", error);
    }
  }
  return {
    date: snapshot.debate.date,
    total: snapshot.claims.length,
    checkable: snapshot.claims.filter((c) => c.claimType !== "unfalsifiable").length,
    checked,
  };
}

/** The latest PMQs in three numbers. Renders nothing if the ledger is slow or
 *  empty; the section reads fine without them. */
export async function LedgerFigures() {
  const figures = await Promise.race([
    loadFigures().catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS)),
  ]);
  if (!figures) return null;

  const day = new Date(`${figures.date.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const rows = [
    { value: figures.total, label: `claims on ${day}` },
    { value: figures.checkable, label: "can be checked" },
    ...(figures.checked === null ? [] : [{ value: figures.checked, label: "checked so far" }]),
  ];

  return (
    <dl className="grid min-w-0 flex-[1_1_320px] grid-cols-3 gap-4">
      {rows.map(({ value, label }) => (
        <div key={label} className="flex flex-col-reverse justify-end gap-1.5">
          <dt className="text-sm leading-[1.4] text-[var(--ink-light)]">{label}</dt>
          <dd className="font-news text-[clamp(44px,5.4vw,68px)] font-medium leading-none">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
