import Link from "next/link";
import { notFound } from "next/navigation";
import { DevnetNotice } from "@/components/ledger/markets/DevnetNotice";
import { MarketTrade } from "@/components/ledger/markets/MarketTrade";
import {
  STATUS_LABEL,
  formatDateTime,
  shortAddress,
} from "@/components/ledger/markets/format";
import type { MarketReceipt } from "@/lib/db/ledger-markets";
import { explorerAddressUrl, explorerTxUrl } from "@/lib/pm-amm/config";
import {
  DEFAULT_REVIEW_WINDOW_DAYS,
  MARKET_QUESTION,
  resolutionRuleLines,
} from "@/lib/pm-amm/outcome";
import { getClaimMarket } from "@/lib/pm-amm/service";
import { withBrand } from "@/lib/brand";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ claimId: string }>;
}) {
  const { claimId } = await params;
  const view = await getClaimMarket(claimId);
  return {
    title: withBrand(view ? `Market: ${view.market.name}` : "Claim Ledger Market"),
    description:
      "A play-money forecast on whether this claim will be rated true by the Claim Ledger. Solana devnet, mock USDC.",
  };
}

// Fixed ledger vocabulary (spec Principles §4). No motive, ever.
const VERDICT_LABEL = {
  true: "True",
  false: "False",
  partial: "Partially true",
  unresolved: "Unresolved",
} as const;

const linkClass =
  "text-[var(--ink)] underline decoration-1 underline-offset-2 break-all";

