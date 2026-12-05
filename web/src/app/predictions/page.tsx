import {
  fetchActivePredictionProposals,
  fetchResolvedPredictionProposals,
} from "@/lib/governance";
import { MarketCard } from "@/components/predictions/MarketCard";
import { OperatorPanel } from "@/components/predictions/OperatorPanel";
import { withBrand } from "@/lib/brand";

export const revalidate = 3600; // 1 hour ISR

export const metadata = {
  title: withBrand("Nouns + Lil Nouns Predictions"),
  description:
    "Wager ETH on active Nouns and Lil Nouns proposal outcomes. Winners split the pot.",
};

export default async function PredictionsPage() {
  let proposals: Awaited<ReturnType<typeof fetchActivePredictionProposals>> = [];
  let resolved: Awaited<ReturnType<typeof fetchResolvedPredictionProposals>> = [];
  try {
    [proposals, resolved] = await Promise.all([
      fetchActivePredictionProposals(),
      fetchResolvedPredictionProposals(),
    ]);
  } catch (error) {
    console.error("[Predictions] Failed to fetch proposals:", error);
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      {/* Header */}
      <div className="mb-5">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          Nouns + Lil Nouns Predictions
        </h1>
        <p className="mt-1 font-body-serif text-sm text-[var(--ink-light)]">
          Wager ETH on active Nouns and Lil Nouns proposal outcomes. Parimutuel
          system &mdash; winners split the pot.
        </p>
        <div className="mt-1 text-[11px] text-[var(--ink-faint)]">
          Ethereum Mainnet prediction markets &bull; Base powers comments and registry
        </div>
      </div>

      {/* Active Nouns Proposals */}
      {proposals.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 px-1 news-label text-[20px] leading-tight text-[var(--ink)]">
            Active Markets ({proposals.length})
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {proposals.map((p) => (
              <MarketCard
                key={`${p.dao}-${p.id}`}
                dao={p.dao}
                proposalId={p.proposalNumber?.toString() ?? p.id}
                title={p.title}
                status={p.status}
                url={p.link}
                votesFor={p.votesFor}
                votesAgainst={p.votesAgainst}
                quorum={p.quorum}
              />
            ))}
          </div>
        </section>
      )}

      {/* Empty state — only when both active and resolved are empty */}
      {proposals.length === 0 && resolved.length === 0 && (
        <div className="card card-pad mb-8 py-14 text-center">
          <p className="font-body-serif text-sm italic text-[var(--ink-faint)]">
            No active Nouns or Lil Nouns proposals at the moment. Check back
            when a new proposal goes to vote.
          </p>
        </div>
      )}

      {/* Resolved Markets — claim winnings here */}
      {resolved.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 px-1 news-label text-[20px] leading-tight text-[var(--ink)]">
            Resolved Markets ({resolved.length})
          </h2>
          <p className="mb-3 px-1 text-[13px] text-[var(--ink-light)]">
            These proposals have finished voting. If you placed a winning wager, claim your payout below.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {resolved.map((p) => (
              <MarketCard
                key={`${p.dao}-${p.id}`}
                dao={p.dao}
                proposalId={p.proposalNumber?.toString() ?? p.id}
                title={p.title}
                status={p.status}
                url={p.link}
                votesFor={p.votesFor}
                votesAgainst={p.votesAgainst}
                quorum={p.quorum}
                votingClosed
              />
            ))}
          </div>
        </section>
      )}

      {/* Operator Panel — fetches its own data client-side */}
      <OperatorPanel />

      {/* How it works */}
      <section className="pt-2">
        <h2 className="mb-3 px-1 news-label text-[20px] leading-tight text-[var(--ink)]">
          How It Works
        </h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            {
              step: "1",
              title: "Pick a Side",
              desc: "Choose PASS or FAIL on any active Nouns or Lil Nouns proposal.",
            },
            {
              step: "2",
              title: "Stake ETH",
              desc: "Your stake joins the pool. Higher odds = higher risk = higher reward.",
            },
            {
              step: "3",
              title: "Collect",
              desc: "When the vote resolves, winners split the losing side's pool proportionally.",
            },
          ].map((item) => (
            <div key={item.step} className="card card-pad">
              <span className="font-mono text-[32px] leading-none text-[var(--ink-faint)]">
                {item.step}
              </span>
              <h3 className="mt-2 font-headline text-[16px] font-bold text-[var(--ink)]">
                {item.title}
              </h3>
              <p className="mt-1 text-[13px] leading-snug text-[var(--ink-light)]">
                {item.desc}
              </p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
