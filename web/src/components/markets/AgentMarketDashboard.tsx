"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { formatEther, parseEther, type Address } from "viem";
import { SiweMessage } from "siwe";
import {
  useAccount,
  useChainId,
  useSendTransaction,
  useSignMessage,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { AGENT_VAULT_ABI } from "@/lib/contracts";
import type { TerminalTradingContext } from "@/lib/terminal-types";

/** UTC so this agrees with the other timestamps on /markets, whatever the reader's zone. */
function formatUtcTime(ts: number | string): string {
  return `${new Date(ts).toISOString().slice(11, 16)} UTC`;
}

function formatUtcDateTime(ts: number | string): string {
  const iso = new Date(ts).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

const TradingChart = dynamic(
  () => import("@/components/markets/TradingChart"),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[340px] items-center justify-center border border-[var(--rule-light)] bg-[var(--paper-dark)] font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--ink-faint)]">
        Loading chart...
      </div>
    ),
  },
);

const CrossVenueSpreads = dynamic(
  () => import("@/components/markets/CrossVenueSpreads"),
  { ssr: false },
);

const AgentBotTerminal = dynamic(
  () =>
    import("@/components/markets/AgentBotTerminal").then((m) => ({
      default: m.AgentBotTerminal,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-[420px] border border-[var(--rule-light)] bg-[var(--paper-dark)] p-4 font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--ink-faint)]">
        Loading terminal...
      </div>
    ),
  },
);