function Receipt({ receipt }: { receipt: MarketReceipt }) {
  return (
    <section className="mt-10 border-2 border-[var(--ink)] p-5">
      <h2 className="font-headline-serif text-xl font-bold text-[var(--ink)]">
        Resolution receipt
      </h2>
      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 font-body-serif text-sm text-[var(--ink-light)] sm:grid-cols-[11rem_1fr]">
        <dt className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]">
          Outcome
        </dt>
        <dd className="font-bold text-[var(--ink)]">{receipt.outcome.toUpperCase()}</dd>

        <dt className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]">
          Ledger verdict
        </dt>
        <dd>
          {receipt.verdict
            ? VERDICT_LABEL[receipt.verdict]
            : "No verdict was published within the review window, so the market resolved NO under the rule above."}
        </dd>

        {receipt.reviewedBy && (
          <>
            <dt className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]">
              Reviewed by
            </dt>
            <dd>
              {receipt.reviewedBy}
              {receipt.reviewedAt && ` · ${formatDateTime(receipt.reviewedAt)}`}
              {receipt.resolvedBy && (
                <span className="block text-xs text-[var(--ink-faint)]">
                  proposed by {receipt.resolvedBy}
                </span>
              )}
            </dd>
          </>
        )}

        {receipt.evidence.length > 0 && (
          <>
            <dt className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]">
              Evidence
            </dt>
            <dd>
              <ul className="space-y-2">
                {receipt.evidence.map((e) => (
                  <li key={e.url}>
                    <a href={e.url} target="_blank" rel="noopener noreferrer" className={linkClass}>
                      [{e.kind}] {e.url}
                    </a>
                    <span className="mt-0.5 block text-xs leading-relaxed">{e.excerpt}</span>
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}

        <dt className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]">
          Ledger Merkle root
        </dt>
        <dd className="break-all">
          {receipt.merkle ? (
            <>
              <span className="font-mono text-xs">{receipt.merkle.root}</span>
              <span className="block text-xs text-[var(--ink-faint)]">
                batch of {receipt.merkle.day}
                {receipt.merkle.anchorTx ? (
                  <>
                    {" · "}
                    <a
                      href={`https://basescan.org/tx/${receipt.merkle.anchorTx}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={linkClass}
                    >
                      anchored on Base
                    </a>
                  </>
                ) : (
                  " · not yet anchored on-chain"
                )}
              </span>
            </>
          ) : (
            "No Merkle batch covers this claim yet."
          )}
        </dd>

        <dt className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]">
          Solana transaction
        </dt>
        <dd>
          {receipt.resolveTx ? (
            <a
              href={explorerTxUrl(receipt.resolveTx)}
              target="_blank"
              rel="noopener noreferrer"
              className={`${linkClass} font-mono text-xs`}
            >
              {receipt.resolveTx}
            </a>
          ) : (
            "Resolved on-chain; the signature was not captured. See the market account."
          )}
          <span className="block text-xs text-[var(--ink-faint)]">
            {formatDateTime(receipt.resolvedAt)} · rule {receipt.ruleVersion}
          </span>
        </dd>
      </dl>
    </section>
  );
}

export default async function LedgerMarketPage({
  params,
}: {
  params: Promise<{ claimId: string }>;
}) {
  const { claimId } = await params;
  const view = await getClaimMarket(claimId);
  if (!view) notFound();
  const { claim, market, status } = view;

  return (
    <section className="mx-auto max-w-3xl py-8">
      <div className="mb-4 flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.25em] text-[var(--ink-faint)]">
        <Link href="/ledger/markets" className="transition-colors hover:text-[var(--ink)]">
          &larr; All markets
        </Link>
        <span className="text-[var(--rule-light)]">|</span>
        <span>{STATUS_LABEL[status]}</span>
      </div>

      <DevnetNotice />

      <header className="mt-6 border-b-2 border-[var(--rule)] pb-6">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink-faint)]">
          {claim.speaker.name}
          {claim.speaker.party && ` · ${claim.speaker.party}`}
          {claim.speaker.constituency && ` · ${claim.speaker.constituency}`}
          {` · ${claim.utteredAt}`}
        </p>
        <blockquote className="mt-3 border-l-2 border-[var(--rule)] pl-4 font-headline text-2xl leading-snug text-[var(--ink)] md:text-3xl">
          &ldquo;{claim.verbatimQuote}&rdquo;
        </blockquote>
        <p className="mt-3 pl-4 font-body-serif text-sm text-[var(--ink-light)]">
          The claim as the ledger records it: {claim.normalizedClaim}
        </p>
        <p className="mt-3 pl-4 font-mono text-[10px] uppercase tracking-[0.2em]">
          <a href={claim.sourceUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
            Read it in Hansard
          </a>
        </p>
      </header>

      <section className="mt-6">
        <h1 className="font-headline-serif text-xl font-bold text-[var(--ink)]">
          {MARKET_QUESTION}
        </h1>
        <h2 className="mt-4 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--ink)]">
          How this market resolves — read before trading
        </h2>
        <ul className="mt-2 space-y-1 font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
          {resolutionRuleLines(DEFAULT_REVIEW_WINDOW_DAYS).map((line) => (
            <li key={line} className="border-l-2 border-[var(--rule-light)] pl-3">
              {line}
            </li>
          ))}
        </ul>
      </section>

      <MarketTrade initial={view} />

      {market.receipt && <Receipt receipt={market.receipt} />}

      <section className="mt-10 border-t border-[var(--rule-light)] pt-4 font-mono text-[10px] uppercase tracking-[0.15em] text-[var(--ink-faint)]">
        <p>
          Market account{" "}
          <a
            href={explorerAddressUrl(market.marketPda)}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            {shortAddress(market.marketPda, 6)}
          </a>{" "}
          · opened {formatDateTime(market.createdAt)} · trading closes{" "}
          {formatDateTime(market.endTs)}
        </p>
        <p className="mt-1">
          Created in{" "}
          <a
            href={explorerTxUrl(market.createTx)}
            target="_blank"
            rel="noopener noreferrer"
            className={linkClass}
          >
            {shortAddress(market.createTx, 6)}
          </a>{" "}
          · seeded with {market.seedUsdc} mUSDC · pm-AMM by Spark · 2% fee on each
          trade
        </p>
      </section>
    </section>
  );
}
