import Link from "next/link";
import { DevnetNotice } from "@/components/ledger/markets/DevnetNotice";
import {
  STATUS_LABEL,
  formatPercent,
  formatTimeLeft,
} from "@/components/ledger/markets/format";
import {
  DEFAULT_REVIEW_WINDOW_DAYS,
  resolutionRuleLines,
} from "@/lib/pm-amm/outcome";
import { listClaimMarkets, type ClaimMarketView } from "@/lib/pm-amm/service";
import { BRAND_NAME, withBrand } from "@/lib/brand";

export const dynamic = "force-dynamic";

export const metadata = {
  title: withBrand("Claim Ledger Markets"),
  description:
    "Play-money forecasts on whether a claim made in Parliament will be rated true by the Claim Ledger. Solana devnet, mock USDC.",
};

// Ledger style applies here too: quote, source, date, price. Nothing on this
// page characterises a claim or a speaker, and no copy may express motive.

function MarketRow({ view, nowMs }: { view: ClaimMarketView; nowMs: number }) {
  const { claim, market, chain, status } = view;
  const open = status === "open";
  return (
    <li className="py-5">
      <p className="font-headline-serif text-base font-bold text-[var(--ink)]">
        {claim.speaker.name}
        {claim.speaker.party && (
          <span className="ml-2 font-body-serif text-sm font-normal text-[var(--ink-light)]">
            {claim.speaker.party}
          </span>
        )}
      </p>
      <blockquote className="mt-2 border-l-2 border-[var(--rule)] pl-4 font-body-serif text-base leading-relaxed text-[var(--ink)]">
        &ldquo;{claim.verbatimQuote}&rdquo;
      </blockquote>

      <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1 pl-4">
        <p className="font-headline text-3xl text-[var(--ink)]">
          {formatPercent(chain?.yesPrice)}
          <span className="ml-2 font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]">
            {status.startsWith("resolved") ? "final" : "chance rated true"}
          </span>
        </p>
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-light)]">
          {STATUS_LABEL[status]}
          {open && ` · ${formatTimeLeft(market.endTs, nowMs)} left`}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 pl-4 font-mono text-[10px] uppercase tracking-[0.2em]">
        <Link
          href={`/ledger/markets/${claim.id}`}
          className="font-bold text-[var(--ink)] underline decoration-1 underline-offset-2"
        >
          {open ? "Open market" : status.startsWith("resolved") ? "See market and receipt" : "See market"}
        </Link>
        <a
          href={claim.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[var(--ink-light)] underline decoration-1 underline-offset-2"
        >
          Source: Hansard
        </a>
        <span className="text-[var(--ink-faint)]">said {claim.utteredAt}</span>
      </div>
    </li>
  );
}

async function loadMarkets() {
  return { views: await listClaimMarkets(), nowMs: Date.now() };
}

export default async function LedgerMarketsPage() {
  const { views, nowMs } = await loadMarkets();
  const live = views.filter((v) => !v.status.startsWith("resolved"));
  const resolved = views.filter((v) => v.status.startsWith("resolved"));

  return (
    <section className="mx-auto max-w-4xl py-8">
      <header className="mb-8 border-b-2 border-[var(--rule)] pb-6">
        <div className="mb-3 flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.25em] text-[var(--ink-faint)]">
          <Link href="/ledger" className="transition-colors hover:text-[var(--ink)]">
            &larr; The Claim Ledger
          </Link>
          <span className="text-[var(--rule-light)]">|</span>
          <span>Markets</span>
        </div>
        <h1 className="font-headline text-4xl text-[var(--ink)] md:text-6xl">
          Will the Record
          <br />
          Bear It Out?
        </h1>
        <p className="mt-3 max-w-2xl font-body-serif text-base leading-relaxed text-[var(--ink-light)]">
          Each market takes one checkable claim from this week&rsquo;s Prime
          Minister&rsquo;s Questions and asks a single question: will the
          Claim Ledger publish a verdict of TRUE on it?
          The price is the crowd&rsquo;s forecast. The answer comes from the
          ledger&rsquo;s published, human-reviewed verdict and its sources.
        </p>
        <div className="mt-5">
          <DevnetNotice />
        </div>
      </header>

      <section className="mb-10">
        <h2 className="mb-2 font-headline-serif text-xl font-bold text-[var(--ink)]">
          How every market resolves
        </h2>
        <ul className="space-y-1 font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
          {resolutionRuleLines(DEFAULT_REVIEW_WINDOW_DAYS).map((line) => (
            <li key={line} className="border-l-2 border-[var(--rule-light)] pl-3">
              {line}
            </li>
          ))}
        </ul>
      </section>

      {views.length === 0 && (
        <div className="border border-[var(--rule-light)] bg-[var(--paper-dark)]/30 p-8 text-center">
          <p className="font-headline-serif text-xl text-[var(--ink)]">
            No markets are open yet.
          </p>
          <p className="mt-2 font-body-serif text-sm italic text-[var(--ink-light)]">
            Markets open after each Prime Minister&rsquo;s Questions, on the
            claims the ledger classifies as checkable.
          </p>
        </div>
      )}

      {live.length > 0 && (
        <section className="mb-10">
          <h2 className="border-b border-[var(--rule-light)] pb-2 font-headline-serif text-xl font-bold text-[var(--ink)]">
            Open and awaiting a verdict ({live.length})
          </h2>
          <ul className="divide-y divide-[var(--rule-light)]">
            {live.map((v) => (
              <MarketRow key={v.claimId} view={v} nowMs={nowMs} />
            ))}
          </ul>
        </section>
      )}

      {resolved.length > 0 && (
        <section>
          <h2 className="border-b border-[var(--rule-light)] pb-2 font-headline-serif text-xl font-bold text-[var(--ink)]">
            Resolved ({resolved.length})
          </h2>
          <ul className="divide-y divide-[var(--rule-light)]">
            {resolved.map((v) => (
              <MarketRow key={v.claimId} view={v} nowMs={nowMs} />
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-12 border-t-2 border-[var(--rule)] pt-4 pb-8">
        <p className="text-center font-mono text-[8px] uppercase tracking-[0.3em] text-[var(--ink-faint)]">
          {BRAND_NAME} &bull; claim ledger markets &bull; solana devnet &bull; mock
          usdc &bull; quotes are verbatim from Hansard
        </p>
      </footer>
    </section>
  );
}
