import "server-only";

import { SITE_URL } from "@/lib/brand";
import type { BriefSource } from "@/lib/day-brief-types";
import type { RecordFact } from "@/lib/ledger/ask-record";
import type { Candle } from "@/lib/liquidation-map";
import { computeTechnicals, marketAssetsInQuestion, technicalsText, type MarketAsset } from "@/lib/ask-technicals";

// ============================================================================
// ASK — market data the site already shows, as citable facts.
//
// "Is BTC a buy here?" used to get "the headlines don't say", although the
// site shows prices, the trending coins, the Bearometer and the trader's
// public positions. When a question is about crypto or markets, these are
// added to the Ask box context as numbered facts. The model describes what
// the data shows and gives no buy or sell advice. Every source has a short
// time budget, so an answer never waits on a slow upstream.
//
// Indices, commodities, stocks and majors named in the question (S&P 500,
// Nasdaq, gold, oil, the xyz stock perps, BTC…) also get technicals worked
// out in code from Hyperliquid's public candles (lib/ask-technicals.ts),
// plus the newest row from our own signals table when it is fresh.
// ============================================================================

const BUDGET_MS = 3_500;
const MAX_COINS = 4;

function withinBudget<T>(p: Promise<T>): Promise<T | null> {
  return Promise.race([
    p.catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), BUDGET_MS)),
  ]);
}

const MARKET_WORDS =
  /\b(btc|bitcoin|eth|ether|ethereum|sol|solana|crypto|cryptocurrenc(?:y|ies)|coins?|tokens?|altcoins?|memecoins?|defi|stablecoins?|markets?|stocks?|shares|equities|tickers?|prices?|trading|trader|traders|hyperliquid|bull(?:ish)?|bear(?:ish)?|bearometer|buy|sell|portfolio|invest(?:ing|ment)?|fear (?:and|&) greed|nasdaq|ftse|s&p|dow jones|gold|oil price|outlook|resistance|support levels?|rsi|moving averages?|indices)\b/i;
const CASHTAG = /(^|\s)\$[a-z]{2,10}\b/i;

/** True when the question is about crypto, markets or a ticker. */
export function isMarketQuestion(question: string): boolean {
  return MARKET_WORDS.test(question) || CASHTAG.test(question) || marketAssetsInQuestion(question).length > 0;
}

function site(path: string, title: string, date: string): BriefSource {
  return { title, source: "pooter world", link: `${SITE_URL}${path}`, pubDate: date, origin: "pooter world" };
}

function usd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "unknown";
  if (Math.abs(n) >= 1e12) return `$${(n / 1e12).toFixed(2)}tn`;
  if (Math.abs(n) >= 1e9) return `$${(n / 1e9).toFixed(1)}bn`;
  if (Math.abs(n) >= 1) return `$${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
  return `$${n.toPrecision(3)}`;
}

function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "n/a";
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

/** Coins named in the question (by ticker or name); BTC and ETH when none is. */
export function coinsInQuestion<T extends { symbol: string; name: string }>(question: string, coins: T[]): T[] {
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9$ ]+/g, " ")} `;
  const named = coins.filter((c) => {
    const sym = c.symbol.toLowerCase();
    const name = c.name.toLowerCase();
    return (sym.length >= 3 && (q.includes(` ${sym} `) || q.includes(` $${sym} `))) || (name.length >= 4 && q.includes(` ${name} `));
  });
  if (named.length > 0) return named.slice(0, MAX_COINS);
  return coins.filter((c) => ["btc", "eth"].includes(c.symbol.toLowerCase()));
}

