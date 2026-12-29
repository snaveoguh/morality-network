"use client";

import { useEffect, useState, useCallback, useMemo, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { createReconnectingEventSource } from "@/lib/sse";

const EquityCurve = dynamic(() => import("@/components/pipe/EquityCurve"), { ssr: false });
const NewsGlobe = dynamic(() => import("@/components/pipe/NewsGlobe"), { ssr: false });

// ─── Types ───────────────────────────────────────────────────────────────────

interface FeedItem {
  title: string;
  link: string;
  source: string;
  pubDate: string;
  category?: string;
}

interface AgentSnapshot {
  id: string;
  name: string;
  description: string;
  status: string;
  lastActivityAt: number | null;
  stats: Record<string, number>;
  errors: string[];
  remote?: boolean;
}

interface SwarmCluster {
  canonicalClaim: string;
  itemCount: number;
  tags: string[];
  sources: string[];
  latestPubDate: string;
  contradictionFlags: { claim: string; counter: string }[];
}

interface TradingSignal {
  symbol: string;
  direction: "bullish" | "bearish";
  score: number;
  observations: number;
  supportingClaims: string[];
}

interface ClosedPosition {
  realizedPnlUsd?: number | null;
  pnlUsd?: number;
  position: {
    id: string;
    symbol?: string;
    marketSymbol?: string;
    direction: "long" | "short";
    entryPrice: number;
    exitPrice: number;
    pnlUsd?: number;
    closedAt: number;
    leverage: number;
  };
}

/**
 * Open-position row. The metrics API serves engine report rows
 * ({ position: {...}, unrealizedPnlUsd }); the raw-HL fields are kept
 * optional for backwards compatibility.
 */
interface OpenPosition {
  position?: {
    marketSymbol?: string;
    symbol?: string;
    direction?: "long" | "short";
    leverage?: number;
    entryPriceUsd?: number;
    entryNotionalUsd?: number;
  };
  unrealizedPnlUsd?: number;
  coin?: string;
  szi?: string;
  entryPx?: string;
  positionValue?: string;
  unrealizedPnl?: string;
  leverage?: { type: string; value: number };
}

interface BusEvent {
  id: string;
  from: string;
  topic: string;
  payload: unknown;
  timestamp: number;
}

interface DeliberationArg {
  persona: string;
  position: "LONG" | "SHORT" | "HOLD";
  conviction: number;
  thesis: string;
  dataPoints: string[];
  counterToPersona: string | null;
  vulnerabilities: string[];
}

interface DeliberationData {
  id: string;
  symbol: string;
  price: number;
  timestamp: number;
  arguments: DeliberationArg[];
  winningThesis: {
    position: "LONG" | "SHORT" | "HOLD";
    argumentQuality: number;
    summary: string;
    keyContention: string;
  };
  falsifiableAt?: string;
}

interface PerfData {
  timestamp: number;
  accountValueUsd: number | null;
  openPositionCount: number;
  metrics?: {
    totalTrades?: number;
    winRate?: number;
    sharpeRatio?: number;
    realizedPnlUsd?: number;
  };
}

interface MetricsData {
  performance?: {
    timestamp: number;
    accountValueUsd: number;
    open: OpenPosition[];
    closed: ClosedPosition[];
    totals: {
      openPositions: number;
      closedPositions: number;
      unrealizedPnlUsd: number;
      realizedPnlUsd: number;
      grossPnlUsd: number;
      winRate: number;
      avgWinUsd: number;
      avgLossUsd: number;
    };
    dryRun: boolean;
  };
}

// ─── Pipe Page ───────────────────────────────────────────────────────────────

export default function PipePage() {
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [agents, setAgents] = useState<AgentSnapshot[]>([]);
  const [clusters, setClusters] = useState<SwarmCluster[]>([]);
  const [signals, setSignals] = useState<TradingSignal[]>([]);
  const [openPositions, setOpenPositions] = useState<OpenPosition[]>([]);
  const [closedPositions, setClosedPositions] = useState<ClosedPosition[]>([]);
  const [events, setEvents] = useState<BusEvent[]>([]);
  const [deliberations, setDeliberations] = useState<DeliberationData[]>([]);
  const [perf, setPerf] = useState<PerfData | null>(null);
  const [metrics, setMetrics] = useState<MetricsData["performance"] | null>(null);
  const [lastUpdate, setLastUpdate] = useState(() => Date.now());

  // Equity curve data points — accumulate over time
  const [equityHistory, setEquityHistory] = useState<{ time: number; value: number }[]>([]);

  const refresh = useCallback(async () => {
    const [feedRes, agentRes, swarmRes, signalRes, metricsRes, deliberationRes] =
      await Promise.allSettled([
        fetch("/api/feed?limit=30").then((r) => r.json()),
        fetch("/api/agents").then((r) => r.json()),
        fetch("/api/agents/swarm").then((r) => r.json()),
        fetch("/api/trading/signals").then((r) => r.json()),
        // metrics-v2: Postgres rows reconciled against Hyperliquid close fills —
        // the same source /operator/trading uses. Figures for the operator only.
        fetch("/api/trading/metrics-v2").then((r) => r.json()),
        fetch("/api/trading/deliberation/latest").then((r) => r.json()),
      ]);

    if (feedRes.status === "fulfilled") setFeed(feedRes.value.items?.slice(0, 30) ?? []);
    if (agentRes.status === "fulfilled") setAgents(agentRes.value.agents ?? []);
    if (swarmRes.status === "fulfilled") setClusters(swarmRes.value.clusters?.slice(0, 15) ?? []);
    if (signalRes.status === "fulfilled") setSignals(signalRes.value.signals?.slice(0, 15) ?? []);
    if (deliberationRes.status === "fulfilled") setDeliberations(deliberationRes.value.data ?? []);
    if (metricsRes.status === "fulfilled" && metricsRes.value.restricted) {
      // The bot's account is operator only; everyone else gets the feed,
      // signals and agents without it.
      setMetrics(null);
      setPerf(null);
      setOpenPositions([]);
      setClosedPositions([]);
      setEquityHistory([]);
    } else if (metricsRes.status === "fulfilled") {
      const payload = metricsRes.value;
      // Guard against error payloads ({error: "..."} mid-deploy / backend down):
      // only accept an object that actually looks like a performance report.
      const candidate = payload.performance ?? payload;
      const m = candidate && typeof candidate === "object" && candidate.totals ? candidate : null;
      if (m) {
        setMetrics(m);
        setPerf({ timestamp: m.timestamp ?? Date.now(), accountValueUsd: m.accountValueUsd ?? null, openPositionCount: m.open?.length ?? m.totals?.openPositions ?? 0 });
        setOpenPositions(m.open ?? []);
        setClosedPositions(m.closed?.slice(0, 20) ?? []);

        // Add live account value to equity history
        const val = m.accountValueUsd;
        if (typeof val === "number" && val > 0) {
          setEquityHistory((prev) => {
            const next = [...prev, { time: Date.now(), value: val }];
            return next.slice(-200);
          });
        }

        // Build equity curve from closed trades on first load
        if (m.closed?.length > 0 && equityHistory.length === 0) {
          let cumPnl = 0;
          const history = m.closed
            .filter((c: ClosedPosition) => (c.position?.closedAt ?? 0) > 0)
            .sort((a: ClosedPosition, b: ClosedPosition) => (a.position?.closedAt ?? 0) - (b.position?.closedAt ?? 0))
            .map((c: ClosedPosition) => {
              cumPnl += c.realizedPnlUsd ?? c.pnlUsd ?? c.position?.pnlUsd ?? 0;
              return { time: c.position?.closedAt ?? 0, value: cumPnl };
            });
          if (history.length > 0) setEquityHistory(history);
        }
      }
    }
    setLastUpdate(Date.now());
  }, [equityHistory.length]);

  // SSE for real-time agent events — auto-reconnects with backoff
  useEffect(() => {
    const stream = createReconnectingEventSource("/api/agents/events/stream", {
      onMessage: (e) => {
        try {
          const data = JSON.parse(e.data);
          if (data.type === "event" && data.event) {
            setEvents((prev) => [data.event, ...prev].slice(0, 50));
          }
        } catch {
          /* ignore */
        }
      },
    });
    return () => stream.close();
  }, []);

  // Poll every 15s
  useEffect(() => {
    const first = setTimeout(refresh, 0);
    const interval = setInterval(refresh, 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, [refresh]);

  // Derived metrics
  const totalPnl = metrics?.totals?.realizedPnlUsd ?? 0;
  const totalTrades = metrics?.totals?.closedPositions ?? 0;
  // metrics-v2 totals carry no winRate — derive it from the closed rows we have.
  const closedWithPnl = closedPositions.filter((c) => typeof c.realizedPnlUsd === "number");
  const derivedWinRate = closedWithPnl.length > 0
    ? closedWithPnl.filter((c) => (c.realizedPnlUsd ?? 0) > 0).length / closedWithPnl.length
    : 0;
  const winRate = metrics?.totals?.winRate ?? derivedWinRate;
  const openCount = openPositions.length;
  const unrealizedPnl = metrics?.totals?.unrealizedPnlUsd ?? 0;
  const accountValue = perf?.accountValueUsd ?? metrics?.accountValueUsd ?? 0;
  const isLive = metrics ? !metrics.dryRun : false;

  // Extract unique source names for globe visualization
  const activeSources = useMemo(
    () => [...new Set(feed.map((f) => f.source).filter((s): s is string => typeof s === "string" && s.length > 0))],
    [feed],
  );

  return (
    <div className="min-h-screen">
      <div className="mx-auto max-w-[1600px] space-y-3 px-4 py-6">
        {/* ─── Header ─── */}
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <PulseIndicator />
              <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">Pipe</h1>
              {metrics && <span className="text-[12px] text-[var(--ink-faint)]">{isLive ? "Live" : "Dry Run"}</span>}
            </div>
            <p className="mt-1 text-sm leading-normal text-[var(--ink-light)]">
              Updated {new Date(lastUpdate).toLocaleTimeString()}
            </p>
          </div>
          <button
            type="button"
            onClick={refresh}
            className="ctl h-8 rounded-full px-3.5 text-[12px] text-[var(--ink-light)] transition-colors hover:text-[var(--ink)]"
          >
            Refresh
          </button>
        </header>

        {/* ─── Metric tiles ─── */}
        <div className={metrics ? "grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-7" : "grid grid-cols-3 gap-3"}>
          {metrics && (
            <>
              <MetricPill label="P&L" value={`${totalPnl >= 0 ? "+" : ""}$${totalPnl.toFixed(2)}`} />
              <MetricPill label="Trades" value={String(totalTrades)} />
              <MetricPill label="Win" value={`${(winRate * 100).toFixed(0)}%`} />
              <MetricPill label="Open" value={String(openCount)} />
            </>
          )}
          <MetricPill label="Agents" value={String(agents.length)} />
          <MetricPill label="Signals" value={String(signals.length)} />
          <MetricPill label="Feeds" value={String(feed.length)} />
        </div>

        {/* ─── Equity Curve + Globe ─── */}
        <div className={metrics ? "grid grid-cols-1 gap-3 lg:grid-cols-3" : ""}>
          {metrics && <section className="card card-pad lg:col-span-2">
            <div className="text-[12px] text-[var(--ink-faint)]">
              Net Equity · {isLive ? "Live Session" : "Paper"}
            </div>
            <div className="mt-1 font-mono text-[40px] font-bold leading-none text-[var(--ink)]">
              {totalPnl >= 0 ? "+" : ""}${totalPnl.toFixed(2)}
            </div>
            <div className="mt-1 text-[12px] text-[var(--ink-faint)]">
              {totalTrades} trades &middot; Account ${accountValue.toFixed(2)}
            </div>
            <div className="mt-3 h-[180px]">
              <EquityCurve data={equityHistory} />
            </div>
          </section>}

          <section className="card card-pad hidden lg:block">
            <h2 className="news-label text-[17px] text-[var(--ink)]">Source Activity</h2>
            <div className="mt-2 h-[220px]">
              <NewsGlobe activeSources={activeSources} />
            </div>
          </section>
        </div>

        {/* ─── 3-Column Dashboard ─── */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          {/* Column 1: Scan Log */}
          <section className="card">
            <PanelHeader title="Scan Log" subtitle={`${feed.length} items scanned`} />
            <div className="h-[calc(100vh-380px)] min-h-[320px] space-y-0.5 overflow-y-auto px-3 pb-3">
              {feed.map((item, i) => (
                <ScanLogEntry key={`${item.link}-${i}`} item={item} />
              ))}
              {feed.length === 0 && events.length === 0 && <EmptyState label="Scanning..." />}
              {events.length > 0 && (
                <>
                  <SubHead>Agent Bus</SubHead>
                  {events.slice(0, 15).map((ev) => (
                    <BusEventEntry key={ev.id} event={ev} />
                  ))}
                </>
              )}
            </div>
          </section>

          {/* Column 2: Signals + Narratives */}
          <section className="card">
            <PanelHeader title="Edge Scanner" subtitle={`${signals.length} signals / ${clusters.length} clusters`} />
            <div className="h-[calc(100vh-380px)] min-h-[320px] space-y-1 overflow-y-auto px-3 pb-3">
              {signals.map((sig, i) => (
                <SignalEntry key={`sig-${i}`} signal={sig} />
              ))}
              {deliberations.length > 0 && (
                <>
                  <SubHead>Council Deliberation</SubHead>
                  {deliberations.map((d) => (
                    <DeliberationCard key={d.id} deliberation={d} />
                  ))}
                </>
              )}
              {clusters.length > 0 && (
                <>
                  <SubHead>Emerging Narratives</SubHead>
                  {clusters.map((cluster, i) => (
                    <NarrativeEntry key={`cluster-${i}`} cluster={cluster} />
                  ))}
                </>
              )}
              {signals.length === 0 && clusters.length === 0 && (
                <EmptyState label="Scanning..." />
              )}
            </div>
          </section>

          {/* Column 3: Agents, plus the bot's positions for the operator */}
          <section className="card">
            {metrics ? (
              <PanelHeader title="Active Positions" subtitle={`${openCount} open / $${unrealizedPnl.toFixed(2)} P&L`} />
            ) : (
              <PanelHeader title="Agents" subtitle={`${agents.length} listed`} />
            )}
            <div className="h-[calc(100vh-380px)] min-h-[320px] space-y-1 overflow-y-auto px-3 pb-3">
              {openPositions.map((pos, i) => (
                <PositionEntry key={`open-${i}`} position={pos} />
              ))}
              {metrics && openPositions.length === 0 && (
                <div className="rounded-xl bg-[var(--paper-tint)] p-3 text-center text-[12px] text-[var(--ink-faint)]">
                  Flat — Awaiting Signal Consensus
                </div>
              )}

              {/* Closed trades */}
              {closedPositions.length > 0 && (
                <>
                  <SubHead>Recent Closed ({closedPositions.length})</SubHead>
                  {closedPositions.slice(0, 10).map((row, i) => (
                    <ClosedTradeEntry key={`closed-${i}`} trade={row} />
                  ))}
                </>
              )}

              {/* Agents strip */}
              {agents.length > 0 && (
                <>
                  {metrics && <SubHead>Agents ({agents.length})</SubHead>}
                  {agents.map((agent) => (
                    <AgentEntry key={agent.id} agent={agent} />
                  ))}
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

// ─── UI Components ───────────────────────────────────────────────────────────

function MetricPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="card px-3 py-2.5">
      <div className="text-[11px] text-[var(--ink-faint)]">{label}</div>
      <div className="mt-0.5 font-mono text-[20px] font-bold leading-tight text-[var(--ink)]">{value}</div>
    </div>
  );
}

function PulseIndicator() {
  return (
    <span className="relative flex h-2 w-2" aria-hidden>
      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--ink)] opacity-40" />
      <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--ink)]" />
    </span>
  );
}

function PanelHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-3 pb-2 pt-3">
      <h2 className="news-label text-[17px] text-[var(--ink)]">{title}</h2>
      <span className="text-[11px] text-[var(--ink-faint)]">{subtitle}</span>
    </div>
  );
}

