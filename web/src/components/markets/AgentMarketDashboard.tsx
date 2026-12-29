"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { formatEther } from "viem";
import { formatHeld, formatOpenedUtc } from "@/lib/trading/hold-time";

interface EntryRationale {
  signalSymbol?: string;
  signalDirection?: string;
  signalScore?: number;
  signalObservations?: number;
  contradictionPenalty?: number;
  supportingClaims?: string[];
  skippedSignals?: string[];
  kellyPhase?: string;
  kellySizeUsd?: number;
  actualSizeUsd?: number;
  compositeDirection?: string;
  compositeConfidence?: number;
  compositeReasons?: string[];
  technicalDirection?: string;
  technicalStrength?: number;
  patternDirection?: string;
  patternNames?: string[];
  agreementMet?: boolean;
}

interface ExitRationale {
  trigger: string;
  priceAtTrigger?: number;
  highWaterMark?: number;
  drawdownFromPeak?: number;
  holdDurationMs?: number;
}

interface Position {
  id: string;
  venue?: "base-spot" | "ethereum-spot" | "hyperliquid-perp";
  tokenAddress: `0x${string}`;
  marketSymbol?: string;
  direction?: "long" | "short";
  leverage?: number;
  entryPriceUsd: number;
  entryNotionalUsd: number;
  openedAt: number;
  closedAt?: number;
  exitPriceUsd?: number;
  exitReason?: string;
  status: "open" | "closed";
  txHash?: `0x${string}`;
  exitTxHash?: `0x${string}`;
  signalSource?: string;
  signalConfidence?: number;
  kellyFraction?: number;
  moralScore?: number;
  moralJustification?: string;
  entryRationale?: EntryRationale;
  exitRationale?: ExitRationale;
}

interface OpenPositionMetric {
  position: Position;
  /** Proved from exchange fills; null or absent when unknown. */
  verifiedOpenedAt?: number | null;
  currentPriceUsd: number | null;
  marketValueUsd: number | null;
  unrealizedPnlUsd: number | null;
  unrealizedPnlPct: number | null;
  estimatedFeesUsd?: number;
}

interface ClosedPositionMetric {
  position: Position;
  realizedPnlUsd: number | null;
  realizedPnlPct: number | null;
  estimatedFeesUsd?: number;
}

interface PerformanceTotals {
  openPositions: number;
  closedPositions: number;
  deployedUsd: number;
  openMarketValueUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  grossPnlUsd: number;
  estimatedTradingFeesUsd?: number;
  performanceFeeUsd: number;
  netPnlAfterFeeUsd: number;
}

interface ReadinessBalance {
  symbol: string;
  address: string;
  formatted: string;
  requiredFormatted?: string;
  meetsRequirement: boolean;
}

interface Readiness {
  executionVenue: "base-spot" | "ethereum-spot" | "hyperliquid-perp";
  dryRun: boolean;
  liveReady: boolean;
  reasons: string[];
  balances: ReadinessBalance[];
}

interface TraderPerformanceReport {
  timestamp: number;
  executionVenue: "base-spot" | "ethereum-spot" | "hyperliquid-perp";
  dryRun: boolean;
  account?: `0x${string}`;
  fundingAddress?: `0x${string}`;
  performanceFeeBps: number;
  readiness: Readiness;
  totals: PerformanceTotals;
  open: OpenPositionMetric[];
  closed: ClosedPositionMetric[];
}

interface VaultFunderSnapshot {
  address: `0x${string}`;
  shares: string;
  equityWei: string;
  depositedWei: string;
  withdrawnWei: string;
  pnlWei: string;
  pnlBps: string;
}

interface VaultOverview {
  enabled: true;
  chainId: number;
  address: `0x${string}`;
  manager?: `0x${string}`;
  feeRecipient?: `0x${string}`;
  performanceFeeBps: number;
  totalManagedAssetsWei: string;
  liquidAssetsWei: string;
  deployedCapitalWei: string;
  totalShares: string;
  sharePriceE18: string;
  cumulativeStrategyProfitWei: string;
  cumulativeStrategyLossWei: string;
  totalFeesPaidWei: string;
  funderCount: number;
  funders?: VaultFunderSnapshot[];
  account?: VaultFunderSnapshot | null;
}

interface VaultRailAccountSnapshot {
  address: `0x${string}`;
  shares: string;
  assetsEthWei: string;
  shareOfSupplyBps: string;
}

interface VaultRailOverview {
  enabled: true;
  runnerId: string;
  label: string;
  executionVenue: "base-spot" | "ethereum-spot" | "hyperliquid-perp";
  baseChainId: number;
  arbChainId: number;
  baseVaultAddress: `0x${string}`;
  reserveAllocatorAddress: `0x${string}` | null;
  bridgeRouterAddress: `0x${string}`;
  navReporterAddress: `0x${string}`;
  assetConverterAddress: `0x${string}` | null;
  bridgeAdapterAddress: `0x${string}` | null;
  arbTransitEscrowAddress: `0x${string}` | null;
  hlStrategyManagerAddress: `0x${string}` | null;
  baseBridgeAssetAddress: `0x${string}`;
  arbBridgeAssetAddress: `0x${string}`;
  autoReportNav: boolean;
  performanceFeeBps: number;
  totalShares: string;
  sharePriceE18: string;
  totalAssetsEthWei: string;
  liquidEthWei: string;
  reserveEthWei: string;
  pendingBridgeEthWei: string;
  hlStrategyEthWei: string;
  accruedFeesEthWei: string;
  routerPendingEthWei: string;
  reserveManagedEthWei: string;
  arbEscrowBridgeAssetRaw: string;
  strategyBridgeAssetRaw: string;
  targetLiquidBps: number;
  targetReserveBps: number;
  targetHlBps: number;
  navLastReportedAt: number;
  navMinIntervalMs: number;
  lastNavTimestamp: number;
  lastNavHash: `0x${string}`;
  paused: boolean;
  account: VaultRailAccountSnapshot | null;
}

