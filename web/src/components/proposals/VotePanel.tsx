"use client";

import { useState } from "react";
import { useAccount, useReadContract, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import type { Proposal } from "@/lib/governance";
import { PROPOSAL_VOTING_ABI, PROPOSAL_VOTING_ADDRESS, NOUNS_TOKEN_ADDRESS, CONTRACTS_CHAIN_ID } from "@/lib/contracts";
import { getDaoPredictionKey } from "@/lib/proposal-entity";

interface VotePanelProps {
  proposal: Proposal;
}

// Minimal ERC721 balanceOf for checking Noun ownership
const NOUNS_BALANCE_ABI = [
  {
    type: "function",
    name: "balanceOf",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
    stateMutability: "view",
  },
] as const;

export function VotePanel({ proposal }: VotePanelProps) {
  const { address, isConnected } = useAccount();
  const [selectedVote, setSelectedVote] = useState<0 | 1 | 2 | null>(null);
  const [reason, setReason] = useState("");
  const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
  const votingAvailable = PROPOSAL_VOTING_ADDRESS !== ZERO_ADDRESS;

  // Check if user holds a Noun
  const { data: nounBalance } = useReadContract({
    address: NOUNS_TOKEN_ADDRESS,
    abi: NOUNS_BALANCE_ABI,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: 1,
    query: { enabled: !!address },
  });

  const isNounHolder = nounBalance != null && nounBalance > BigInt(0);

  const daoKey = getDaoPredictionKey(proposal.dao);

  const proposalId =
    Number.isFinite(proposal.proposalNumber) && proposal.proposalNumber != null
      ? String(proposal.proposalNumber)
      : proposal.id;

  const { data: daoResolvableData } = useReadContract({
    address: PROPOSAL_VOTING_ADDRESS,
    abi: PROPOSAL_VOTING_ABI,
    functionName: "isDaoResolvable",
    args: [daoKey],
    chainId: CONTRACTS_CHAIN_ID,
    query: { enabled: votingAvailable },
  });

  const isDaoResolvable = daoResolvableData === true;

  const { data: existingVote } = useReadContract({
    address: PROPOSAL_VOTING_ADDRESS,
    abi: PROPOSAL_VOTING_ABI,
    functionName: "getVote",
    args: [daoKey, proposalId, address || ZERO_ADDRESS],
    chainId: CONTRACTS_CHAIN_ID,
    query: { enabled: votingAvailable && !!address },
  });

  const hasVoted = existingVote ? (existingVote as any)[3] === true : false;

  const { data: txHash, writeContract, isPending } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({
    hash: txHash,
    chainId: CONTRACTS_CHAIN_ID,
    query: { enabled: !!txHash },
  });

  const handleVote = () => {
    if (selectedVote === null || !isConnected || !votingAvailable) return;
    writeContract({
      chainId: CONTRACTS_CHAIN_ID,
      address: PROPOSAL_VOTING_ADDRESS,
      abi: PROPOSAL_VOTING_ABI,
      functionName: "castVote",
      args: [daoKey, proposalId, selectedVote, reason],
    });
  };

  const isVoting = isPending || isConfirming;

  // Voting contract not deployed on this network: hide the panel.
  if (!votingAvailable) return null;

  return (
    <div className="card card-pad">
      <h3 className="news-label text-[17px] leading-tight text-[var(--ink)]">
        Signal Vote
      </h3>
      <p className="mt-0.5 font-mono text-[8px] text-[var(--ink-faint)]">
        Cast your interpretation on this proposal via MO
      </p>

      <div className="mt-3">
        {!votingAvailable ? (
          <p className="py-4 text-center font-mono text-[10px] text-[var(--ink-faint)]">
            Voting contract not deployed on this network
          </p>
        ) : !isConnected ? (
          <p className="py-4 text-center font-mono text-[10px] text-[var(--ink-faint)]">
            Connect wallet to vote
          </p>
        ) : hasVoted ? (
          <p className="py-4 text-center font-mono text-[10px] font-bold text-[var(--ink)]">
            You already voted on this proposal
          </p>
        ) : isSuccess ? (
          <p className="py-4 text-center font-mono text-[10px] font-bold text-[var(--ink)]">
            Vote cast successfully
          </p>
        ) : (
          <>
            {/* Noun holder badge */}
            {isNounHolder ? (
              <div className="mb-3 flex items-center gap-2 px-2 py-1.5 bg-[var(--paper-tint)] rounded-xl">
                <span className="text-xs">⌐◨-◨</span>
                <div>
                  <p className="font-mono text-[9px] font-bold text-[var(--ink)]">
                    Noun Holder
                  </p>
                  <p className="font-mono text-[8px] text-[var(--ink-faint)]">
                    {isDaoResolvable
                      ? "Gas refund eligible for this onchain proposal"
                      : "No gas refund for this source"}
                  </p>
                </div>
              </div>
            ) : (
              <div className="mb-3 flex items-center gap-2 px-2 py-1.5 bg-[var(--paper-tint)] rounded-xl">
                <span className="text-[10px] text-[var(--ink-faint)]">⌐◨-◨</span>
                <div>
                  <p className="font-mono text-[9px] text-[var(--ink-faint)]">
                    Non-holder vote
                  </p>
                  <p className="font-mono text-[8px] text-[var(--ink-faint)]">
                    Standard gas fee applies
                  </p>
                </div>
              </div>
            )}

            {/* Vote buttons — pipe-style inline */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[12px]">
              {(
                [
                  [1, "For"],
                  [0, "Against"],
                  [2, "Abstain"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                    onClick={() => setSelectedVote(value as 0 | 1 | 2)}
                  aria-pressed={selectedVote === value}
                  className={`h-8 rounded-full px-3.5 transition-colors ${
                    selectedVote === value
                      ? "bg-[var(--ink)] text-[var(--paper)]"
                      : "ctl text-[var(--ink-light)]"
                  }`}
                  >
                    {label}
                  </button>
              ))}
            </div>

            {/* Reason */}
            <textarea
              placeholder="Reason (optional)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              className="mb-3 w-full resize-none px-2 py-1.5 font-body-serif text-xs text-[var(--ink)] placeholder-[var(--ink-faint)] outline-none transition-colors rounded-2xl bg-[var(--surface)] shadow-[var(--shadow-1)]"
            />

            {/* Submit */}
            <button
              onClick={handleVote}
              disabled={selectedVote === null || isVoting}
              className={`w-full py-2 font-mono text-[10px] font-bold uppercase tracking-[0.15em] transition-all rounded-full ${
                selectedVote === null
                  ? "cursor-not-allowed bg-[var(--paper-dark)] text-[var(--ink-faint)]"
                  : isVoting
                    ? "cursor-wait bg-[var(--paper-dark)] text-[var(--ink-faint)]"
                    : "bg-[var(--ink)] text-[var(--paper)] hover:opacity-85"
              }`}
            >
              {isVoting
                ? "Voting..."
                : selectedVote === null
                  ? "Select a vote"
                  : `Cast ${selectedVote === 1 ? "For" : selectedVote === 0 ? "Against" : "Abstain"} Vote`}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