function SubHead({ children }: { children: ReactNode }) {
  return <div className="pb-1 pt-4 text-[11px] font-medium text-[var(--ink-faint)]">{children}</div>;
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="flex h-16 items-center justify-center rounded-xl bg-[var(--paper-tint)]">
      <span className="text-[12px] text-[var(--ink-faint)]">{label}</span>
    </div>
  );
}

// ─── Scan Log Entries ────────────────────────────────────────────────────────

function ScanLogEntry({ item }: { item: FeedItem }) {
  const age = timeAgo(item.pubDate);
    return (
    <a href={item.link} target="_blank" rel="noopener noreferrer" className="-mx-1.5 flex items-start gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-[var(--paper-tint)]">
      <span className="mt-0.5 w-8 shrink-0 font-mono text-[9px] uppercase text-[var(--ink-faint)]">
        {(item.category ?? "news").slice(0, 4)}
      </span>
      <span className="min-w-0 flex-1 text-[12px] leading-snug text-[var(--ink)]">
        {item.title}
      </span>
      <span className="shrink-0 font-mono text-[10px] text-[var(--ink-faint)]">{age}</span>
    </a>
  );
}

function BusEventEntry({ event }: { event: BusEvent }) {
  return (
    <div className="flex items-center gap-2 py-0.5 font-mono text-[10px]">
      <span className="font-bold uppercase text-[var(--ink)]">{event.topic.slice(0, 12)}</span>
      <span className="text-[var(--ink-faint)]">{event.from}</span>
      <span className="ml-auto text-[var(--ink-faint)]">{timeAgo(new Date(event.timestamp).toISOString())}</span>
    </div>
  );
}

