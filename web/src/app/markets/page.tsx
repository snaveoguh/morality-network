import { PriceChartCard, SpreadsCard } from "@/components/markets/MarketCharts";
import { LiquidationMap } from "@/components/markets/LiquidationMap";
import { HyperstructurePanel } from "@/components/markets/HyperstructurePanel";
import { NarrativeGrid } from "@/components/markets/NarrativeGrid";
import { getLiveNarratives } from "@/lib/narratives";
import { withBrand } from "@/lib/brand";
import { getLiquidationMaps } from "@/lib/liquidation-map-data";

export const revalidate = 300; // 5 min — live narratives from swarm
export const metadata = {
  title: withBrand("Markets"),
  description:
    "Price charts with technical indicators, price gaps between venues, macro narratives and estimated liquidation levels. Read only.",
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
          Prices, indicators, narratives and estimated liquidation levels. For information only: you can&apos;t trade or
          deposit here. Not financial advice.
        </p>
      </header>

      {/* Public and read only. The bot's own account is at /operator/trading. */}
      <PriceChartCard />

      {/* Macro narratives: only when the swarm has live clusters */}
      {narratives.length > 0 && (
        <section className="card card-pad">
          <h2 className="news-label text-[20px] text-[var(--ink)]">Macro narratives</h2>
          <p className="mt-1 text-sm text-[var(--ink-light)]">
            The themes moving markets.
          </p>
          <div className="mt-4">
            <NarrativeGrid narratives={narratives} />
          </div>
        </section>
      )}

      {/* Liquidation map: estimated from Hyperliquid open interest */}
      <div className="@container">
        <LiquidationMap snapshot={liquidationMaps} />
      </div>

      <SpreadsCard />

      {/* What the AI costs to run. The bot's profit half is operator only. */}
      <section className="card card-pad empty:hidden">
        <HyperstructurePanel />
      </section>
    </main>
  );
}
