import { withBrand } from "@/lib/brand";
import { getCoins } from "@/lib/coins";
import { CoinTracker } from "@/components/coins/CoinTracker";

export const metadata = {
  title: withBrand("Coins"),
  description:
    "Top 100 cryptocurrencies by market cap: price, 1h / 24h / 7d change, volume and 7-day charts. Data from CoinGecko. Not financial advice.",
};

export const revalidate = 120;

export default async function CoinsPage() {
  const initial = await getCoins();
  return (
    <div>
      <div className="mb-6 border-b-2 border-[var(--rule)] pb-4">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          Coins
        </h1>
        <p className="mt-1 text-sm leading-normal text-[var(--ink-light)]">
          The top 100 cryptocurrencies by market cap. Prices update every two minutes.
          Data from CoinGecko. Not financial advice.
        </p>
      </div>
      <CoinTracker initial={initial} />
    </div>
  );
}