const BASE_CAPITAL_VAULT_ABI = [
  {
    type: "function",
    name: "depositETH",
    stateMutability: "payable",
    inputs: [{ name: "receiver", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "requestWithdraw",
    stateMutability: "nonpayable",
    inputs: [
      { name: "shares", type: "uint256" },
      { name: "receiver", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
] as const;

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
  error?: string;
}

interface SubscriptionSplit {
  key: "vault" | "lp";
  recipient: Address;
  requiredWei: string;
  requiredMo: string;
  paidWei: string;
  paidMo: string;
  remainingWei: string;
  remainingMo: string;
}

interface SubscriptionStatus {
  enabled: boolean;
  accessMode?: "holder-balance";
  chainId: number;
  monthKey: string;
  requiredMoBalance?: string;
  requiredWeiBalance?: string;
  monthlyFeeMo: string;
  monthlyFeeWei: string;
  splits: SubscriptionSplit[];
  account?: {
    address: Address;
    unlocked: boolean;
    balanceWei?: string;
    balanceMo?: string;
    paidWeiTotal: string;
    paidMoTotal: string;
    txHashes: string[];
  };
  freeAccess?: {
    monthKey: string;
    limit: number;
    used: number;
    remaining: number;
  };
  fullAccess?: boolean;
  holderVerified?: boolean;
  operator?: boolean;
  session?: {
    authenticated: boolean;
    address: Address | null;
    matchesAccount: boolean;
  };
  reason?: string;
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

function formatUnsignedPctBps(value: string | number): string {
  const numeric = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(numeric)) return "--";
  return `${(numeric / 100).toFixed(2)}%`;
}

function trimDecimal(raw: string, maxFractionDigits = 4): string {
  if (!raw.includes(".")) return raw;
  const [whole, frac] = raw.split(".");
  const trimmed = frac.slice(0, maxFractionDigits).replace(/0+$/, "");
  return trimmed.length > 0 ? `${whole}.${trimmed}` : whole;
}

function quoteVaultRailSharesForAssets(
  assetsWei: bigint,
  totalAssetsWei: bigint,
  totalShares: bigint
): bigint {
  const virtualShares = BigInt(1000);
  const virtualAssets = BigInt(1000);
  const numerator = assetsWei * (totalShares + virtualShares);
  const denominator = totalAssetsWei + virtualAssets;
  if (denominator === BigInt(0)) return BigInt(0);
  return (numerator + denominator - BigInt(1)) / denominator;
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

function fundingChainIdForVenue(
  venue: "base-spot" | "ethereum-spot" | "hyperliquid-perp"
): number {
  return venue === "ethereum-spot" ? 1 : 8453;
}

function chainLabel(chainId: number): string {
  switch (chainId) {
    case 1:
      return "Ethereum mainnet";
    case 8453:
      return "Base mainnet";
    case 84532:
      return "Base Sepolia";
    default:
      return `chain ${chainId}`;
  }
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


const CHAIN_EXPLORERS: Record<number, string> = {
  1: "https://etherscan.io",
  11155111: "https://sepolia.etherscan.io",
  8453: "https://basescan.org",
  84532: "https://sepolia.basescan.org",
  42161: "https://arbiscan.io",
  421614: "https://sepolia.arbiscan.io",
  10: "https://optimistic.etherscan.io",
};

function txExplorerUrl(chainId: number, txHash: string): string {
  const base = CHAIN_EXPLORERS[chainId] ?? "https://basescan.org";
  return `${base}/tx/${txHash}`;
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

function normalizeAmountInput(value: string): string {
  const trimmed = value.trim().replace(/^\$/, "");
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error("Amount must be a numeric value");
  }
  if (Number(trimmed) <= 0) {
    throw new Error("Amount must be greater than 0");
  }
  return trimmed;
}

export function AgentMarketDashboard() {
  const { address: connectedAddress } = useAccount();
  const connectedChainId = useChainId();

  const [data, setData] = useState<TraderPerformanceReport | null>(null);
  const [parallelRunners, setParallelRunners] = useState<ParallelRunnerEntry[]>([]);
  const [vault, setVault] = useState<VaultOverview | null>(null);
  const [vaultRails, setVaultRails] = useState<VaultRailOverview[]>([]);
  const [metricsAccess, setMetricsAccess] = useState<MetricsResponse["access"] | null>(null);
  const [ethPriceUsd, setEthPriceUsd] = useState<number>(0);
  const [subscription, setSubscription] = useState<SubscriptionStatus | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [closedPage, setClosedPage] = useState(0);
  const [pnlTimeFilter, setPnlTimeFilter] = useState<"5m" | "15m" | "1h" | "4h" | "1d" | "7d" | "all">("all");
  const [expandedPositionId, setExpandedPositionId] = useState<string | null>(null);
  const [depositAmount, setDepositAmount] = useState("0.01");
  const [withdrawAmount, setWithdrawAmount] = useState("0.01");
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastTxHash, setLastTxHash] = useState<`0x${string}` | undefined>();
  const [lastTxChainId, setLastTxChainId] = useState<number>(8453);

  const {
    sendTransactionAsync,
    isPending: isDirectFundingPending,
    error: directFundingError,
  } = useSendTransaction();
  const {
    writeContractAsync,
    isPending: isVaultWritePending,
    error: vaultWriteError,
  } = useWriteContract();
  const { signMessageAsync } = useSignMessage();
  const { switchChainAsync } = useSwitchChain();
  const { isLoading: isTxConfirming, isSuccess: txSuccess } =
    useWaitForTransactionReceipt({
      hash: lastTxHash,
    });

  const refresh = useCallback(async () => {
    try {
      const query = connectedAddress ? `?account=${connectedAddress}` : "";
      // v2 is the default (HL+Postgres direct). Use ?v1=1 to fall back to v1 (Redis-backed).
      const useV1 = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("v1") === "1";
      const metricsPath = useV1 ? "metrics" : "metrics-v2";
      const [metricsRes, marketsRes] = await Promise.all([
        fetch(`/api/trading/${metricsPath}${query}`, { cache: "no-store" }),
        fetch("/api/markets", { cache: "no-store" }),
      ]);
      const payload = (await metricsRes.json()) as MetricsResponse;
      if (!metricsRes.ok || payload.error) {
        throw new Error(payload.error || `HTTP ${metricsRes.status}`);
      }
      if (!payload.performance) {
        throw new Error("Missing performance payload");
      }

      setData(payload.performance);
      setParallelRunners(payload.parallel ?? []);
      setVault(payload.vault ?? null);
      setVaultRails(payload.vaultRails ?? []);
      setMetricsAccess(payload.access ?? { operator: false, holder: false, fullAccess: false });

      // Extract ETH/USD price for vault conversion
      try {
        const markets = await marketsRes.json();
        const ethUsd = markets?.coingecko?.ethereum?.usd;
        if (typeof ethUsd === "number" && ethUsd > 0) {
          setEthPriceUsd(ethUsd);
        }
      } catch { /* markets price fetch failed — keep previous value */ }

      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load market metrics"
      );
    } finally {
      setLoading(false);
    }
  }, [connectedAddress]);

  const refreshSubscription = useCallback(async () => {
    try {
      const query = connectedAddress ? `?address=${connectedAddress}` : "";
      const response = await fetch(`/api/terminal/subscription/status${query}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as SubscriptionStatus & {
        error?: string;
      };
      if (!response.ok || payload.error) {
        throw new Error(payload.error || `HTTP ${response.status}`);
      }
      setSubscription(payload);
    } catch {
      // non-blocking for the rest of dashboard
    }
  }, [connectedAddress]);

  useEffect(() => {
    refresh();
    const interval = setInterval(refresh, 15_000);
    return () => clearInterval(interval);
  }, [refresh]);

  useEffect(() => {
    refreshSubscription();
    const interval = setInterval(refreshSubscription, 30_000);
    return () => clearInterval(interval);
  }, [refreshSubscription]);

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
  const isOperatorView = metricsAccess?.operator === true;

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
    () => (pnlCutoff === 0 ? allOpen : allOpen.filter((r) => r.position.openedAt >= pnlCutoff)),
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
  const isActionPending =
    isDirectFundingPending || isVaultWritePending || isTxConfirming;

  const submitVaultDeposit = useCallback(
    async (amountRaw: string): Promise<string> => {
      try {
        setActionError(null);
        if (!vault || !isVaultEnabled) {
          throw new Error("Vault mode is not enabled");
        }
        if (!connectedAddress) {
          throw new Error("Connect wallet to deposit");
        }
        const amount = normalizeAmountInput(amountRaw);
        setDepositAmount(amount);

        // Auto-switch chain if wallet is on the wrong network
        if (connectedChainId !== vault.chainId) {
          await switchChainAsync({ chainId: vault.chainId });
        }

        const txHash = await writeContractAsync({
          address: vault.address,
          abi: AGENT_VAULT_ABI,
          functionName: "deposit",
          value: parseEther(amount),
          chainId: vault.chainId,
        });

        setLastTxHash(txHash);
        setLastTxChainId(vault.chainId);
        setTimeout(() => {
          refresh().catch(() => {
            // ignored, polling fallback covers this
          });
        }, 2_000);

        return `Deposit submitted: ${shortHex(txHash)}`;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Deposit failed";
        setActionError(message);
        throw new Error(message);
      }
    },
    [connectedAddress, connectedChainId, isVaultEnabled, refresh, switchChainAsync, vault, writeContractAsync]
  );

  const submitVaultRailDeposit = useCallback(
    async (amountRaw: string): Promise<string> => {
      try {
        setActionError(null);
        if (!activeVaultRail) {
          throw new Error("Vault rail is not enabled");
        }
        if (!connectedAddress) {
          throw new Error("Connect wallet to deposit");
        }
        const amount = normalizeAmountInput(amountRaw);
        setDepositAmount(amount);

        if (connectedChainId !== activeVaultRail.baseChainId) {
          await switchChainAsync({ chainId: activeVaultRail.baseChainId });
        }

        const txHash = await writeContractAsync({
          address: activeVaultRail.baseVaultAddress,
          abi: BASE_CAPITAL_VAULT_ABI,
          functionName: "depositETH",
          args: [connectedAddress],
          value: parseEther(amount),
          chainId: activeVaultRail.baseChainId,
        });

        setLastTxHash(txHash);
        setLastTxChainId(activeVaultRail.baseChainId);
        setTimeout(() => {
          refresh().catch(() => {
            // ignored, polling fallback covers this
          });
        }, 2_000);

        return `Vault rail deposit submitted: ${shortHex(txHash)}`;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Deposit failed";
        setActionError(message);
        throw new Error(message);
      }
    },
    [activeVaultRail, connectedAddress, connectedChainId, refresh, switchChainAsync, writeContractAsync]
  );

  const submitVaultWithdraw = useCallback(
    async (amountRaw: string): Promise<string> => {
      try {
        setActionError(null);
        if (!vault || !isVaultEnabled) {
          throw new Error("Vault mode is not enabled");
        }
        if (!connectedAddress) {
          throw new Error("Connect wallet to withdraw");
        }
        const amount = normalizeAmountInput(amountRaw);
        setWithdrawAmount(amount);

        // Auto-switch chain if wallet is on the wrong network
        if (connectedChainId !== vault.chainId) {
          await switchChainAsync({ chainId: vault.chainId });
        }

        const txHash = await writeContractAsync({
          address: vault.address,
          abi: AGENT_VAULT_ABI,
          functionName: "withdraw",
          args: [parseEther(amount)],
          chainId: vault.chainId,
        });

        setLastTxHash(txHash);
        setLastTxChainId(vault.chainId);
        setTimeout(() => {
          refresh().catch(() => {
            // ignored, polling fallback covers this
          });
        }, 2_000);

        return `Withdrawal submitted: ${shortHex(txHash)}`;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Withdraw failed";
        setActionError(message);
        throw new Error(message);
      }
    },
    [connectedAddress, connectedChainId, isVaultEnabled, refresh, switchChainAsync, vault, writeContractAsync]
  );

  const submitVaultRailWithdraw = useCallback(
    async (amountRaw: string): Promise<string> => {
      try {
        setActionError(null);
        if (!activeVaultRail) {
          throw new Error("Vault rail is not enabled");
        }
        if (!connectedAddress) {
          throw new Error("Connect wallet to request a withdrawal");
        }
        const amount = normalizeAmountInput(amountRaw);
        setWithdrawAmount(amount);

        const totalAssetsWei = parseWeiOrZero(activeVaultRail.totalAssetsEthWei);
        const totalShares = parseWeiOrZero(activeVaultRail.totalShares);
        const assetsWei = parseEther(amount);
        const shares = quoteVaultRailSharesForAssets(assetsWei, totalAssetsWei, totalShares);
        if (shares <= BigInt(0)) {
          throw new Error("Requested withdrawal is too small");
        }
        if (
          activeVaultRail.account &&
          parseWeiOrZero(activeVaultRail.account.shares) > BigInt(0) &&
          shares > parseWeiOrZero(activeVaultRail.account.shares)
        ) {
          throw new Error("Requested withdrawal exceeds your current vault rail shares");
        }

        if (connectedChainId !== activeVaultRail.baseChainId) {
          await switchChainAsync({ chainId: activeVaultRail.baseChainId });
        }

        const txHash = await writeContractAsync({
          address: activeVaultRail.baseVaultAddress,
          abi: BASE_CAPITAL_VAULT_ABI,
          functionName: "requestWithdraw",
          args: [shares, connectedAddress],
          chainId: activeVaultRail.baseChainId,
        });

        setLastTxHash(txHash);
        setLastTxChainId(activeVaultRail.baseChainId);
        setTimeout(() => {
          refresh().catch(() => {
            // ignored, polling fallback covers this
          });
        }, 2_000);

        return `Vault rail withdrawal request submitted: ${shortHex(txHash)}`;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Withdrawal failed";
        setActionError(message);
        throw new Error(message);
      }
    },
    [activeVaultRail, connectedAddress, connectedChainId, refresh, switchChainAsync, writeContractAsync]
  );

  const submitDirectFund = useCallback(
    async (amountRaw: string): Promise<string> => {
      try {
        setActionError(null);
        if (!data) {
          throw new Error("Funding destination unavailable");
        }
        if (!data.fundingAddress) {
          throw new Error("Direct funding is restricted to verified 100k MO holders");
        }
        const expectedChainId = fundingChainIdForVenue(data.executionVenue);
        if (connectedChainId !== expectedChainId) {
          throw new Error(
            `Switch wallet network to ${chainLabel(expectedChainId)} before sending funds`
          );
        }
        const amount = normalizeAmountInput(amountRaw);
        setDepositAmount(amount);

        const txHash = await sendTransactionAsync({
          to: data.fundingAddress,
          value: parseEther(amount),
          chainId: expectedChainId,
        });

        setLastTxHash(txHash);
        setLastTxChainId(expectedChainId);
        setTimeout(() => {
          refresh().catch(() => {
            // ignored, polling fallback covers this
          });
        }, 2_000);

        return `Funding transaction submitted: ${shortHex(txHash)}`;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Funding transaction failed";
        setActionError(message);
        throw new Error(message);
      }
    },
    [connectedChainId, data, refresh, sendTransactionAsync]
  );

  const handleDeposit = useCallback(async () => {
    try {
      if (isVaultRailEnabled) {
        await submitVaultRailDeposit(depositAmount);
        return;
      }
      if (isVaultEnabled) {
        await submitVaultDeposit(depositAmount);
        return;
      }
      await submitDirectFund(depositAmount);
    } catch {
      // errors are already pushed into actionError by submit helpers
    }
  }, [depositAmount, isVaultEnabled, isVaultRailEnabled, submitDirectFund, submitVaultDeposit, submitVaultRailDeposit]);

  const handleWithdraw = useCallback(async () => {
    try {
      if (isVaultRailEnabled) {
        await submitVaultRailWithdraw(withdrawAmount);
        return;
      }
      await submitVaultWithdraw(withdrawAmount);
    } catch {
      // errors are already pushed into actionError by submit helpers
    }
  }, [isVaultRailEnabled, submitVaultRailWithdraw, submitVaultWithdraw, withdrawAmount]);

  const handleUnlockPlan = useCallback(async (): Promise<string> => {
    if (!connectedAddress) {
      throw new Error("Connect a wallet holding 100,000 MO for full terminal access");
    }

    const query = new URLSearchParams({
      address: connectedAddress,
      refresh: "1",
    });
    const statusRes = await fetch(`/api/terminal/subscription/status?${query.toString()}`, {
      cache: "no-store",
    });
    const liveSubscription = (await statusRes.json().catch(() => null)) as SubscriptionStatus | null;
    if (statusRes.ok && liveSubscription) {
      setSubscription(liveSubscription);
    }
    const effectiveSubscription = statusRes.ok && liveSubscription ? liveSubscription : subscription;

    const requiredBalance = effectiveSubscription?.requiredMoBalance || "100000";
    const currentBalance = effectiveSubscription?.account?.balanceMo;
    const walletQualifies = effectiveSubscription?.account?.unlocked === true;
    const sessionMatchesWallet = effectiveSubscription?.session?.matchesAccount === true;

    if (!walletQualifies) {
      return currentBalance
        ? `Current wallet balance: ${currentBalance} MO. Hold ${requiredBalance} MO for full terminal access.`
        : `Hold ${requiredBalance} MO in the connected wallet for full terminal access.`;
    }

    if (effectiveSubscription?.fullAccess && sessionMatchesWallet) {
      return `${currentBalance || requiredBalance} MO holder verified. Full terminal access is already unlocked.`;
    }

    const nonceRes = await fetch("/api/auth/nonce", {
      method: "GET",
      cache: "no-store",
    });
    const noncePayload = (await nonceRes.json().catch(() => ({}))) as {
      nonce?: string;
      error?: string;
    };
    if (!nonceRes.ok || !noncePayload.nonce) {
      throw new Error(noncePayload.error || "Failed to prepare wallet verification");
    }

    const chainId = connectedChainId || 1;
    const message = new SiweMessage({
      domain: window.location.host,
      address: connectedAddress,
      statement: "Verify wallet ownership to unlock pooter world holder access.",
      uri: window.location.origin,
      version: "1",
      chainId,
      nonce: noncePayload.nonce,
    }).prepareMessage();

    const signature = await signMessageAsync({ message });
    const verifyRes = await fetch("/api/auth/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, signature }),
    });
    const verifyPayload = (await verifyRes.json().catch(() => ({}))) as {
      error?: string;
      debug?: { domainMatch?: boolean; nonceMatch?: boolean; expectedDomain?: string; messageDomain?: string };
    };
    if (!verifyRes.ok) {
      const dbg = verifyPayload.debug;
      const detail = dbg
        ? ` [domain=${dbg.expectedDomain}→${dbg.messageDomain} match=${dbg.domainMatch}, nonce=${dbg.nonceMatch}]`
        : "";
      throw new Error((verifyPayload.error || "Wallet verification failed") + detail);
    }

    await Promise.all([refreshSubscription(), refresh()]);
    return `${requiredBalance} MO holder verified. Full terminal access unlocked for ${shortHex(connectedAddress)}.`;
  }, [
    connectedAddress,
    connectedChainId,
    refresh,
    refreshSubscription,
    signMessageAsync,
    subscription?.account?.balanceMo,
    subscription?.account?.unlocked,
    subscription?.fullAccess,
    subscription?.requiredMoBalance,
    subscription?.session?.matchesAccount,
  ]);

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
  const subscriptionUnlocked = subscription?.fullAccess === true;
  const holderWalletQualified = subscription?.account?.unlocked === true;
  const railFundingChainId = activeVaultRail?.baseChainId ?? null;
  const expectedFundingChainId = railFundingChainId ?? fundingChainIdForVenue(data.executionVenue);
  const vaultAumLabel = safeVault ? formatEthFromWei(safeVault.totalManagedAssetsWei) : "--";
  const vaultDeployedLabel = safeVault ? formatEthFromWei(safeVault.deployedCapitalWei) : "--";
  const railReserveWei = activeVaultRail ? parseWeiOrZero(activeVaultRail.reserveEthWei) : BigInt(0);
  const railPendingWei = activeVaultRail ? parseWeiOrZero(activeVaultRail.pendingBridgeEthWei) : BigInt(0);
  const railStrategyWei = activeVaultRail ? parseWeiOrZero(activeVaultRail.hlStrategyEthWei) : BigInt(0);
  const railDeployedWei = railReserveWei + railPendingWei + railStrategyWei;
  const railDeployedLabel = activeVaultRail ? formatEthFromWei(railDeployedWei.toString()) : "--";
  const fundingFacts = isVaultRailEnabled
    ? [
        "Deposit mints BaseCapitalVault shares to your wallet on Base, so your ownership stays onchain by address.",
        "Capital is bucketed across liquid ETH, reserve yield, pending bridge, and the Hyperliquid strategy sleeve.",
        "BridgeRouter handles the Base -> Arbitrum transit leg before the HL strategy manager deploys capital into the trading account.",
        "Withdrawals come out of liquid ETH immediately when possible; otherwise they queue until bridge / strategy capital settles back.",
      ]
    : isVaultEnabled
    ? [
        "Deposit mints vault shares to your wallet, so your position is tracked by address.",
        "The ETH stays in the vault until the manager allocates capital out to a strategy wallet.",
        data.executionVenue === "hyperliquid-perp"
          ? "Vault deposits do not automatically become Hyperliquid margin. Hyperliquid only sees funds after a separate allocation and transfer flow."
          : `Vault deposits fund the pooled strategy on ${chainLabel(expectedFundingChainId)}, not a personal trading account.`,
        data.executionVenue === "hyperliquid-perp"
          ? "Today the Hyperliquid bot trades separate margin. Vault shares and Hyperliquid bankroll are still different systems."
          : "If the Base runner is enabled, deployed vault capital is what funds those spot positions.",
      ]
      : [
        `This sends native ETH directly to the agent funding wallet on ${chainLabel(expectedFundingChainId)}.`,
        "Direct-fund mode does not create shares, a per-user balance, or an onchain refund ledger for you.",
        data.executionVenue === "hyperliquid-perp"
          ? "Sending ETH here does not automatically top up Hyperliquid collateral. It only funds the bot wallet."
          : "This is a strategy wallet top-up, not a deposit into a personal account.",
        data.executionVenue === "hyperliquid-perp"
          ? "That means direct Hyperliquid funding is operator-controlled bankroll, not a vault share position."
          : "This does not buy you into a pooled vault share class.",
      ];
  const unlockSummary = subscription
    ? subscriptionUnlocked
      ? `${subscription.account?.balanceMo || subscription.requiredMoBalance || "100000"} MO holder verified`
      : holderWalletQualified
        ? subscription.session?.authenticated
          ? `Connected wallet qualifies — sign with this wallet to refresh full access`
          : `Wallet holds enough MO — verify this wallet to unlock full access`
      : subscription.account?.balanceMo
        ? `${subscription.account.balanceMo} MO held • ${subscription.requiredMoBalance || "100000"} MO required`
        : `Hold ${subscription.requiredMoBalance || "100000"} MO in the connected wallet for full access`
    : null;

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
  const showFunding = isVaultRailEnabled || isVaultEnabled || Boolean(data.fundingAddress);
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
          <span>Updated {formatUtcTime(data.timestamp)}</span>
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
              : `No open positions. Last trade closed ${formatUtcDateTime(allClosed[0]?.position.closedAt ?? 0)}.`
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

      {/* ── Chart ─────────────────────────────────────────────────────── */}
      <section className="card overflow-hidden">
        <TradingChart height={360} watchMarkets={["BTC","ETH","SOL","HYPE","XRP","SUI","DOGE","LINK","AVAX","BNB","PAXG","TAO","ZEC","FET","TRUMP","BCH","WLD","AAVE","OP","ARB"]} />
      </section>

      {/* ── Open positions (only when there are some) ─────────────────── */}
      {filteredOpen.length > 0 ? (
        <section className="card">
          <h2 className="news-label px-5 pt-5 text-[20px] text-[var(--ink)]">
            Open positions <span className="font-mono text-[14px] font-normal text-[var(--ink-faint)]">{filteredOpen.length}</span>
          </h2>
          <div className="mt-2 overflow-x-auto pb-2">
            <table className="w-full min-w-[520px] border-collapse text-left text-[14px]">
              <thead className="text-[12px] text-[var(--ink-faint)]">
                <tr>
                  <th className="px-5 py-2 font-medium">Market</th>
                  <th className="px-2 py-2 font-medium">Side</th>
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
                        <td className="px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-light)]">{formatUsd(row.position.entryNotionalUsd)}</td>
                        <td className="hidden px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-light)] @2xl:table-cell">{formatUsd(row.position.entryPriceUsd)}</td>
                        <td className="hidden px-2 py-3 text-right font-mono text-[13px] text-[var(--ink-light)] @2xl:table-cell">{formatUsd(row.currentPriceUsd)}</td>
                        <td className="px-5 py-3 text-right font-mono text-[13px]"><Signed value={row.unrealizedPnlUsd} pct={row.unrealizedPnlPct} /></td>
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

      {/* ── Spreads across venues ─────────────────────────────────────── */}
      <section className="card overflow-hidden">
        <CrossVenueSpreads />
      </section>

      {/* ── Funding + vault (only when a funding route exists) ────────── */}
      {showFunding ? (
        <section className="grid gap-4 @container lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="card card-pad">
            <h2 className="news-label text-[20px] text-[var(--ink)]">
              {isVaultRailEnabled || isVaultEnabled ? "Fund the vault" : "Fund the agent"}
            </h2>
            <p className="mt-1 break-all font-mono text-[12px] text-[var(--ink-faint)]">
              {isVaultRailEnabled ? activeVaultRail.baseVaultAddress : isVaultEnabled ? vault!.address : data.fundingAddress}
              {" · "}{chainLabel(expectedFundingChainId)}
            </p>

            <div className="mt-4 flex gap-2">
              <input
                value={depositAmount}
                onChange={(event) => setDepositAmount(event.target.value)}
                placeholder="0.01"
                inputMode="decimal"
                aria-label="Amount in ETH"
                className="h-11 min-w-0 flex-1 rounded-full bg-[var(--paper-dark)] px-4 font-mono text-[14px] text-[var(--ink)] outline-none focus:bg-[var(--surface)] focus:shadow-[var(--shadow-2)]"
              />
              <button
                type="button"
                onClick={handleDeposit}
                disabled={isActionPending}
                className="h-11 rounded-full bg-[var(--ink)] px-5 text-[14px] font-semibold text-[var(--paper)] transition-transform active:scale-[.97] disabled:opacity-50"
              >
                {isActionPending ? "Pending…" : isVaultRailEnabled || isVaultEnabled ? "Deposit" : "Fund"}
              </button>
            </div>
            {isVaultRailEnabled || isVaultEnabled ? (
              <div className="mt-2 flex gap-2">
                <input
                  value={withdrawAmount}
                  onChange={(event) => setWithdrawAmount(event.target.value)}
                  placeholder="0.01"
                  inputMode="decimal"
                  aria-label="Amount to withdraw in ETH"
                  className="h-11 min-w-0 flex-1 rounded-full bg-[var(--paper-dark)] px-4 font-mono text-[14px] text-[var(--ink)] outline-none focus:bg-[var(--surface)] focus:shadow-[var(--shadow-2)]"
                />
                <button type="button" onClick={handleWithdraw} disabled={isActionPending} className="ctl h-11 px-5 text-[14px] font-semibold disabled:opacity-50">
                  {isActionPending ? "Pending…" : isVaultRailEnabled ? "Request withdraw" : "Withdraw"}
                </button>
              </div>
            ) : null}

            {lastTxHash ? (
              <a href={txExplorerUrl(lastTxChainId, lastTxHash)} target="_blank" rel="noreferrer" className="mt-3 block text-[13px] text-[var(--ink-light)] underline underline-offset-2">
                {txSuccess ? "Confirmed · view transaction ↗" : isTxConfirming ? "Confirming · view transaction ↗" : "View transaction ↗"}
              </a>
            ) : null}
            {directFundingError || vaultWriteError || actionError ? (
              <p role="alert" className="mt-3 text-[13px] font-medium text-[var(--ink)]">
                {directFundingError?.message ?? vaultWriteError?.message ?? actionError}
              </p>
            ) : null}

            <details className="group mt-4">
              <summary className="cursor-pointer list-none text-[13px] font-medium text-[var(--ink-light)] hover:text-[var(--ink)]">
                <span className="mr-1 inline-block transition-transform group-open:rotate-90">›</span> How funding works
              </summary>
              <ul className="mt-2 space-y-1.5 text-[13px] leading-snug text-[var(--ink-light)]">
                {fundingFacts.map((fact) => (
                  <li key={fact}>{fact}</li>
                ))}
                <li>Performance fee: {feePct.toFixed(1)}% of realised profit.</li>
              </ul>
            </details>
          </div>

          {isVaultRailEnabled ? (
            <div className="card card-pad">
              <h2 className="news-label text-[20px] text-[var(--ink)]">Vault</h2>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <Figure label="Total assets" value={formatEthFromWei(activeVaultRail.totalAssetsEthWei)} />
                <Figure label="Share price" value={`${trimDecimal(formatEther(BigInt(activeVaultRail.sharePriceE18)), 6)} ETH`} />
                <Figure label="Liquid on Base" value={formatEthFromWei(activeVaultRail.liquidEthWei)} />
                <Figure label="Deployed" value={railDeployedLabel} />
              </div>
              {connectedAddress && activeVaultRail.account ? (
                <p className="mt-4 text-[14px] text-[var(--ink-light)]">
                  Your position: <span className="font-mono text-[var(--ink)]">{formatEthFromWei(activeVaultRail.account.assetsEthWei)}</span>
                  {" "}({formatUnsignedPctBps(activeVaultRail.account.shareOfSupplyBps)} of the vault)
                </p>
              ) : null}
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
              {connectedAddress && vault!.account ? (
                <p className="mt-4 text-[14px] text-[var(--ink-light)]">
                  Your position: <span className="font-mono text-[var(--ink)]">{formatEthFromWei(vault!.account.equityWei)}</span>
                  {" "}({formatSignedPctBps(vault!.account.pnlBps)})
                </p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Funder list: operator view only; hidden otherwise */}
      {isOperatorView && vault?.enabled && funderRows.length > 0 ? (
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

      {/* ── Terminal ──────────────────────────────────────────────────── */}
      <section className="card overflow-hidden">
        <AgentBotTerminal
          feePct={feePct}
          executionVenue={activeVenues}
          dryRun={data.dryRun}
          openPositions={combinedTotals?.openPositions ?? 0}
          grossPnlUsd={combinedTotals?.grossPnlUsd ?? 0}
          netPnlUsd={combinedTotals?.netPnlAfterFeeUsd ?? 0}
          fundingAddress={activeVaultRail ? activeVaultRail.baseVaultAddress : safeVault ? safeVault.address : data.fundingAddress ?? "operator-only"}
          isUnlocked={subscriptionUnlocked}
          unlockSummary={unlockSummary}
          canWithdraw={isVaultRailEnabled || isVaultEnabled}
          freeAccess={subscription?.freeAccess ?? null}
          onFundAmount={async (amount) =>
            isVaultRailEnabled
              ? submitVaultRailDeposit(amount)
              : isVaultEnabled
              ? submitVaultDeposit(amount)
              : submitDirectFund(amount)
          }
          onWithdrawAmount={isVaultRailEnabled ? submitVaultRailWithdraw : isVaultEnabled ? submitVaultWithdraw : undefined}
          onUnlockPlan={handleUnlockPlan}
          tradingContext={{
            executionVenue: activeVenues,
            dryRun: data.dryRun,
            feePct,
            fundingAddress: activeVaultRail ? activeVaultRail.baseVaultAddress : safeVault ? safeVault.address : data.fundingAddress ?? "holder-only",
            canWithdraw: isVaultRailEnabled || isVaultEnabled,
            openPositions: combinedTotals?.openPositions ?? 0,
            closedPositions: combinedTotals?.closedPositions ?? 0,
            grossPnlUsd: combinedTotals?.grossPnlUsd ?? 0,
            netPnlUsd: combinedTotals?.netPnlAfterFeeUsd ?? 0,
            unrealizedPnlUsd: combinedTotals?.unrealizedPnlUsd ?? 0,
            realizedPnlUsd: combinedTotals?.realizedPnlUsd ?? 0,
            deployedUsd: combinedTotals?.deployedUsd ?? 0,
            positions: allOpen.map((o) => ({
              symbol: symbolForPosition(o.position),
              entryPrice: o.position.entryPriceUsd,
              currentPrice: o.currentPriceUsd,
              unrealizedPnl: o.unrealizedPnlUsd,
              size: o.position.entryNotionalUsd,
              venue: o.position.venue,
            })),
            vault: activeVaultRail ? {
              aumUsd: Number(formatEther(BigInt(activeVaultRail.totalAssetsEthWei))) * ethPriceUsd,
              liquidUsd: Number(formatEther(BigInt(activeVaultRail.liquidEthWei))) * ethPriceUsd,
              deployedUsd: Number(formatEther(railDeployedWei)) * ethPriceUsd,
              totalFunders: safeVault?.funderCount ?? 0,
              feePct: activeVaultRail.performanceFeeBps / 100,
            } : safeVault ? {
              aumUsd: Number(formatEther(BigInt(safeVault.totalManagedAssetsWei))) * ethPriceUsd,
              liquidUsd: Number(formatEther(BigInt(safeVault.liquidAssetsWei))) * ethPriceUsd,
              deployedUsd: Number(formatEther(BigInt(safeVault.deployedCapitalWei))) * ethPriceUsd,
              totalFunders: safeVault.funderCount,
              feePct: safeVault.performanceFeeBps / 100,
            } : undefined,
          } satisfies TerminalTradingContext}
        />
      </section>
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
      <div className="card"><span className="skel block h-[360px] w-full rounded-none" /></div>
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
