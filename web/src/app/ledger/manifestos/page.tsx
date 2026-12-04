import Link from "next/link";
import {
  MANIFESTOS,
  manifestoDebateExtId,
} from "@/lib/ledger/sources/manifestos";
import { BRAND_NAME, withBrand } from "@/lib/brand";

export const revalidate = 3600;

export const metadata = {
  title: withBrand("Manifestos — The Claim Ledger"),
  description:
    "General-election manifesto commitments, extracted verbatim and tracked against the enacted record.",
};

async function claimCounts(): Promise<Map<string, number>> {
  if (!process.env.DATABASE_URL) return new Map();
  try {
    const { countClaimsByDebate } = await import("@/lib/db/ledger-claims");
    return await countClaimsByDebate(
      MANIFESTOS.map((m) => manifestoDebateExtId(m.key)),
    );
  } catch {
    return new Map();
  }
}

export default async function ManifestosPage() {
  const counts = await claimCounts();

  return (
    <section className="mx-auto max-w-4xl py-6">
      <header className="mb-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link href="/ledger" className="transition-colors hover:text-[var(--ink)]">
            &larr; The Ledger
          </Link>
          <span aria-hidden>&middot;</span>
          <span>Manifestos</span>
        </div>
        <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[40px]">
          Manifesto Commitments
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-light)]">
          What the parties committed to in writing, quoted verbatim from their
          manifestos and tracked against the enacted record. Commitments are
          claims with the parliament as their horizon.
        </p>
      </header>

      <ul className="grid gap-3 md:grid-cols-2">
        {MANIFESTOS.map((m) => {
          const n = counts.get(manifestoDebateExtId(m.key)) ?? 0;
          return (
            <li key={m.key} className="card lift">
              <Link
                href={`/ledger/manifestos/${m.key}`}
                className="group card-pad flex h-full items-baseline justify-between gap-4"
              >
                <div>
                  <h2 className="news-label text-[19px] leading-snug text-[var(--ink)] group-hover:underline">
                    {m.title}
                  </h2>
                  <p className="mt-1 text-[12px] text-[var(--ink-faint)]">
                    {m.party} &middot; published {m.publishedAt}
                  </p>
                </div>
                <span className="shrink-0 text-[12px] text-[var(--ink-light)]">
                  {n > 0 ? `${n} claims` : "ingest pending"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      <footer className="mt-10 pb-8 text-center">
        <p className="text-[12px] text-[var(--ink-faint)]">
          {BRAND_NAME} &middot; the claim ledger &middot; quotes are verbatim from
          the published documents
        </p>
      </footer>
    </section>
  );
}