async function coinFacts(question: string): Promise<RecordFact[]> {
  const { getCoins, getTrendingCoins } = await import("@/lib/coins");
  const [payload, trending] = await Promise.all([withinBudget(getCoins()), withinBudget(getTrendingCoins(6))]);
  const facts: RecordFact[] = [];
  const when = payload?.updatedAt ?? new Date().toISOString();
  const src = site("/coins", "Coin tracker", when);

  for (const c of coinsInQuestion(question, payload?.coins ?? [])) {
    const fromAth =
      c.ath_change_percentage != null && c.ath != null
        ? ` ${Math.abs(c.ath_change_percentage).toFixed(1)}% below its all-time high of ${usd(c.ath)}${c.ath_date ? ` (${c.ath_date.slice(0, 10)})` : ""}.`
        : "";
    facts.push({
      text:
        `${c.symbol.toUpperCase()} (${c.name}) price ${usd(c.current_price)}: ${pct(c.price_change_percentage_24h_in_currency)} over 24 hours, ` +
        `${pct(c.price_change_percentage_7d_in_currency)} over 7 days; 24h range ${usd(c.low_24h)} to ${usd(c.high_24h)}; ` +
        `market-cap rank ${c.market_cap_rank ?? "n/a"}.${fromAth}`,
      source: src,
    });
  }

  const g = payload?.global;
  if (g) {
    facts.push({
      text:
        `Whole crypto market: total value ${usd(g.total_market_cap_usd)} (${pct(g.market_cap_change_24h)} over 24 hours); ` +
        `bitcoin is ${g.btc_dominance?.toFixed(1) ?? "n/a"}% of it, ether ${g.eth_dominance?.toFixed(1) ?? "n/a"}%.`,
      source: src,
    });
  }

  if (trending && trending.length > 0) {
    const list = trending
      .map((t) => `${t.name} (${t.symbol.toUpperCase()}${t.change24h != null ? `, ${pct(t.change24h)} 24h` : ""})`)
      .join(", ");
    facts.push({
      text: `Most-searched coins on CoinGecko in the last 24 hours, as shown on pooter world: ${list}. Trending means searched, not recommended.`,
      source: src,
    });
  }
  return facts;
}

async function fearGreedFact(): Promise<RecordFact[]> {
  const { fetchFearGreedSignal } = await import("@/lib/trading/market-signals");
  const signal = await withinBudget(fetchFearGreedSignal());
  const m = signal?.reasons[0]?.match(/(\d+)\/100 \(([^)]+)\)/);
  if (!m || m[2] === "unknown") return [];
  return [
    {
      text: `Crypto Fear & Greed index (alternative.me): ${m[1]}/100, "${m[2]}". A gauge of retail sentiment that lags price; our trader does not use it.`,
      source: site("/markets", "Markets", new Date().toISOString()),
    },
  ];
}

async function bearometerFact(): Promise<RecordFact[]> {
  const { getGlobalSupplySnapshot } = await import("@/lib/bearometer/global-supply");
  const snap = await withinBudget(getGlobalSupplySnapshot());
  if (!snap || snap.regions.length === 0) return [];
  const regions = snap.regions
    .filter((r) => r.scoredCount > 0)
    .map((r) => `${r.region.label} ${r.label.toLowerCase()}`)
    .join(", ");
  if (!regions) return [];
  return [
    {
      text: `Bearometer (pooter world's supply-chain strain gauge, from shipping, trade and price data): ${regions}.`,
      source: site("/bearometer", "Bearometer", snap.generatedAt),
    },
  ];
}

async function traderFact(): Promise<RecordFact[]> {
  const [{ getTraderConfig }, hl, { isAddress }] = await Promise.all([
    import("@/lib/trading/config"),
    import("@/lib/trading/hyperliquid"),
    import("viem"),
  ]);
  const config = getTraderConfig();
  const envWallet = process.env.TRADER_WALLET ?? process.env.HYPERLIQUID_ACCOUNT_ADDRESS;
  const fallback = envWallet && isAddress(envWallet) ? envWallet : null;
  const wallet = config.hyperliquid.accountAddress ?? fallback;
  if (!wallet) return [];
  const positions = await withinBudget(hl.fetchHyperliquidLivePositions(config, wallet as `0x${string}`));
  if (positions === null) return [];
  const src = site("/markets", "pooter trader (public positions)", new Date().toISOString());
  if (positions.length === 0) {
    return [{ text: "pooter world's automated trader (public, on Hyperliquid) has no open positions right now.", source: src }];
  }
  const list = positions
    .slice(0, 6)
    .map(
      (p) =>
        `${p.symbol} ${p.isShort ? "short" : "long"}${p.leverage ? ` at ${p.leverage}x` : ""} from ${usd(p.entryPriceUsd)} ` +
        `(unrealised ${p.unrealizedPnlUsd >= 0 ? "+" : "-"}${usd(Math.abs(p.unrealizedPnlUsd))})`,
    )
    .join("; ");
  return [
    {
      text: `pooter world's automated trader (public, on Hyperliquid) currently holds: ${list}. It is an experiment, not a recommendation.`,
      source: src,
    },
  ];
}

