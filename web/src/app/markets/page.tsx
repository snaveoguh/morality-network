import { AgentMarketDashboard } from "@/components/markets/AgentMarketDashboard";
import { LiquidationMap } from "@/components/markets/LiquidationMap";
import { HyperstructurePanel } from "@/components/markets/HyperstructurePanel";
import { NarrativeGrid } from "@/components/markets/NarrativeGrid";
import { getLiveNarratives } from "@/lib/narratives";
import { withBrand } from "@/lib/brand";
import { getLiquidationMaps } from "@/lib/liquidation-map-data";

export const revalidate = 300; // 5 min — live narratives from swarm
export const metadata = {
  title: withBrand("Agent Markets"),
  description:
    "Macro narratives, estimated liquidation levels, market sentiment, and live agent trading telemetry.",
};

export default async function MarketsPage() {
  const [narratives, liquidationMaps] = await Promise.all([
    getLiveNarratives(),
    getLiquidationMaps(),
  ]);

  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <header className="mb-1">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">Markets</h1>
        <p className="mt-1 text-sm text-[var(--ink-light)]">
          The pooter agent&apos;s live account, trades and signals. Open to everyone. Not financial advice.
        </p>
      </header>

      {/* The agent's account leads: balance first */}
      <AgentMarketDashboard />

      {/* Macro narratives: only when the swarm has live clusters */}
      {narratives.length > 0 && (
        <section className="card card-pad">
          <h2 className="news-label text-[20px] text-[var(--ink)]">Macro narratives</h2>
          <p className="mt-1 text-sm text-[var(--ink-light)]">
            The themes moving markets. Rate them, challenge them, discuss them onchain.
          </p>
          <div className="mt-4">
            <NarrativeGrid narratives={narratives} />
          </div>
        </section>
      )}

      {/* Liquidation map: estimated from Hyperliquid open interest */}
      <section className="card card-pad">
        <LiquidationMap snapshot={liquidationMaps} />
      </section>

      {/* Hyperstructure flywheel: agent profit vs inference burn */}
      <section className="card card-pad">
        <HyperstructurePanel />
      </section>
    </main>
  );
}