// ─── Signal Entries ──────────────────────────────────────────────────────────

function SignalEntry({ signal }: { signal: TradingSignal }) {
  const isBullish = signal.direction === "bullish";
  return (
    <div className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-[var(--paper-tint)]">
      <span className={`font-mono text-[11px] uppercase ${isBullish ? "font-bold text-[var(--ink)]" : "text-[var(--ink-light)]"}`}>
        {isBullish ? "LONG" : "SHRT"}
      </span>
      <span className="font-mono text-[13px] font-bold text-[var(--ink)]">{signal.symbol}</span>
      <div className="ml-auto flex items-center gap-2">
        <span className="font-mono text-[11px] text-[var(--ink-light)]">EV:{signal.score.toFixed(1)}%</span>
        <span className="font-mono text-[10px] text-[var(--ink-faint)]">{signal.observations} obs</span>
      </div>
    </div>
  );
}

function NarrativeEntry({ cluster }: { cluster: SwarmCluster }) {
  const hasConflict = cluster.contradictionFlags.length > 0;
  return (
    <div className="rounded-xl bg-[var(--paper-tint)] p-2.5">
      <div className="text-[12px] leading-snug text-[var(--ink)]">
        {cluster.canonicalClaim.slice(0, 120)}{cluster.canonicalClaim.length > 120 ? "..." : ""}
      </div>
      <div className="mt-0.5 flex items-center gap-2">
        <span className="font-mono text-[10px] text-[var(--ink-faint)]">{cluster.itemCount}x</span>
        {hasConflict && <span className="font-mono text-[10px] font-bold text-[var(--ink-light)]">CONTESTED</span>}
        {cluster.tags.slice(0, 2).map((t) => (
          <span key={t} className="text-[10px] text-[var(--ink-faint)]">#{t}</span>
        ))}
      </div>
    </div>
  );
}

