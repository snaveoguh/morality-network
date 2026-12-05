// Coin tracker data: CoinGecko free API (no key). Cached server-side so
// visitors share one upstream request per window.

const CG = "https://api.coingecko.com/api/v3";

export interface CoinRow {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number | null;
  market_cap: number | null;
  market_cap_rank: number | null;
  total_volume: number | null;
  high_24h: number | null;
  low_24h: number | null;
  circulating_supply: number | null;
  max_supply: number | null;
  ath: number | null;
  ath_change_percentage: number | null;
  ath_date: string | null;
  price_change_percentage_1h_in_currency: number | null;
  price_change_percentage_24h_in_currency: number | null;
  price_change_percentage_7d_in_currency: number | null;
  sparkline_in_7d?: { price: number[] };
}

export interface GlobalStats {
  total_market_cap_usd: number | null;
  total_volume_usd: number | null;
  market_cap_change_24h: number | null;
  btc_dominance: number | null;
  eth_dominance: number | null;
  active_cryptocurrencies: number | null;
}

export interface CoinsPayload {
  coins: CoinRow[];
  global: GlobalStats | null;
  updatedAt: string;
}

export async function getCoins(): Promise<CoinsPayload> {
  const marketsUrl =
    `${CG}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100&page=1` +
    `&sparkline=true&price_change_percentage=1h,24h,7d`;

  const [mRes, gRes] = await Promise.allSettled([
    fetch(marketsUrl, { next: { revalidate: 120 }, headers: { accept: "application/json" } }),
    fetch(`${CG}/global`, { next: { revalidate: 300 }, headers: { accept: "application/json" } }),
  ]);

  let coins: CoinRow[] = [];
  if (mRes.status === "fulfilled" && mRes.value.ok) {
    try {
      const data = await mRes.value.json();
      if (Array.isArray(data)) coins = data as CoinRow[];
    } catch {
      /* upstream hiccup: render empty state */
    }
  }

  let global: GlobalStats | null = null;
  if (gRes.status === "fulfilled" && gRes.value.ok) {
    try {
      const g = (await gRes.value.json())?.data;
      if (g) {
        global = {
          total_market_cap_usd: g.total_market_cap?.usd ?? null,
          total_volume_usd: g.total_volume?.usd ?? null,
          market_cap_change_24h: g.market_cap_change_percentage_24h_usd ?? null,
          btc_dominance: g.market_cap_percentage?.btc ?? null,
          eth_dominance: g.market_cap_percentage?.eth ?? null,
          active_cryptocurrencies: g.active_cryptocurrencies ?? null,
        };
      }
    } catch {
      /* ignore */
    }
  }

  return { coins, global, updatedAt: new Date().toISOString() };
}

export interface TrendingCoin {
  id: string;
  name: string;
  symbol: string;
  image: string;
  rank: number | null;
  price: number | null;
  change24h: number | null;
}

/** CoinGecko's trending list (most searched in the last 24h). Cached 10 min. */
export async function getTrendingCoins(limit = 8): Promise<TrendingCoin[]> {
  try {
    const res = await fetch(`${CG}/search/trending`, {
      next: { revalidate: 600 },
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as {
      coins?: Array<{
        item: {
          id: string;
          name: string;
          symbol: string;
          small?: string;
          thumb?: string;
          market_cap_rank?: number | null;
          data?: { price?: number | string; price_change_percentage_24h?: { usd?: number } };
        };
      }>;
    };
    return (body.coins ?? []).slice(0, limit).map(({ item }) => {
      const price = Number(item.data?.price);
      const change = item.data?.price_change_percentage_24h?.usd;
      return {
        id: item.id,
        name: item.name,
        symbol: item.symbol.toUpperCase(),
        image: item.small ?? item.thumb ?? "",
        rank: item.market_cap_rank ?? null,
        price: Number.isFinite(price) ? price : null,
        change24h: typeof change === "number" && Number.isFinite(change) ? change : null,
      };
    });
  } catch {
    return [];
  }
}
