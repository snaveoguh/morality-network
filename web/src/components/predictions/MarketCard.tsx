"use client";

import { useState } from "react";
import {
  useReadContract,
  useAccount,
  useWriteContract,
  useWaitForTransactionReceipt,
} from "wagmi";
import { parseEther } from "viem";
import {
  PREDICTION_MARKET_ADDRESS,
  PREDICTION_MARKET_ABI,
  PREDICTION_MARKET_CHAIN_ID,
  ZERO_ADDRESS,
} from "@/lib/contracts";
import {
  parseMarketData,
  parsePosition,
  MarketOutcome,
  type ParsedMarketData,
} from "@/lib/market-utils";
import { formatEth } from "@/lib/entity";
import { getDaoPredictionKey } from "@/lib/proposal-entity";

interface MarketCardProps {
  dao: string;
  proposalId: string;
  title: string;
  status: string;
  url?: string;
  votesFor?: number;
  votesAgainst?: number;
  quorum?: number;
  /** True when governance voting has ended (proposal executed/defeated/etc) */
  votingClosed?: boolean;
}

const OUTCOME_LABELS: Record<MarketOutcome, { label: string; color: string }> =
  {
    [MarketOutcome.Unresolved]: { label: "Active", color: "var(--ink-faint)" },
    [MarketOutcome.For]: { label: "Passed", color: "var(--ink)" },
    [MarketOutcome.Against]: { label: "Failed", color: "var(--ink-light)" },
    [MarketOutcome.Void]: { label: "Voided", color: "var(--ink-light)" },
  };

const DEFAULT_MARKET: ParsedMarketData = {
  forPool: BigInt(0),
  againstPool: BigInt(0),
  forStakers: 0,
  againstStakers: 0,
  forOddsBps: 5000,
  againstOddsBps: 5000,
  outcome: MarketOutcome.Unresolved,
  exists: false,
  totalPool: BigInt(0),
  forPercent: 50,
  againstPercent: 50,
};

const GOV_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  executed: { label: "Executed", color: "var(--ink)" },
  succeeded: { label: "Succeeded", color: "var(--ink)" },
  defeated: { label: "Defeated", color: "var(--ink-light)" },
  closed: { label: "Closed", color: "var(--ink-light)" },
  queued: { label: "Queued", color: "var(--ink-light)" },
};