interface ParallelRunnerEntry {
  runnerId: string;
  label: string;
  performance: TraderPerformanceReport;
}

interface MetricsResponse {
  performance?: TraderPerformanceReport;
  parallel?: ParallelRunnerEntry[];
  vault?: VaultOverview | null;
  vaultRails?: VaultRailOverview[];
  access?: {
    operator: boolean;
    holder?: boolean;
    fullAccess?: boolean;
    via?: string | null;
    accountMatched?: boolean;
  };
  restricted?: boolean;
  error?: string;
}

function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "--";
  const abs = Math.abs(value);
  // Adaptive decimals: more precision for smaller values
  const decimals = abs === 0 ? 2 : abs < 0.01 ? 6 : abs < 1 ? 4 : abs < 100 ? 2 : 2;
  const sign = value < 0 ? "-" : "";
  return `${sign}$${abs.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

function formatPct(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "--";
  const pct = value * 100;
  const abs = Math.abs(pct);
  const decimals = abs < 0.01 ? 4 : abs < 1 ? 3 : 2;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(decimals)}%`;
}

function formatHoldDuration(openedAt: number, closedAt?: number): string {
  if (!closedAt) return "--";
  const ms = closedAt - openedAt;
  if (ms < 0) return "--";
  const totalSec = Math.floor(ms / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatSignedPctBps(value: string): string {
  try {
    const bps = Number(value);
    if (!Number.isFinite(bps)) return "--";
    return `${(bps / 100).toFixed(2)}%`;
  } catch {
    return "--";
  }
}

function trimDecimal(raw: string, maxFractionDigits = 4): string {
  if (!raw.includes(".")) return raw;
  const [whole, frac] = raw.split(".");
  const trimmed = frac.slice(0, maxFractionDigits).replace(/0+$/, "");
  return trimmed.length > 0 ? `${whole}.${trimmed}` : whole;
}

function formatEthFromWei(value: string | null | undefined): string {
  if (!value) return "--";
  try {
    const asWei = BigInt(value);
    const isNegative = asWei < BigInt(0);
    const absolute = isNegative ? -asWei : asWei;
    const base = trimDecimal(formatEther(absolute), 5);
    return `${isNegative ? "-" : ""}${base} ETH`;
  } catch {
    return "--";
  }
}

function parseWeiOrZero(value: string | null | undefined): bigint {
  if (!value) return BigInt(0);
  try {
    return BigInt(value);
  } catch {
    return BigInt(0);
  }
}

function shortHex(value: string): string {
  if (!value || value.length < 12) return value;
  return `${value.slice(0, 6)}...${value.slice(-4)}`;
}

/** Well-known token addresses → human-readable symbols (lowercased keys). */
const KNOWN_TOKENS: Record<string, string> = {
  "0x4200000000000000000000000000000000000006": "WETH",
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "USDC",
  "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca": "USDbC",
  "0x50c5725949a6f0c72e6c4a641f24049a917db0cb": "DAI",
  "0x2ae3f1ec7f1f5012cfeab0185bfc7aa3cf0dec22": "cbETH",
  "0xc1cba3fcea344f92d9239c08c0568f6f2f0ee452": "wstETH",
  "0x8729c70061739140ee6be00a3875cbf6d09a746c": "MO",
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2": "WETH",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC",
  "0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT",
  "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599": "WBTC",
  "0x6982508145454ce325ddbe47a25d4ec3d2311933": "PEPE",
  "0xaaee1a9723aadb7afa2810263653a34ba2c21c7a": "MOG",
  "0xd07379a755a8f11b57610154861d694b2a0f615a": "BASE",
};

function venueLabel(venue?: Position["venue"]): string {
  switch (venue) {
    case "hyperliquid-perp": return "HL";
    case "ethereum-spot":    return "ETH";
    case "base-spot":        return "BASE";
    default:                 return "BASE";
  }
}

function symbolForPosition(position: Position): string {
  if (position.marketSymbol) return position.marketSymbol;
  // Legacy/sanitized rows may carry `symbol` instead and lack tokenAddress
  if (!position.tokenAddress) {
    return (position as unknown as { symbol?: string }).symbol ?? "—";
  }
  return KNOWN_TOKENS[position.tokenAddress.toLowerCase()] ?? shortHex(position.tokenAddress);
}


function formatDuration(ms: number | undefined): string {
  if (!ms) return "--";
  const mins = Math.floor(ms / 60_000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${mins % 60}m`;
  return `${mins}m`;
}

function RationalePanel({ position }: { position: Position }) {
  const er = position.entryRationale;
  const xr = position.exitRationale;
  const hasSomething = er || xr || position.signalSource || position.moralScore;
  if (!hasSomething) {
    return (
      <div className="px-3 py-2 bg-[var(--paper-tint)] font-mono text-[9px] text-[var(--ink-faint)]">
        No rationale recorded for this trade (opened before tracking was enabled).
      </div>
    );
  }

  return (
    <div className="px-3 py-2 bg-[var(--paper-tint)] border-t border-[var(--rule-light)] font-mono text-[9px] leading-relaxed">
      {er && (
        <div className="mb-1">
          <span className="font-bold text-[var(--ink)] uppercase tracking-wider">Entry: </span>
          {er.signalSymbol && (
            <span className="text-[var(--ink-light)]">
              {er.signalSymbol} {er.signalDirection} (score {er.signalScore?.toFixed(2) ?? "?"}, {er.signalObservations ?? 0} sources
              {er.contradictionPenalty != null && er.contradictionPenalty > 0
                ? `, ${(er.contradictionPenalty * 100).toFixed(0)}% contradiction`
                : ", unanimous"}
              )
            </span>
          )}
          {er.kellyPhase && (
            <span className="text-[var(--ink-faint)] ml-1">
              | Kelly: {er.kellyPhase} ${er.kellySizeUsd?.toFixed(0) ?? "?"}
              {er.actualSizeUsd && er.kellySizeUsd && Math.abs(er.actualSizeUsd - er.kellySizeUsd) > 1
                ? ` → $${er.actualSizeUsd.toFixed(0)} (capped)`
                : ""}
            </span>
          )}
          {er.supportingClaims && er.supportingClaims.length > 0 && (
            <div className="mt-0.5 text-[var(--ink-faint)] pl-2">
              {er.supportingClaims.map((c, i) => (
                <div key={i}>— {c}</div>
              ))}
            </div>
          )}
          {er.skippedSignals && er.skippedSignals.length > 0 && (
            <div className="mt-0.5 text-[var(--ink-faint)] pl-2">
              Skipped: {er.skippedSignals.join(", ")}
            </div>
          )}
        </div>
      )}
      {er?.compositeDirection && (
        <div className="mb-1">
          <span className="font-bold text-[var(--ink)] uppercase tracking-wider">Composite: </span>
          <span className={er.compositeDirection === "long" ? "text-emerald-700" : er.compositeDirection === "short" ? "text-red-700" : "text-[var(--ink-faint)]"}>
            {er.compositeDirection.toUpperCase()}
          </span>
          <span className="text-[var(--ink-faint)]"> conf={((er.compositeConfidence ?? 0) * 100).toFixed(0)}%</span>
          {er.agreementMet != null && (
            <span className={er.agreementMet ? "text-emerald-700" : "text-red-700"}>
              {" "}| {er.agreementMet ? "2/3 agree" : "no agreement"}
            </span>
          )}
          <div className="mt-0.5 pl-2 text-[var(--ink-faint)]">
            {er.technicalDirection && (
              <span className="mr-2">Tech: <span className={er.technicalDirection === "long" ? "text-emerald-700" : er.technicalDirection === "short" ? "text-red-700" : ""}>{er.technicalDirection}</span>{er.technicalStrength != null ? ` (${(er.technicalStrength * 100).toFixed(0)}%)` : ""}</span>
            )}
            {er.patternDirection && (
              <span className="mr-2">Pattern: <span className={er.patternDirection === "long" ? "text-emerald-700" : er.patternDirection === "short" ? "text-red-700" : ""}>{er.patternDirection}</span>{er.patternNames?.length ? ` [${er.patternNames.join(", ")}]` : ""}</span>
            )}
            {er.signalDirection && (
              <span>News: <span className={er.signalDirection === "bullish" ? "text-emerald-700" : er.signalDirection === "bearish" ? "text-red-700" : ""}>{er.signalDirection}</span></span>
            )}
          </div>
          {er.compositeReasons && er.compositeReasons.length > 0 && (
            <div className="mt-0.5 pl-2 text-[var(--ink-faint)]">
              {er.compositeReasons.map((r, i) => (
                <div key={i}>— {r}</div>
              ))}
            </div>
          )}
        </div>
      )}
      {!er && position.signalSource && (
        <div className="mb-1">
          <span className="font-bold text-[var(--ink)] uppercase tracking-wider">Signal: </span>
          <span className="text-[var(--ink-light)]">{position.signalSource}</span>
          {position.signalConfidence != null && (
            <span className="text-[var(--ink-faint)]"> (signal score {(Math.min(position.signalConfidence, 1) * 100).toFixed(0)}/100)</span>
          )}
        </div>
      )}
      {position.moralScore != null && (
        <div className="mb-1">
          <span className="font-bold text-[var(--ink)] uppercase tracking-wider">Moral: </span>
          <span className="text-[var(--ink-light)]">{position.moralScore}/100</span>
          {position.moralJustification && (
            <span className="text-[var(--ink-faint)] ml-1">— {position.moralJustification}</span>
          )}
        </div>
      )}
      {position.kellyFraction != null && (
        <div className="mb-1">
          <span className="font-bold text-[var(--ink)] uppercase tracking-wider">Kelly f: </span>
          <span className="text-[var(--ink-light)]">{(position.kellyFraction * 100).toFixed(1)}%</span>
        </div>
      )}
      {xr && (
        <div>
          <span className="font-bold text-[var(--ink)] uppercase tracking-wider">Exit: </span>
          <span className="text-[var(--ink-light)]">{xr.trigger}</span>
          {xr.highWaterMark != null && (
            <span className="text-[var(--ink-faint)]"> | HWM ${xr.highWaterMark.toFixed(4)}</span>
          )}
          {xr.drawdownFromPeak != null && (
            <span className="text-red-700"> | -{(xr.drawdownFromPeak * 100).toFixed(1)}% from peak</span>
          )}
          {xr.holdDurationMs != null && (
            <span className="text-[var(--ink-faint)]"> | held {formatDuration(xr.holdDurationMs)}</span>
          )}
        </div>
      )}
      {!xr && position.exitReason && (
        <div>
          <span className="font-bold text-[var(--ink)] uppercase tracking-wider">Exit: </span>
          <span className="text-[var(--ink-light)]">{position.exitReason}</span>
        </div>
      )}
    </div>
  );
}


function sortFundersByEquity(
  funders: VaultFunderSnapshot[]
): VaultFunderSnapshot[] {
  return funders.slice().sort((a, b) => {
    try {
      const diff = BigInt(b.equityWei) - BigInt(a.equityWei);
      if (diff > BigInt(0)) return 1;
      if (diff < BigInt(0)) return -1;
      return 0;
    } catch {
      return 0;
    }
  });
}

/**
 * The trading bot's own account. Operator only and view only: it is rendered
 * by /operator/trading, and the API behind it refuses everyone else.
 */
export function AgentMarketDashboard({ onAccessLost }: { onAccessLost: () => void }) {
  const [data, setData] = useState<TraderPerformanceReport | null>(null);
  const [parallelRunners, setParallelRunners] = useState<ParallelRunnerEntry[]>([]);
  const [vault, setVault] = useState<VaultOverview | null>(null);
  const [vaultRails, setVaultRails] = useState<VaultRailOverview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [closedPage, setClosedPage] = useState(0);
  const [pnlTimeFilter, setPnlTimeFilter] = useState<"5m" | "15m" | "1h" | "4h" | "1d" | "7d" | "all">("all");
  const [expandedPositionId, setExpandedPositionId] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      // v2 is the default (HL+Postgres direct). Use ?v1=1 to fall back to v1 (Redis-backed).
      const useV1 = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("v1") === "1";
      const metricsPath = useV1 ? "metrics" : "metrics-v2";
      const metricsRes = await fetch(`/api/trading/${metricsPath}`, { cache: "no-store" });
      const payload = (await metricsRes.json()) as MetricsResponse;
      if (!metricsRes.ok || payload.error) {
        throw new Error(payload.error || `HTTP ${metricsRes.status}`);
      }
      if (payload.restricted) {
        // Session expired or the wallet changed: drop the figures at once.
        setData(null);
        onAccessLost();
        return;
      }
      if (!payload.performance) {
        throw new Error("Missing performance payload");
      }

      setData(payload.performance);
      setParallelRunners(payload.parallel ?? []);
      setVault(payload.vault ?? null);
      setVaultRails(payload.vaultRails ?? []);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load market metrics"
      );
    } finally {
      setLoading(false);
    }
  }, [onAccessLost]);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 15_000);
    return () => clearInterval(interval);
  }, [refresh]);

  const activeVaultRail = useMemo(() => vaultRails[0] ?? null, [vaultRails]);
  const feePct = useMemo(() => {
    if (activeVaultRail?.enabled) return activeVaultRail.performanceFeeBps / 100;
    if (vault?.enabled) return vault.performanceFeeBps / 100;
    if (!data) return 5;
    return data.performanceFeeBps / 100;
  }, [activeVaultRail, data, vault]);

  const funderRows = useMemo(
    () => (vault?.funders ? sortFundersByEquity(vault.funders) : []),
    [vault]
  );

  // ── Merge parallel runner positions into unified views ──────────────
  // All positions from all runners (primary + parallel) in one table.
  const allOpen = useMemo(() => {
    if (!data) return [];
    const combined = [...data.open];
    for (const runner of parallelRunners) {
      combined.push(...runner.performance.open);
    }
    return combined;
  }, [data, parallelRunners]);

  const allClosed = useMemo(() => {
    if (!data) return [];
    const combined = [...data.closed];
    for (const runner of parallelRunners) {
      combined.push(...runner.performance.closed);
    }
    // Sort by most recently closed first
    return combined.sort((a, b) => (b.position.closedAt ?? 0) - (a.position.closedAt ?? 0));
  }, [data, parallelRunners]);

  // Combined totals across all runners
  const combinedTotals = useMemo((): PerformanceTotals | undefined => {
    if (!data) return undefined;
    const base = { ...data.totals };
    for (const runner of parallelRunners) {
      const t = runner.performance.totals;
      base.openPositions += t.openPositions;
      base.closedPositions += t.closedPositions;
      base.unrealizedPnlUsd += t.unrealizedPnlUsd;
      base.realizedPnlUsd += t.realizedPnlUsd;
      base.grossPnlUsd += t.grossPnlUsd;
      base.deployedUsd += t.deployedUsd;
      base.netPnlAfterFeeUsd += t.netPnlAfterFeeUsd;
      base.performanceFeeUsd += t.performanceFeeUsd;
      base.estimatedTradingFeesUsd =
        (base.estimatedTradingFeesUsd ?? 0) + (t.estimatedTradingFeesUsd ?? 0);
    }
    return base;
  }, [data, parallelRunners]);

  // ── PnL time filter ──
  const pnlCutoff = useMemo(() => {
    if (pnlTimeFilter === "all") return 0;
    const ms: Record<string, number> = {
      "5m": 5 * 60e3, "15m": 15 * 60e3, "1h": 3600e3,
      "4h": 4 * 3600e3, "1d": 86400e3, "7d": 7 * 86400e3,
    };
    return Date.now() - (ms[pnlTimeFilter] ?? 0);
  }, [pnlTimeFilter]);

  const filteredOpen = useMemo(
    () => (pnlCutoff === 0 ? allOpen : allOpen.filter((r) => r.verifiedOpenedAt == null || r.verifiedOpenedAt >= pnlCutoff)),
    [allOpen, pnlCutoff],
  );

  const filteredClosed = useMemo(
    () => (pnlCutoff === 0 ? allClosed : allClosed.filter((r) => (r.position.closedAt ?? 0) >= pnlCutoff)),
    [allClosed, pnlCutoff],
  );

  const filteredTotals = useMemo((): PerformanceTotals | undefined => {
    if (!combinedTotals) return undefined;
    if (pnlCutoff === 0) return combinedTotals;

    let unrealizedPnlUsd = 0;
    let realizedPnlUsd = 0;
    let estimatedTradingFeesUsd = 0;

    for (const r of filteredOpen) {
      unrealizedPnlUsd += r.unrealizedPnlUsd ?? 0;
      estimatedTradingFeesUsd += r.estimatedFeesUsd ?? 0;
    }
    for (const r of filteredClosed) {
      realizedPnlUsd += r.realizedPnlUsd ?? 0;
      estimatedTradingFeesUsd += r.estimatedFeesUsd ?? 0;
    }

    const grossPnlUsd = realizedPnlUsd + unrealizedPnlUsd;
    const feeBps = data?.performanceFeeBps ?? 500;
    const performanceFeeUsd = realizedPnlUsd > 0 ? (realizedPnlUsd * feeBps) / 10_000 : 0;
    // Net after estimated exchange fees AND performance fee (HL PnL is pre-fee).
    const netPnlAfterFeeUsd = grossPnlUsd - estimatedTradingFeesUsd - performanceFeeUsd;

    return {
      ...combinedTotals,
      openPositions: filteredOpen.length,
      closedPositions: filteredClosed.length,
      unrealizedPnlUsd,
      realizedPnlUsd,
      grossPnlUsd,
      estimatedTradingFeesUsd,
      performanceFeeUsd,
      netPnlAfterFeeUsd,
    };
  }, [combinedTotals, filteredOpen, filteredClosed, pnlCutoff, data?.performanceFeeBps]);

  // Active venue labels for display
  const activeVenues = useMemo(() => {
    if (!data) return "";
    const venues = [data.executionVenue];
    for (const runner of parallelRunners) {
      const v = runner.performance.executionVenue;
      if (!venues.includes(v)) venues.push(v);
    }
    const names: Record<string, string> = { "hyperliquid-perp": "Hyperliquid perps", "base-spot": "Base spot" };
    return venues.map((v) => names[v] ?? v).join(" + ");
  }, [data, parallelRunners]);

  // Use a type guard so TS narrows `vault` in branches checking `isVaultEnabled`
  const isVaultEnabled = vault?.enabled === true;
  const safeVault = isVaultEnabled ? vault : null;
  const isVaultRailEnabled = activeVaultRail?.enabled === true;
  if (loading && !data) {
    return <MarketsHeroSkeleton />;
  }

  if (!data) {
    return (
      <div className="card card-pad">
        <p className="news-label text-[20px] text-[var(--ink)]">The agent&apos;s figures are not loading right now</p>
        <p className="mt-1 text-[14px] text-[var(--ink-light)]">{error ?? "Unknown error"}. The page retries on its own.</p>
      </div>
    );
  }

  const balances = data.readiness.balances.slice(0, 6);
  const CLOSED_PAGE_SIZE = 15;
  const vaultAumLabel = safeVault ? formatEthFromWei(safeVault.totalManagedAssetsWei) : "--";
  const vaultDeployedLabel = safeVault ? formatEthFromWei(safeVault.deployedCapitalWei) : "--";
  const railReserveWei = activeVaultRail ? parseWeiOrZero(activeVaultRail.reserveEthWei) : BigInt(0);
  const railPendingWei = activeVaultRail ? parseWeiOrZero(activeVaultRail.pendingBridgeEthWei) : BigInt(0);
  const railStrategyWei = activeVaultRail ? parseWeiOrZero(activeVaultRail.hlStrategyEthWei) : BigInt(0);
  const railDeployedWei = railReserveWei + railPendingWei + railStrategyWei;
  const railDeployedLabel = activeVaultRail ? formatEthFromWei(railDeployedWei.toString()) : "--";
  const isFlat = allOpen.length === 0;
  const lastTradeAge = allClosed.length > 0 && allClosed[0].position.closedAt
    ? Date.now() - allClosed[0].position.closedAt
    : Infinity;
  const isStale = lastTradeAge > 24 * 60 * 60 * 1000; // no trade in 24h

  // ── Hero figures ────────────────────────────────────────────────────
  const primaryBalance = balances[0];
  const otherBalances = balances.slice(1).filter((b) => !/^\$?0(\.0+)?\b/.test(b.formatted.trim()));
  const wins = filteredClosed.filter((r) => (r.realizedPnlUsd ?? 0) > 0).length;
  const winRate = filteredClosed.length > 0 ? wins / filteredClosed.length : null;
  const isLive = !data.dryRun && data.readiness.liveReady;
  const statusWord = data.dryRun ? "Paper trading" : data.readiness.liveReady ? "Live" : "Paused";
  const showVault = isVaultRailEnabled || isVaultEnabled;
  const pagedClosed = filteredClosed.slice(closedPage * CLOSED_PAGE_SIZE, (closedPage + 1) * CLOSED_PAGE_SIZE);
  const closedPages = Math.ceil(filteredClosed.length / CLOSED_PAGE_SIZE);

  return (
    <div className="space-y-4">
      {/* ── Hero: the balance is the headline ─────────────────────────── */}
      <section className="card p-5 sm:p-8" aria-label="Agent account">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[var(--ink-faint)]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
            <span
              aria-hidden
              className={`h-2 w-2 rounded-full ${isLive ? "animate-pulse bg-[var(--ink)]" : "bg-[var(--ink-faint)]"}`}
            />
            {statusWord}
          </span>
          <span>{activeVenues}</span>
          {data.account ? <span className="font-mono">{shortHex(data.account)}</span> : null}
          <span>Updated {new Date(data.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
        </div>

        <p className="mt-6 text-[14px] text-[var(--ink-light)]">
          {primaryBalance ? primaryBalance.symbol : "Capital deployed"}
        </p>
        <p className="numeral mt-1 break-words text-[56px] tracking-[-0.05em] text-[var(--ink)] @md:text-[84px] @3xl:text-[112px]">
          {primaryBalance ? primaryBalance.formatted : formatUsd(combinedTotals?.deployedUsd ?? 0)}
        </p>
        {otherBalances.length > 0 ? (
          <p className="mt-3 font-mono text-[13px] text-[var(--ink-light)]">
            {otherBalances.map((b) => `${b.formatted} ${b.symbol}`).join(" · ")}
          </p>
        ) : null}

        <p className="mt-4 max-w-2xl text-[14px] leading-snug text-[var(--ink-light)]">
          {isFlat
            ? isStale
              ? "No open positions. The agent waits until at least two signal sources agree before it trades."
              : `No open positions. Last trade closed ${new Date(allClosed[0]?.position.closedAt ?? 0).toLocaleString()}.`
            : `${allOpen.length} open position${allOpen.length === 1 ? "" : "s"}.`}
          {!data.dryRun && !data.readiness.liveReady && data.readiness.reasons.length > 0
            ? ` Not trading: ${data.readiness.reasons.join("; ")}.`
            : ""}
        </p>

        <div className="mt-7 grid grid-cols-2 gap-3 @2xl:grid-cols-4">
          <Figure label="Net PnL after fees" value={formatUsd(filteredTotals?.netPnlAfterFeeUsd ?? 0)} signed={filteredTotals?.netPnlAfterFeeUsd ?? 0} />
          <Figure label="Open PnL" value={formatUsd(filteredTotals?.unrealizedPnlUsd ?? 0)} signed={filteredTotals?.unrealizedPnlUsd ?? 0} />
          <Figure label="Realised PnL" value={formatUsd(filteredTotals?.realizedPnlUsd ?? 0)} signed={filteredTotals?.realizedPnlUsd ?? 0} />
          <Figure
            label={`Win rate${filteredClosed.length ? ` · ${filteredClosed.length} trades` : ""}`}
            value={winRate === null ? "—" : `${Math.round(winRate * 100)}%`}
          />
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-1.5" role="group" aria-label="PnL window">
          {(["5m", "15m", "1h", "4h", "1d", "7d", "all"] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={pnlTimeFilter === f}
              onClick={() => { setPnlTimeFilter(f); setClosedPage(0); }}
              className={`rounded-full px-3 py-1.5 font-mono text-[12px] transition-colors ${
                pnlTimeFilter === f
                  ? "bg-[var(--ink)] text-[var(--paper)]"
                  : "bg-[var(--paper-dark)] text-[var(--ink-light)] hover:text-[var(--ink)]"
              }`}
            >
              {f === "all" ? "All time" : f}
            </button>
          ))}
          <span className="ml-1 text-[12px] text-[var(--ink-faint)]">
            Fees: {formatUsd(filteredTotals?.estimatedTradingFeesUsd ?? 0)} exchange (est) · {feePct.toFixed(1)}% performance
          </span>
        </div>
      </section>

      {/* ── Open positions (only when there are some) ─────────────────── */}
      {filteredOpen.length > 0 ? (
        <section className="card">
          <h2 className="news-label px-5 pt-5 text-[20px] text-[var(--ink)]">
            Open positions <span className="font-mono text-[14px] font-normal text-[var(--ink-faint)]">{filteredOpen.length}</span>
          </h2>
          <div className="mt-2 overflow-x-auto pb-2">
            <table className="w-full min-w-[720px] border-collapse text-left text-[14px]">
              <thead className="text-[12px] text-[var(--ink-faint)]">
                <tr>
                  <th className="px-5 py-2 font-medium">Market</th>
                  <th className="px-2 py-2 font-medium">Side</th>
                  <th className="px-2 py-2 font-medium">Opened (UTC)</th>
                  <th className="px-2 py-2 font-medium">Held</th>
                  <th className="px-2 py-2 text-right font-medium">Size</th>
                  <th className="hidden px-2 py-2 text-right font-medium @2xl:table-cell">Entry</th>
                  <th className="hidden px-2 py-2 text-right font-medium @2xl:table-cell">Now</th>
                  <th className="px-5 py-2 text-right font-medium">Unrealised</th>
                </tr>
              </thead>
              <tbody>
                {filteredOpen.map((row) => {
                  const isExpanded = expandedPositionId === row.position.id;
                  return (
                    <Fragment key={row.position.id}>
                      <tr
                        className={`cursor-pointer transition-colors hover:bg-[var(--paper-tint)] ${isExpanded ? "bg-[var(--paper-tint)]" : ""}`}
                        onClick={() => setExpandedPositionId(isExpanded ? null : row.position.id)}
                      >
                        <td className="px-5 py-3 font-semibold text-[var(--ink)]">
                          {symbolForPosition(row.position)}
                          <span className="ml-2 text-[12px] font-normal text-[var(--ink-faint)]">
                            {venueLabel(row.position.venue)}{row.position.leverage ? ` · ${row.position.leverage}x` : ""}
                          </span>
                        </td>
                        <td className="px-2 py-3"><Side direction={row.position.direction} /></td>
                        <td className="whitespace-nowrap px-2 py-3 font-mono text-[13px] text-[var(--ink-light)]">{formatOpenedUtc(row.verifiedOpenedAt)}</td>
                        <td className="whitespace-nowrap px-2 py-3 font-mono text-[13px] text-[var(--ink-light)]">{formatHeld(row.verifiedOpenedAt, data.timestamp)}</td>
                        <td className="px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-light)]">{formatUsd(row.position.entryNotionalUsd)}</td>
                        <td className="hidden px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-light)] @2xl:table-cell">{formatUsd(row.position.entryPriceUsd)}</td>
                        <td className="hidden px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-light)] @2xl:table-cell">{formatUsd(row.currentPriceUsd)}</td>
                        <td className="px-5 py-3 text-right font-mono text-[13px]"><Signed value={row.unrealizedPnlUsd} pct={row.unrealizedPnlPct} /></td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-[var(--paper-tint)]"><td colSpan={8} className="p-0"><RationalePanel position={row.position} /></td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* ── Trade history ─────────────────────────────────────────────── */}
      {filteredClosed.length > 0 ? (
        <section className="card">
          <h2 className="news-label px-5 pt-5 text-[20px] text-[var(--ink)]">
            Trade history <span className="font-mono text-[14px] font-normal text-[var(--ink-faint)]">{filteredClosed.length}</span>
          </h2>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-left text-[14px]">
              <thead className="text-[12px] text-[var(--ink-faint)]">
                <tr>
                  <th className="px-5 py-2 font-medium">Market</th>
                  <th className="px-2 py-2 font-medium">Side</th>
                  <th className="hidden px-2 py-2 text-right font-medium @xl:table-cell">Size</th>
                  <th className="hidden px-2 py-2 text-right font-medium @3xl:table-cell">Entry → exit</th>
                  <th className="hidden px-2 py-2 text-right font-medium @2xl:table-cell">Held</th>
                  <th className="px-5 py-2 text-right font-medium">Realised</th>
                </tr>
              </thead>
              <tbody>
                {pagedClosed.map((row) => {
                  const isExpanded = expandedPositionId === row.position.id;
                  return (
                    <Fragment key={row.position.id}>
                      <tr
                        className={`cursor-pointer transition-colors hover:bg-[var(--paper-tint)] ${isExpanded ? "bg-[var(--paper-tint)]" : ""}`}
                        onClick={() => setExpandedPositionId(isExpanded ? null : row.position.id)}
                      >
                        <td className="px-5 py-3 font-semibold text-[var(--ink)]">
                          {symbolForPosition(row.position)}
                          <span className="ml-2 text-[12px] font-normal text-[var(--ink-faint)]">
                            {row.position.closedAt ? new Date(row.position.closedAt).toLocaleDateString([], { day: "numeric", month: "short" }) : ""}
                            {row.position.leverage ? ` · ${row.position.leverage}x` : ""}
                          </span>
                        </td>
                        <td className="px-2 py-3"><Side direction={row.position.direction} /></td>
                        <td className="hidden px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-light)] @xl:table-cell">{formatUsd(row.position.entryNotionalUsd)}</td>
                        <td className="hidden px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-light)] @3xl:table-cell">
                          {formatUsd(row.position.entryPriceUsd)} → {formatUsd(row.position.exitPriceUsd)}
                        </td>
                        <td className="hidden px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-faint)] @2xl:table-cell">
                          {formatHoldDuration(row.position.openedAt, row.position.closedAt)}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-[13px]"><Signed value={row.realizedPnlUsd} pct={row.realizedPnlPct} /></td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-[var(--paper-tint)]"><td colSpan={6} className="p-0"><RationalePanel position={row.position} /></td></tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {closedPages > 1 && (
            <div className="flex items-center justify-between px-5 py-4 text-[13px] text-[var(--ink-faint)]">
              <span>Page {closedPage + 1} of {closedPages}</span>
              <div className="flex gap-2">
                <button type="button" aria-label="Previous page" onClick={() => setClosedPage((p) => Math.max(0, p - 1))} disabled={closedPage === 0} className="ctl h-9 w-9 disabled:opacity-30">←</button>
                <button type="button" aria-label="Next page" onClick={() => setClosedPage((p) => Math.min(closedPages - 1, p + 1))} disabled={closedPage + 1 >= closedPages} className="ctl h-9 w-9 disabled:opacity-30">→</button>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* ── Vault figures (view only) ─────────────────────────────────── */}
      {showVault ? (
        <section>
          {isVaultRailEnabled ? (
            <div className="card card-pad">
              <h2 className="news-label text-[20px] text-[var(--ink)]">Vault</h2>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <Figure label="Total assets" value={formatEthFromWei(activeVaultRail.totalAssetsEthWei)} />
                <Figure label="Share price" value={`${trimDecimal(formatEther(BigInt(activeVaultRail.sharePriceE18)), 6)} ETH`} />
                <Figure label="Liquid on Base" value={formatEthFromWei(activeVaultRail.liquidEthWei)} />
                <Figure label="Deployed" value={railDeployedLabel} />
              </div>
              {activeVaultRail.paused ? <p className="mt-2 text-[13px] text-[var(--ink-light)]">Deposits are paused.</p> : null}
            </div>
          ) : isVaultEnabled ? (
            <div className="card card-pad">
              <h2 className="news-label text-[20px] text-[var(--ink)]">Vault</h2>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <Figure label="Total assets" value={vaultAumLabel} />
                <Figure label="Deployed" value={vaultDeployedLabel} />
                <Figure label="Liquid" value={formatEthFromWei(vault!.liquidAssetsWei)} />
                <Figure label="Fees paid" value={formatEthFromWei(vault!.totalFeesPaidWei)} />
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Funder list */}
      {vault?.enabled && funderRows.length > 0 ? (
        <section className="card">
          <h2 className="news-label px-5 pt-5 text-[20px] text-[var(--ink)]">Funders <span className="font-mono text-[14px] font-normal text-[var(--ink-faint)]">{vault.funderCount}</span></h2>
          <div className="mt-2 overflow-x-auto pb-2">
            <table className="w-full border-collapse text-left text-[14px]">
              <thead className="text-[12px] text-[var(--ink-faint)]">
                <tr><th className="px-5 py-2 font-medium">Funder</th><th className="px-2 py-2 text-right font-medium">Equity</th><th className="px-5 py-2 text-right font-medium">PnL</th></tr>
              </thead>
              <tbody>
                {funderRows.map((row) => (
                  <tr key={row.address} className="hover:bg-[var(--paper-tint)]">
                    <td className="px-5 py-2.5 font-mono text-[13px] text-[var(--ink)]">{shortHex(row.address)}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-[13px] text-[var(--ink-light)]">{formatEthFromWei(row.equityWei)}</td>
                    <td className="px-5 py-2.5 text-right font-mono text-[13px] text-[var(--ink)]">{formatEthFromWei(row.pnlWei)} ({formatSignedPctBps(row.pnlBps)})</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** Same footprint as the hero card, while the first fetch runs. */
export function MarketsHeroSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-4">
      <span className="sr-only">Loading the agent&apos;s figures…</span>
      <div className="card p-5 sm:p-8">
        <span className="skel block h-3.5 w-56 rounded-md" />
        <span className="skel mt-7 block h-3.5 w-28 rounded-md" />
        <span className="skel mt-3 block h-14 w-72 max-w-full rounded-xl sm:h-20 sm:w-96" />
        <span className="skel mt-5 block h-3.5 w-80 max-w-full rounded-md" />
        <div className="mt-7 grid grid-cols-2 gap-3 @2xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-2xl bg-[var(--paper-tint)] p-4">
              <span className="skel block h-3 w-20 rounded-md" />
              <span className="skel mt-3 block h-7 w-24 rounded-md" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A headline figure inside a card: big number, quiet label. */
function Figure({ label, value, signed }: { label: string; value: string; signed?: number | null }) {
  const arrow = signed == null || signed === 0 || !Number.isFinite(signed) ? "" : signed > 0 ? "▲ " : "▼ ";
  return (
    <div className="rounded-2xl bg-[var(--paper-tint)] p-4">
      <p className="text-[12px] text-[var(--ink-faint)]">{label}</p>
      <p className="numeral mt-1 break-words text-[24px] text-[var(--ink)] sm:text-[30px]">
        {arrow ? <span aria-hidden className="mr-0.5 align-middle text-[0.5em]">{arrow}</span> : null}
        {value}
      </p>
    </div>
  );
}

/** Long / short in words with an arrow: one ink, no red/green (pooter-brand). */
function Side({ direction }: { direction?: string }) {
  const short = direction === "short";
  return (
    <span className="text-[13px] font-medium text-[var(--ink)]">
      <span aria-hidden className="mr-1 text-[10px]">{short ? "▼" : "▲"}</span>
      {short ? "Short" : "Long"}
    </span>
  );
}

/** Signed money with an arrow and the percentage, one ink. */
function Signed({ value, pct }: { value: number | null | undefined; pct?: number | null }) {
  if (value == null || !Number.isFinite(value)) return <span className="text-[var(--ink-faint)]">—</span>;
  return (
    <span className={value === 0 ? "text-[var(--ink-faint)]" : "text-[var(--ink)]"}>
      {value !== 0 ? <span aria-hidden className="mr-1 text-[10px]">{value > 0 ? "▲" : "▼"}</span> : null}
      {formatUsd(value)}
      {pct != null && Number.isFinite(pct) ? <span className="ml-1 text-[var(--ink-faint)]">{formatPct(pct)}</span> : null}
    </span>
  );
}
