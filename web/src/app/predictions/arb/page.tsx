import { withBrand, BRAND_NAME } from "@/lib/brand";

export const metadata = {
  title: withBrand("Polymarket Arbitrage"),
  description: "Live Polymarket arbitrage opportunities detected by Polypooter — risk-free spreads across binary and multi-outcome prediction markets.",
};

export const revalidate = 120; // 2 min ISR

/* ── Types ── */

interface ArbMarketLeg {
  marketId: string;
  question: string;
  tokenId: string;
  side: "YES" | "NO";
  bestAsk: number;
  availableSize: number;
}

interface ArbOpportunity {
  id: string;
  strategy: "completeness" | "multi-outcome" | "stale-odds";
  eventTitle: string;
  markets: ArbMarketLeg[];
  totalCost: number;
  guaranteedReturn: number;
  spreadPct: number;
  netProfitPct: number;
  estimatedFeePct: number;
  liquidity: number;
  detectedAt: number;
}

interface ArbResponse {
  count: number;
  lastScanAt: string | null;
  opportunities: ArbOpportunity[];
}

interface ReportResponse {
  totalScans: number;
  totalOpportunitiesFound: number;
  lastScanAt: number | null;
  currentOpportunities: number;
  topOpportunities: ArbOpportunity[];
  summary: string;
}

/* ── Data fetch ── */

const API_BASE = process.env.POLYPOOTER_URL ?? "";