export function MarketCard({
  dao,
  proposalId,
  title,
  status,
  url,
  votesFor,
  votesAgainst,
  quorum,
  votingClosed,
}: MarketCardProps) {
  const { address } = useAccount();
  const daoKey = getDaoPredictionKey(dao);

  const { data: marketRaw } = useReadContract({
    address: PREDICTION_MARKET_ADDRESS,
    abi: PREDICTION_MARKET_ABI,
    functionName: "getMarket",
    args: [daoKey, proposalId],
    chainId: PREDICTION_MARKET_CHAIN_ID,
  });

  const { data: positionRaw } = useReadContract({
    address: PREDICTION_MARKET_ADDRESS,
    abi: PREDICTION_MARKET_ABI,
    functionName: "getPosition",
    args: [daoKey, proposalId, address ?? ZERO_ADDRESS],
    chainId: PREDICTION_MARKET_CHAIN_ID,
    query: { enabled: !!address },
  });

  const market = marketRaw
    ? parseMarketData(
        marketRaw as readonly [
          bigint,
          bigint,
          bigint,
          bigint,
          bigint,
          bigint,
          number,
          boolean,
        ],
      )
    : null;
  const position = positionRaw
    ? parsePosition(positionRaw as readonly [bigint, bigint, boolean])
    : null;

  // Use actual market data if it exists. With no wagers there are no odds,
  // so the bar is replaced by a plain "no wagers yet" line.
  const displayMarket = market?.exists ? market : DEFAULT_MARKET;
  const hasWagers = displayMarket.totalPool > BigInt(0);
  const isResolved = displayMarket.outcome !== MarketOutcome.Unresolved;
  // Badge: use onchain outcome if resolved, else governance status if voting closed, else default
  const outcomeInfo = isResolved
    ? OUTCOME_LABELS[displayMarket.outcome]
    : votingClosed && GOV_STATUS_LABELS[status]
      ? GOV_STATUS_LABELS[status]
      : OUTCOME_LABELS[displayMarket.outcome];

  return (
    <div className="card card-pad lift">
      {/* Header */}
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-[var(--ink-faint)]">
            {dao} &bull; #{proposalId}
          </p>
          <h3 className="mt-1 font-headline text-[16px] font-bold leading-snug text-[var(--ink)]">
            {title.length > 80 ? title.slice(0, 77) + "..." : title}
          </h3>
        </div>
        <span
          className="shrink-0 text-[11px]"
          style={{ color: outcomeInfo.color }}
        >
          {outcomeInfo.label}
        </span>
      </div>

      {/* Odds bar */}
      {!hasWagers ? (
        <p className="mb-2 text-[12px] text-[var(--ink-faint)]">
          No wagers yet
        </p>
      ) : (
        <div className="mb-2">
          <div className="flex h-7 w-full overflow-hidden rounded-full bg-[var(--paper-dark)]">
            <div
              className="flex items-center justify-center bg-[var(--ink)] font-mono text-[9px] font-bold text-[var(--paper)] transition-all"
              style={{ width: `${displayMarket.forPercent}%` }}
            >
              {displayMarket.forPercent > 10
                ? `PASS ${displayMarket.forPercent.toFixed(0)}%`
                : ""}
            </div>
            <div
              className="flex items-center justify-center bg-[var(--paper-dark)] font-mono text-[9px] font-bold text-[var(--ink)] transition-all"
              style={{ width: `${displayMarket.againstPercent}%` }}
            >
              {displayMarket.againstPercent > 10
                ? `FAIL ${displayMarket.againstPercent.toFixed(0)}%`
                : ""}
            </div>
          </div>
        </div>
      )}

      {/* Pool info + governance votes */}
      <div className="mb-3 space-y-1 font-mono text-[10px] text-[var(--ink-faint)]">
        <div className="flex items-center justify-between">
          <span>
            {hasWagers &&
              `Pool: ${formatEth(displayMarket.totalPool)} • ${displayMarket.forStakers + displayMarket.againstStakers} stakers`}
          </span>
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-[var(--ink)]"
            >
              View &rarr;
            </a>
          )}
        </div>
        {(votesFor !== undefined || votesAgainst !== undefined) && (
          <div className="text-[8px]">
            Governance: {votesFor ?? 0} for / {votesAgainst ?? 0} against
            {quorum !== undefined && <span> (quorum: {quorum})</span>}
          </div>
        )}
        {!market?.exists && !votingClosed && (
          <div className="text-[8px] uppercase tracking-wider">
            First wager auto-creates the market onchain
          </div>
        )}
      </div>

      {/* User position */}
      {position && position.totalStake > BigInt(0) && (
        <div className="mb-3 rounded-xl bg-[var(--paper-tint)] px-3 py-2 font-mono text-[10px]">
          <span className="font-bold uppercase tracking-wider text-[var(--ink)]">
            Your Position:
          </span>
          {position.forStake > BigInt(0) && (
            <span className="ml-2 text-[var(--ink-light)]">
              PASS {formatEth(position.forStake)}
            </span>
          )}
          {position.againstStake > BigInt(0) && (
            <span className="ml-2 text-[var(--ink-light)]">
              FAIL {formatEth(position.againstStake)}
            </span>
          )}
          {position.claimed && (
            <span className="ml-2 text-[var(--ink-faint)]">(Claimed)</span>
          )}
        </div>
      )}

      {/* Inline wager UI — first stake auto-creates the market onchain */}
      {!isResolved && !votingClosed && (
        <InlineWager dao={daoKey} proposalId={proposalId} />
      )}

      {/* Voting closed but contract not yet resolved by operator */}
      {!isResolved && votingClosed && market?.exists && (
        <p className="py-2 text-center font-mono text-[9px] text-[var(--ink-faint)]">
          Voting ended &mdash; awaiting onchain resolution
        </p>
      )}

      {/* Claim button for resolved markets */}
      {isResolved &&
        position &&
        position.totalStake > BigInt(0) &&
        !position.claimed && (
          <ClaimButton dao={daoKey} proposalId={proposalId} />
        )}
    </div>
  );
}

