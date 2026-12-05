import Link from "next/link";
import { getTrendingCoins, type TrendingCoin } from "@/lib/coins";

// Home page: trending coins as a row of lifting cards. Sits below the
// Accountability record (pooter-brand: no crypto at the top of the site).
// Hidden when CoinGecko is unavailable.

function price(p: number | null): string {
  if (p === null) return "—";
  const d = p >= 1000 ? 0 : p >= 1 ? 2 : p >= 0.01 ? 4 : 6;
  return `$${p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

function Change({ pct }: { pct: number | null }) {
  if (pct === null) return null;
  const arrow = pct > 0 ? "▲" : pct < 0 ? "▼" : "";
  return (
    <span className="numeral text-[13px] text-[var(--ink-light)]">
      {arrow && <span aria-hidden className="mr-0.5 text-[0.75em]">{arrow}</span>}
      {Math.abs(pct).toFixed(1)}%
      <span className="sr-only">{pct > 0 ? " up" : pct < 0 ? " down" : ""} in 24 hours</span>
    </span>
  );
}

function CoinCard({ c }: { c: TrendingCoin }) {
  return (
    <Link href="/coins" className="card card-pad lift flex w-[11.5rem] shrink-0 snap-start flex-col gap-3 sm:w-auto">
      <span className="flex items-center gap-2.5">
        {c.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.image} alt="" width={28} height={28} className="h-7 w-7 rounded-full" />
        )}
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-semibold text-[var(--ink)]">{c.name}</span>
          <span className="block text-[11px] text-[var(--ink-faint)]">
            {c.symbol}
            {c.rank ? ` · #${c.rank}` : ""}
          </span>
        </span>
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="numeral truncate text-[24px] text-[var(--ink)]">{price(c.price)}</span>
        <Change pct={c.change24h} />
      </span>
    </Link>
  );
}

export async function TrendingCoins() {
  const coins = await getTrendingCoins(8);
  if (coins.length === 0) return null;
  return (
    <section aria-labelledby="trending-coins-title" className="mb-4">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h2 id="trending-coins-title" className="news-label text-[20px] text-[var(--ink)]">
          Trending coins
        </h2>
        <Link href="/coins" className="text-[13px] text-[var(--ink-light)] underline-offset-2 hover:underline">
          All coins
        </Link>
      </div>
      <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-4 sm:overflow-visible sm:px-0">
        {coins.map((c) => (
          <CoinCard key={c.id} c={c} />
        ))}
      </div>
      <p className="mt-1 text-[11px] text-[var(--ink-faint)]">
        Most searched on CoinGecko in the last 24 hours. Not financial advice.
      </p>
    </section>
  );
}

export function TrendingCoinsSkeleton() {
  return (
    <div aria-hidden className="mb-4">
      <span className="skel mb-2.5 block h-5 w-36 rounded-md" />
      <div className="flex gap-3 overflow-hidden sm:grid sm:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="card card-pad w-[11.5rem] shrink-0 sm:w-auto">
            <span className="flex items-center gap-2.5">
              <span className="skel h-7 w-7 rounded-full" />
              <span className="skel h-3.5 w-20 rounded-md" />
            </span>
            <span className="skel mt-3 block h-6 w-24 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}