// ── Technicals from Hyperliquid candles ─────────────────────────────────

const HL_INFO = "https://api.hyperliquid.xyz/info";
const DAY_MS = 86_400_000;

async function hlCandles(coin: string, interval: "1d" | "4h", lookbackMs: number): Promise<Candle[]> {
  const now = Date.now();
  const res = await fetch(HL_INFO, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval, startTime: now - lookbackMs, endTime: now } }),
    signal: AbortSignal.timeout(BUDGET_MS),
  });
  if (!res.ok) throw new Error(`Hyperliquid candles ${coin} ${res.status}`);
  const raw = (await res.json()) as Array<Record<string, string | number>> | null;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((k) => ({ t: Number(k.t), o: Number(k.o), h: Number(k.h), l: Number(k.l), c: Number(k.c), v: Number(k.v) }))
    .filter((k) => k.c > 0 && k.h > 0 && k.l > 0);
}

async function technicalsFact(asset: MarketAsset): Promise<RecordFact[]> {
  for (const coin of asset.hl) {
    // 220 daily candles cover the 200-day average; 60 days of 4h for swings.
    // An unknown name (oil's xyz ticker is not confirmed) errors or comes
    // back empty: try the next one.
    const [daily, h4] = await Promise.all([
      hlCandles(coin, "1d", 220 * DAY_MS).catch(() => [] as Candle[]),
      hlCandles(coin, "4h", 60 * DAY_MS).catch(() => [] as Candle[]),
    ]);
    const t = daily.length >= 2 ? computeTechnicals(daily, h4) : null;
    if (!t) continue;
    return [
      {
        text: technicalsText(asset.label, t),
        source: site("/markets", `${asset.label} on Hyperliquid (${coin})`, new Date().toISOString()),
      },
    ];
  }
  return [];
}

/** The newest fresh row (last 24h) from our signals table with levels or a claim. */
async function signalFact(asset: MarketAsset): Promise<RecordFact[]> {
  if (!process.env.DATABASE_URL) return [];
  const { getRecentSignalsForSymbols } = await import("@/lib/db/signals");
  const rows = await getRecentSignalsForSymbols(asset.signals, 24);
  const row = rows.find((r) => r.support_levels?.length || r.resistance_levels?.length) ?? rows[0];
  if (!row) return [];
  const levels = (xs: number[] | null | undefined) =>
    xs && xs.length ? xs.slice(0, 3).map((n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 })).join(", ") : null;
  const support = levels(row.support_levels);
  const resistance = levels(row.resistance_levels);
  const produced = new Date(row.produced_at).toISOString();
  return [
    {
      text:
        `pooter world signal desk on ${asset.label} (${row.produced_by}, ${produced.slice(0, 16).replace("T", " ")} UTC): ` +
        `${row.direction}, strength ${Number(row.strength).toFixed(2)}` +
        `${support ? `; support ${support}` : ""}${resistance ? `; resistance ${resistance}` : ""}` +
        `${row.regime ? `; regime ${row.regime}` : ""}${row.claim ? `; "${row.claim.slice(0, 200)}"` : ""}.`,
      source: site("/signals", "Signals", produced),
    },
  ];
}

async function assetFacts(question: string): Promise<RecordFact[]> {
  const assets = marketAssetsInQuestion(question);
  const parts = await Promise.all(
    assets.flatMap((a) => [
      withinBudget(technicalsFact(a)).then((f) => f ?? []),
      withinBudget(signalFact(a)).then((f) => f ?? []),
    ]),
  );
  return parts.flat();
}

/** Market facts for a market question. Never throws; missing parts are skipped. */
export async function loadMarketFacts(question: string): Promise<RecordFact[]> {
  const parts = await Promise.all(
    [assetFacts(question), coinFacts(question), fearGreedFact(), bearometerFact(), traderFact()].map((p) =>
      p.catch((error) => {
        console.warn("[ask-markets] skipped a source:", error instanceof Error ? error.message : error);
        return [] as RecordFact[];
      }),
    ),
  );
  return parts.flat();
}