// ─── Deliberation Card ──────────────────────────────────────────────────────

function DeliberationCard({ deliberation: d }: { deliberation: DeliberationData }) {
  const [expanded, setExpanded] = useState(false);
  const qualityPct = Math.round(d.winningThesis.argumentQuality * 100);

  return (
    <div className="rounded-xl bg-[var(--paper-tint)] p-2.5">
      {/* Header row */}
      <div className="flex items-center gap-2">
        <span className="font-mono text-[13px] font-bold text-[var(--ink)]">{d.symbol}</span>
        <span className="font-mono text-[11px] font-bold uppercase text-[var(--ink-light)]">
          {d.winningThesis.position}
        </span>
        <span className="font-mono text-[10px] text-[var(--ink-faint)]">${d.price.toFixed(2)}</span>
        <div className="ml-auto flex items-center gap-1">
          <span className="font-mono text-[10px] text-[var(--ink-faint)]">Q:{qualityPct}%</span>
          {/* Quality bar */}
          <div className="h-1 w-12 overflow-hidden rounded-full bg-[var(--paper-dark)]">
            <div
              className="h-full rounded-full bg-[var(--ink)] transition-all"
              style={{ width: `${qualityPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Key contention */}
      {d.winningThesis.keyContention && (
        <div className="mt-1 text-[11px] leading-snug text-[var(--ink-light)]">
          {d.winningThesis.keyContention.slice(0, 140)}
        </div>
      )}

      {/* Expand/collapse */}
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="ctl mt-2 h-7 rounded-full px-3 text-[11px] text-[var(--ink-light)] transition-colors hover:text-[var(--ink)]"
      >
        {expanded ? "Collapse" : `${d.arguments.length} Arguments`}
      </button>

      {/* Expanded arguments */}
      {expanded && (
        <div className="mt-1 space-y-1.5">
          {d.arguments.map((arg, i) => {
            return (
              <div key={i} className="rounded-lg bg-[var(--surface)] p-2">
                <div className="flex items-center gap-1">
                  <span className="font-mono text-[11px] font-bold uppercase text-[var(--ink)]">
                    {arg.persona.split(" ")[0]}
                  </span>
                  <span className="font-mono text-[11px] font-bold uppercase text-[var(--ink-light)]">
                    {arg.position}
                  </span>
                  <span className="font-mono text-[10px] text-[var(--ink-faint)]">{arg.conviction}%</span>
                  {arg.counterToPersona && (
                    <span className="font-mono text-[10px] text-[var(--ink-faint)]">
                      vs {arg.counterToPersona.split(" ")[0]}
                    </span>
                  )}
                </div>
                <div className="font-mono text-[11px] mt-0.5 leading-snug text-[var(--ink)]">
                  {arg.thesis}
                </div>
                {arg.dataPoints.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-0.5">
                    {arg.dataPoints.slice(0, 5).map((dp, j) => (
                      <span key={j} className="rounded-full bg-[var(--paper-tint)] px-1.5 py-px font-mono text-[10px] text-[var(--ink-faint)]">
                        {dp}
                      </span>
                    ))}
                  </div>
                )}
                {arg.vulnerabilities.length > 0 && (
                  <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-light)]">
                    Falsifiable: {arg.vulnerabilities[0]}
                  </div>
                )}
              </div>
            );
          })}

          {/* Winning summary */}
          {d.winningThesis.summary && (
            <div className="pt-1 mt-1">
              <div className="font-mono text-[11px] font-bold uppercase text-[var(--ink-faint)]">Verdict</div>
              <div className="font-mono text-[11px] leading-tight text-[var(--ink)]">
                {d.winningThesis.summary}
              </div>
            </div>
          )}

          {/* Falsifiable countdown */}
          {d.falsifiableAt && (
            <div className="font-mono text-[10px] text-[var(--ink-faint)]">
              Check at: {new Date(d.falsifiableAt).toLocaleString()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Position Entries ────────────────────────────────────────────────────────

function PositionEntry({ position }: { position: OpenPosition }) {
  // Engine report rows nest the position; raw-HL rows are flat. Support both.
  const p = position.position ?? {};
  const pnlRaw = position.unrealizedPnlUsd ?? parseFloat(position.unrealizedPnl ?? "");
  const pnl = Number.isFinite(pnlRaw) ? pnlRaw : 0;
  const isProfit = pnl >= 0;
  const isLong = p.direction ? p.direction !== "short" : parseFloat(position.szi ?? "0") > 0;
  const symbol = p.marketSymbol ?? p.symbol ?? position.coin ?? "?";
  const levRaw = p.leverage ?? position.leverage;
  const lev = typeof levRaw === "number" ? levRaw : levRaw?.value;
  return (
    <div className="flex items-center gap-2 rounded-xl bg-[var(--paper-tint)] p-2.5">
      <span className="font-mono text-[13px] font-bold text-[var(--ink)]">{symbol}</span>
      <span className="font-mono text-[10px] font-bold uppercase text-[var(--ink-light)]">
        {isLong ? "Long" : "Short"}{lev ? ` ${lev}x` : ""}
      </span>
      <span className={`ml-auto font-mono text-[13px] font-bold ${isProfit ? "text-[var(--ink)]" : "text-[var(--ink-light)]"}`}>
        {isProfit ? "+" : ""}${pnl.toFixed(2)}
      </span>
    </div>
  );
}

function ClosedTradeEntry({ trade }: { trade: ClosedPosition }) {
  const p = trade.position ?? {};
  const pnl = trade.realizedPnlUsd ?? trade.pnlUsd ?? p.pnlUsd ?? 0;
  const isWin = pnl >= 0;
  const symbol = p.symbol ?? p.marketSymbol ?? "?";
  return (
    <div className="flex items-center gap-2 rounded-lg px-1.5 py-1 font-mono text-[11px] hover:bg-[var(--paper-tint)]">
      <span className={`font-bold uppercase ${isWin ? "text-[var(--ink)]" : "text-[var(--ink-faint)]"}`}>
        {isWin ? "W" : "L"}
      </span>
      <span className="text-[var(--ink)]">{symbol}</span>
      <span className="text-[var(--ink-faint)]">{p.direction ?? "?"} {p.leverage ?? "?"}x</span>
      <span className={`ml-auto font-bold ${isWin ? "text-[var(--ink)]" : "text-[var(--ink-light)]"}`}>
        {isWin ? "+" : ""}${pnl.toFixed(2)}
      </span>
    </div>
  );
}

function AgentEntry({ agent }: { agent: AgentSnapshot }) {
  const isOk = agent.status === "running";
  return (
    <div className="flex items-center gap-2 rounded-lg px-1.5 py-1 font-mono text-[11px] hover:bg-[var(--paper-tint)]">
      <span aria-label={isOk ? "running" : agent.status} className="text-[var(--ink)]">{isOk ? "●" : "○"}</span>
      <span className="font-bold uppercase text-[var(--ink)]">{agent.name}</span>
      {agent.remote && <span className="text-[var(--ink-faint)]">remote</span>}
      {agent.errors.length > 0 && <span className="ml-auto text-[var(--ink-light)]">{agent.errors[0].slice(0, 30)}</span>}
    </div>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function timeAgo(dateStr: string): string {
  const ms = Date.now() - new Date(dateStr).getTime();
  if (ms < 0 || !Number.isFinite(ms)) return "now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}