// --- Inline Wager: 2-click flow (pick side → pick amount) --------------------

const QUICK_AMOUNTS = ["0.001", "0.005", "0.01"];

function InlineWager({ dao, proposalId }: { dao: string; proposalId: string }) {
  const { isConnected } = useAccount();
  const [side, setSide] = useState<"for" | "against" | null>(null);
  const { writeContract, data: txHash, isPending, error } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({
    hash: txHash,
    chainId: PREDICTION_MARKET_CHAIN_ID,
    query: { enabled: !!txHash },
  });

  if (!isConnected) {
    return (
      <p className="py-2 text-center font-mono text-[9px] text-[var(--ink-faint)]">
        Connect wallet to wager
      </p>
    );
  }

  if (isSuccess) {
    return (
      <div className="rounded-xl bg-[var(--paper-tint)] p-2 text-center font-mono text-[10px] font-bold text-[var(--ink)]">
        Wager placed.
      </div>
    );
  }

  function handleQuickStake(amount: string) {
    if (!side) return;
    writeContract({
      chainId: PREDICTION_MARKET_CHAIN_ID,
      address: PREDICTION_MARKET_ADDRESS,
      abi: PREDICTION_MARKET_ABI,
      functionName: "stake",
      args: [dao, proposalId, side === "for"],
      value: parseEther(amount),
    });
  }

  return (
    <div className="space-y-2">
      {/* Side selector: PASS / FAIL */}
      <div className="flex gap-2">
        <button
          onClick={() => setSide("for")}
          className={`h-9 flex-1 rounded-full font-mono text-[11px] font-bold uppercase tracking-wider transition-colors ${
            side === "for"
              ? "bg-[var(--ink)] text-[var(--paper)]"
              : "ctl text-[var(--ink-light)]"
          }`}
        >
          Pass
        </button>
        <button
          onClick={() => setSide("against")}
          className={`h-9 flex-1 rounded-full font-mono text-[11px] font-bold uppercase tracking-wider transition-colors ${
            side === "against"
              ? "bg-[var(--ink)] text-[var(--paper)]"
              : "ctl text-[var(--ink-light)]"
          }`}
        >
          Fail
        </button>
      </div>

      {/* Quick amount buttons — visible when side is selected */}
      {side && (
        <div className="flex gap-1">
          {QUICK_AMOUNTS.map((amt) => (
            <button
              key={amt}
              onClick={() => handleQuickStake(amt)}
              disabled={isPending || isConfirming}
              className="ctl h-8 flex-1 font-mono text-[10px] text-[var(--ink-light)] disabled:opacity-50"
            >
              {isPending || isConfirming ? "..." : `${amt} ETH`}
            </button>
          ))}
        </div>
      )}

      {/* Error display */}
      {error && (
        <p className="font-mono text-[8px] text-[var(--accent-red)]">
          {(error as { shortMessage?: string }).shortMessage || error.message}
        </p>
      )}
    </div>
  );
}

// --- Claim Button for resolved markets --------------------------------------

function ClaimButton({ dao, proposalId }: { dao: string; proposalId: string }) {
  const { writeContract, data: txHash, isPending } = useWriteContract();
  const { isLoading: isConfirming } = useWaitForTransactionReceipt({
    hash: txHash,
    chainId: PREDICTION_MARKET_CHAIN_ID,
    query: { enabled: !!txHash },
  });

  return (
    <button
      onClick={() =>
        writeContract({
          chainId: PREDICTION_MARKET_CHAIN_ID,
          address: PREDICTION_MARKET_ADDRESS,
          abi: PREDICTION_MARKET_ABI,
          functionName: "claim",
          args: [dao, proposalId],
        })
      }
      disabled={isPending || isConfirming}
      className="h-9 w-full rounded-full bg-[var(--ink)] font-mono text-[11px] uppercase tracking-wider text-[var(--paper)] transition-opacity hover:opacity-85 disabled:opacity-50"
    >
      {isPending
        ? "Signing..."
        : isConfirming
          ? "Confirming..."
          : "Claim Winnings"}
    </button>
  );
}