async function fetchOpportunities(): Promise<ArbResponse | null> {
  if (!API_BASE) return null;
  try {
    const res = await fetch(`${API_BASE.replace(/\/+$/, "")}/opportunities`, {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as ArbResponse;
  } catch {
    return null;
  }
}

async function fetchReport(): Promise<ReportResponse | null> {
  if (!API_BASE) return null;
  try {
    const res = await fetch(`${API_BASE.replace(/\/+$/, "")}/report`, {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as ReportResponse;
  } catch {
    return null;
  }
}

/* ── Helpers ── */

function strategyLabel(strategy: string): string {
  switch (strategy) {
    case "completeness": return "Binary";
    case "multi-outcome": return "Multi";
    case "stale-odds": return "Stale";
    default: return strategy;
  }
}

function formatPct(pct: number): string {
  return `${(pct * 100).toFixed(2)}%`;
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

/* ── Page ── */

export default async function PolymarketArbPage() {
  const [data, report] = await Promise.all([
    fetchOpportunities(),
    fetchReport(),
  ]);

  const opportunities = data?.opportunities ?? [];
  const lastScan = data?.lastScanAt ? new Date(data.lastScanAt) : null;
  const totalScans = report?.totalScans ?? 0;
  const totalFound = report?.totalOpportunitiesFound ?? 0;
  const bestSpread = opportunities.length > 0
    ? Math.max(...opportunities.map((o) => o.netProfitPct))
    : 0;

  const stats: [string, string][] = [
    ["Live Opportunities", String(opportunities.length)],
    ["Best Spread", bestSpread > 0 ? formatPct(bestSpread) : "—"],
    ["Total Scans", String(totalScans)],
    ["Last Scan", lastScan ? timeAgo(lastScan.getTime()) : "—"],
  ];

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      {/* Masthead: title + dek, no rule */}
      <div className="mb-5">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          Polymarket Arbitrage Scanner
        </h1>
        <p className="mt-1 text-sm leading-normal text-[var(--ink-light)]">
          Risk-free prediction market spreads detected by Polypooter &mdash; buying all
          outcomes for less than the guaranteed $1.00 payout.
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--ink-faint)]">
          <span>Polymarket CLOB</span>
          <span>&middot;</span>
          <span>Binary + Multi-Outcome</span>
          <span>&middot;</span>
          <span>2% Resolution Fee</span>
        </div>
      </div>

      {/* Scanner status — hidden when the scanner isn't connected (all blanks) */}
      {data && (
        <section aria-label="Scanner Status" className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stats.map(([label, value]) => (
            <div key={label} className="card card-pad">
              <p className="text-[12px] text-[var(--ink-faint)]">{label}</p>
              <p className="mt-0.5 font-mono text-[22px] leading-tight text-[var(--ink)] @[12rem]:text-[28px]">{value}</p>
            </div>
          ))}
        </section>
      )}

      {/* Opportunities Table */}
      {!data ? (
        <div className="card card-pad py-12 text-center">
          <p className="font-mono text-xs text-[var(--ink-faint)]">
            Polypooter service not connected. Configure POLYPOOTER_URL to enable.
          </p>
        </div>
      ) : opportunities.length === 0 ? (
        <div className="card card-pad py-12 text-center">
          <p className="font-body-serif text-sm text-[var(--ink-light)]">
            No arbitrage opportunities detected in the current scan.
          </p>
          <p className="mt-2 text-[12px] text-[var(--ink-faint)]">
            Markets are scanned every 5 minutes. Opportunities are fleeting — spreads
            close quickly once detected.
          </p>
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[420px] border-collapse text-sm">
            <thead className="text-left text-[12px] text-[var(--ink-faint)]">
              <tr>
                <th scope="col" className="px-3 py-2.5 font-medium">Event</th>
                <th scope="col" className="hidden px-2 py-2.5 text-center font-medium @xl:table-cell">Type</th>
                <th scope="col" className="hidden px-2 py-2.5 text-right font-medium @lg:table-cell">Cost</th>
                <th scope="col" className="hidden px-2 py-2.5 text-right font-medium @2xl:table-cell">Spread</th>
                <th scope="col" className="px-2 py-2.5 text-right font-medium">Net Profit</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Liq.</th>
              </tr>
            </thead>
            <tbody>
              {opportunities.map((opp) => (
                <tr key={opp.id} className="transition-colors hover:bg-[var(--paper-tint)]">
                  {/* Event title + legs */}
                  <td className="max-w-0 px-3 py-2.5 @xl:w-[45%]">
                    <div className="truncate text-[13px] font-bold text-[var(--ink)]">
                      {opp.eventTitle}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {opp.markets.map((leg) => (
                        <span
                          key={leg.tokenId}
                          className="inline-block rounded-full bg-[var(--paper-tint)] px-2 py-0.5 font-mono text-[10px] text-[var(--ink-faint)]"
                        >
                          {leg.side} @ ${leg.bestAsk.toFixed(3)}
                        </span>
                      ))}
                    </div>
                  </td>

                  {/* Strategy type — plain text */}
                  <td className="hidden px-2 py-2.5 text-center text-[12px] text-[var(--ink-light)] @xl:table-cell">
                    {strategyLabel(opp.strategy)}
                  </td>

                  {/* Cost */}
                  <td className="hidden px-2 py-2.5 text-right font-mono text-[12px] text-[var(--ink)] @lg:table-cell">
                    ${opp.totalCost.toFixed(4)}
                  </td>

                  {/* Spread */}
                  <td className="hidden px-2 py-2.5 text-right font-mono text-[12px] text-[var(--ink-light)] @2xl:table-cell">
                    {formatPct(opp.spreadPct)}
                  </td>

                  {/* Net Profit */}
                  <td className="px-2 py-2.5 text-right font-mono text-[13px] font-bold text-[var(--ink)]">
                    {formatPct(opp.netProfitPct)}
                  </td>

                  {/* Liquidity */}
                  <td className="px-3 py-2.5 text-right font-mono text-[12px] text-[var(--ink-faint)]">
                    ${opp.liquidity >= 1000 ? `${(opp.liquidity / 1000).toFixed(0)}k` : opp.liquidity.toFixed(0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* How it works */}
      <div className="card card-pad mt-6">
        <h2 className="news-label mb-2 text-[17px] text-[var(--ink)]">
          How It Works
        </h2>
        <div className="space-y-2 text-[13px] leading-relaxed text-[var(--ink-light)]">
          <p>
            <strong className="text-[var(--ink)]">Binary Arb:</strong> In a YES/NO market,
            outcomes are mutually exclusive. If bestAsk(YES) + bestAsk(NO) &lt; $1.00,
            buying both guarantees profit at resolution. After 2% resolution fee, any
            remaining spread is risk-free.
          </p>
          <p>
            <strong className="text-[var(--ink)]">Multi-Outcome Arb:</strong> Events with 3+
            outcomes (e.g., &ldquo;Who wins?&rdquo;). If the sum of cheapest YES prices across all
            outcomes &lt; $1.00, buying all YES tokens guarantees exactly one pays out.
          </p>
          <p>
            <strong className="text-[var(--ink)]">Scanner:</strong> Polypooter scans every 5
            minutes. Opportunities are ephemeral — spreads close quickly as market makers
            rebalance. This page shows the latest snapshot.
          </p>
        </div>
      </div>

      {/* Footer */}
      <footer className="mt-6 text-center">
        <p className="text-[11px] text-[var(--ink-faint)]">
          Polypooter v0.1.0 &bull; {BRAND_NAME} &bull; scanning polymarket every 5 min
        </p>
      </footer>
    </div>
  );
}
