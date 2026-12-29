"use client";

import dynamic from "next/dynamic";

const TradingChart = dynamic(() => import("@/components/markets/TradingChart"), {
  ssr: false,
  loading: () => <span className="skel block h-[360px] w-full rounded-none" />,
});

const CrossVenueSpreads = dynamic(() => import("@/components/markets/CrossVenueSpreads"), { ssr: false });

const WATCH_MARKETS = [
  "BTC", "ETH", "SOL", "HYPE", "XRP", "SUI", "DOGE", "LINK", "AVAX", "BNB",
  "PAXG", "TAO", "ZEC", "FET", "TRUMP", "BCH", "WLD", "AAVE", "OP", "ARB",
];

/** Price chart with its indicator reading. Market data only. */
export function PriceChartCard() {
  return (
    <section className="card overflow-hidden" aria-label="Price chart">
      <TradingChart height={360} watchMarkets={WATCH_MARKETS} />
    </section>
  );
}

export function SpreadsCard() {
  return (
    <section className="card overflow-hidden" aria-label="Price gaps between venues">
      <CrossVenueSpreads />
    </section>
  );
}
