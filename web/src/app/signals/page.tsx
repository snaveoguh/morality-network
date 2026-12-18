import {
  getAggregatedMarketSignals,
  getLastNewsdeskResponse,
} from "@/lib/trading/signals";
import { SignalDashboard } from "@/components/trading/SignalDashboard";
import { withBrand } from "@/lib/brand";
import { Suspense } from "react";
import {
  GlobalSupplyChainPanel,
  GlobalSupplyChainPanelSkeleton,
} from "@/components/bearometer/GlobalSupplyChainPanel";

export const metadata = {
  title: withBrand("Bearometer"),
  description:
    "Directional market signals and global supply-chain strain: sea chokepoints, freight, energy, food, factory surveys and China's critical minerals. Signals and data, not financial advice.",
};

export const revalidate = 3600; // 1 hour ISR

export default async function SignalsPage() {
  const signals = await getAggregatedMarketSignals({
    limit: 250,
    minAbsScore: 0.1,
  });

  const newsdesk = getLastNewsdeskResponse();
  const totalObservations = signals.reduce(
    (sum, s) => sum + s.observations,
    0,
  );

  return (
    <div>
      {/* Page header: title + dek, no rule */}
      <div className="mb-5">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          Bearometer
        </h1>
        <p className="mt-1 text-sm leading-normal text-[var(--ink-light)]">
          Two separate models. First, a regional supply-chain index built from
          public shipping, price and survey data plus keyword-scored headlines,
          not AI-generated (only the China critical-minerals cards ask an AI
          about headlines the keywords leave neutral). Below it, directional
          market signals drawn from AI-generated editorial analysis.
        </p>
        <p className="mt-1 text-[11px] text-[var(--ink-faint)]">
          Signals and data only &mdash; not financial advice or a
          recommendation to buy or sell.
        </p>
      </div>

      <Suspense fallback={<GlobalSupplyChainPanelSkeleton />}>
        <GlobalSupplyChainPanel />
      </Suspense>

      {/* Market-signal model: header and methodology. Separate from the supply-chain index above. */}
      <div className="mb-3">
        <h2 className="news-label text-[20px] leading-tight text-[var(--ink)]">
          Market signals
        </h2>
        <p className="mt-1 text-[13px] leading-normal text-[var(--ink-light)]">
          Directional signals aggregated from AI-generated editorial analysis,
          weighted by recency, conviction and significance across{" "}
          {totalObservations} observations. This model is separate from the
          supply-chain index above and does not feed it.
        </p>
      </div>
      {/* Newsdesk narrative banner (when LLM synthesis is active) */}
      {newsdesk?.narrative && (
        <div className="card card-pad mb-4">
          <p className="text-[12px] text-[var(--ink-faint)]">
            Newsdesk &mdash; synthesized from {newsdesk.synthesizedFrom}{" "}
            editorials
          </p>
          <p className="mt-1.5 font-body-serif text-[15px] leading-relaxed text-[var(--ink)]">
            {newsdesk.narrative}
          </p>
          <p className="mt-2 font-mono text-[10px] text-[var(--ink-faint)]">
            {newsdesk.model} via {newsdesk.provider} &middot;{" "}
            {newsdesk.latencyMs}ms &middot;{" "}
            {newsdesk.synthesizedAt
              ? new Date(newsdesk.synthesizedAt).toLocaleTimeString()
              : ""}
          </p>
        </div>
      )}

      <div className="mb-4 rounded-[var(--radius-card)] bg-[var(--paper-tint)] px-4 py-3">
        <p className="font-mono text-[11px] text-[var(--ink-light)]">
          <span className="font-bold text-[var(--ink)]">Signal Score</span> ={" "}
          Direction &times; Confidence &times; Significance &times; Recency
          Decay (48h) &times; Time Horizon Weight
        </p>
        <p className="mt-1 text-[11px] text-[var(--ink-faint)]">
          Conflicting signals trigger contradiction penalty dampening. Bullish
          signals open long, bearish signals open short.
        </p>
      </div>

      <SignalDashboard signals={signals} />
    </div>
  );
}
