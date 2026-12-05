import Link from "next/link";
import { getRecentPartyDonations } from "@/lib/funding/party-donations";
import { BRAND_NAME, withBrand } from "@/lib/brand";

export const revalidate = 3600;

export const metadata = {
  title: withBrand("Who Funds the Parties — The Claim Ledger"),
  description:
    "Donations to UK political parties as recorded in the Electoral Commission register.",
};

function formatGbp(amount: number): string {
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "GBP",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "not stated in register";
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default async function FundingPage() {
  const { recentDonations, partyTotals, windowFrom, windowTo } =
    await getRecentPartyDonations();

  const isEmpty = recentDonations.length === 0 && partyTotals.length === 0;

  return (
    <section className="mx-auto max-w-4xl py-6">
      {/* ── Header ────────────────────────────────────────────────────────── */}
      <header className="mb-5">
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px] text-[var(--ink-faint)]">
          <Link
            href="/ledger"
            className="transition-colors hover:text-[var(--ink)]"
          >
            &larr; The Ledger
          </Link>
          <span aria-hidden>&middot;</span>
          <span>Party Funding</span>
        </div>
        <h1 className="news-label text-[30px] leading-tight text-[var(--ink)] sm:text-[40px]">
          Who Funds the Parties
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-[var(--ink-light)]">
          Donations as recorded in the Electoral Commission register. Every row
          links to its register entry. Absence of a party means no recorded
          donations in the window — nothing more.
        </p>
        <p className="mt-2 text-[12px] text-[var(--ink-faint)]">
          Window: {formatDate(windowFrom)} — {formatDate(windowTo)} &middot;
          Source: Electoral Commission donations register
        </p>
      </header>

      {isEmpty ? (
        /* ── Empty state (registry downtime) ─────────────────────────────── */
        <div className="card card-pad py-12 text-center">
          <p className="news-label text-xl text-[var(--ink)]">
            Register data temporarily unavailable
          </p>
          <p className="mt-2 text-sm text-[var(--ink-light)]">
            The Electoral Commission register could not be reached. No data is
            inferred. Check back shortly.
          </p>
          <p className="mt-4">
            <a
              href="https://search.electoralcommission.org.uk/English/Donations"
              target="_blank"
              rel="noopener noreferrer"
              className="ctl inline-block px-4 py-2 text-[13px] text-[var(--ink-light)]"
            >
              Electoral Commission register &rarr;
            </a>
          </p>
        </div>
      ) : (
        <>
          {/* ── Per-party 12-month totals ─────────────────────────────────── */}
          {partyTotals.length > 0 && (
            <div className="card mb-4 overflow-x-auto">
              <h2 className="news-label px-4 pt-4 text-[20px] text-[var(--ink)] @lg:px-5">
                12-Month Totals by Party
              </h2>
              <table className="mt-2 w-full border-collapse text-sm">
                <thead className="text-[12px] text-[var(--ink-faint)]">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-left font-medium @lg:pl-5">
                      Party
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-medium">
                      Total Received
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium @lg:pr-5">
                      Donations
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {partyTotals.map((row) => (
                    <tr key={row.party} className="transition-colors hover:bg-[var(--paper-tint)]">
                      <td className="px-4 py-2.5 text-[var(--ink)] @lg:pl-5">
                        {row.party}
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums text-[var(--ink)]">
                        {formatGbp(row.total)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-[12px] tabular-nums text-[var(--ink-faint)] @lg:pr-5">
                        {row.count}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="h-3" />
            </div>
          )}

          {/* ── Recent donations list ─────────────────────────────────────── */}
          {recentDonations.length > 0 && (
            <div className="card card-pad">
              <h2 className="news-label mb-2 text-[20px] text-[var(--ink)]">
                Recent Donations
              </h2>
              <ul>
                {recentDonations.map((edge) => (
                  <li
                    key={edge.registryRef}
                    className="-mx-3 rounded-xl px-3 py-3 transition-colors hover:bg-[var(--paper-tint)]"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      {/* Donor */}
                      <div className="min-w-0 flex-1">
                        <span className="text-[15px] font-medium text-[var(--ink)]">
                          {edge.from.name}
                        </span>
                        <span className="ml-2 text-[12px] text-[var(--ink-faint)]">
                          {edge.from.role}
                        </span>
                      </div>
                      {/* Amount */}
                      <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-[var(--ink)]">
                        {edge.amountGbp !== undefined
                          ? formatGbp(edge.amountGbp)
                          : "not stated in register"}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px]">
                      {/* Party */}
                      <span className="text-[var(--ink-light)]">
                        {edge.to.name}
                      </span>
                      <span aria-hidden className="text-[var(--ink-faint)]">&middot;</span>
                      {/* Date */}
                      <span className="text-[var(--ink-faint)]">
                        {formatDate(edge.date)}
                      </span>
                      {edge.description && (
                        <>
                          <span aria-hidden className="text-[var(--ink-faint)]">
                            &middot;
                          </span>
                          <span className="text-[var(--ink-faint)]">
                            {edge.description}
                          </span>
                        </>
                      )}
                      <span aria-hidden className="text-[var(--ink-faint)]">&middot;</span>
                      {/* Register link */}
                      <a
                        href={edge.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[var(--ink-light)] underline underline-offset-2 transition-colors hover:text-[var(--ink)]"
                      >
                        Source: Register ({edge.registryRef})
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {/* ── Footer colophon ───────────────────────────────────────────────── */}
      <footer className="mt-10 pb-8 text-center">
        <p className="text-[12px] text-[var(--ink-faint)]">
          {BRAND_NAME} &middot; the claim ledger &middot; data as recorded in the
          electoral commission register &middot; no inference
        </p>
      </footer>
    </section>
  );
}
