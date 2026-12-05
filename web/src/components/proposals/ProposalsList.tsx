"use client";

import { useState } from "react";
import { isDelegationActivityProposal, type Proposal } from "@/lib/governance";
import { ProposalRow } from "./ProposalRow";

interface ProposalsListProps {
  proposals: Proposal[];
}

type StatusFilter =
  | "all"
  | "active"
  | "activity"
  | "candidates"
  | "pending"
  | "petitions"
  | "bills"
  | "parliament"
  | "hyperliquid"
  | "closed";

export function ProposalsList({ proposals }: ProposalsListProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");

  const filtered = proposals.filter((p) => {
    if (statusFilter === "active" && p.status !== "active") return false;
    if (statusFilter === "activity" && !isDelegationActivityProposal(p)) return false;
    if (statusFilter === "candidates" && p.status !== "candidate") return false;
    if (statusFilter === "pending" && p.status !== "pending") return false;
    if (statusFilter === "petitions" && p.source !== "uk-petition") return false;
    if (statusFilter === "bills" && p.source !== "uk-bill") return false;
    if (statusFilter === "parliament" && p.source !== "parliament") return false;
    if (statusFilter === "hyperliquid" && p.source !== "hyperliquid") return false;
    if (
      statusFilter === "closed" &&
      !["closed", "defeated", "executed", "succeeded"].includes(p.status)
    )
      return false;

    if (search) {
      const q = search.toLowerCase();
      if (
        !p.title.toLowerCase().includes(q) &&
        !p.dao.toLowerCase().includes(q) &&
        !p.proposer.toLowerCase().includes(q)
      )
        return false;
    }

    return true;
  });

  const activeCount = proposals.filter((p) => p.status === "active").length;
  const activityCount = proposals.filter((p) => isDelegationActivityProposal(p)).length;
  const candidateCount = proposals.filter((p) => p.status === "candidate").length;
  const parliamentCount = proposals.filter((p) => p.source === "parliament").length;
  const petitionCount = proposals.filter((p) => p.source === "uk-petition").length;
  const billCount = proposals.filter((p) => p.source === "uk-bill").length;
  const hyperliquidCount = proposals.filter((p) => p.source === "hyperliquid").length;

  return (
    <div>
      {/* Stats bar — soft pills */}
      <div className="mb-5 flex flex-wrap items-center gap-3 font-mono text-[10px] uppercase tracking-wider">
        <span className="flex items-center gap-1.5 rounded-full bg-[var(--surface)] px-3 py-1.5 shadow-[var(--shadow-1)]">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--ink)]" />
          <span className="font-bold text-[var(--ink)]">{activeCount} Active</span>
        </span>
        {candidateCount > 0 && (
          <span className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-[var(--ink-light)] shadow-[var(--shadow-1)]">
            {candidateCount} Candidates
          </span>
        )}
        {activityCount > 0 && (
          <span className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-[var(--ink-light)] shadow-[var(--shadow-1)]">
            {activityCount} Activity
          </span>
        )}
        {petitionCount > 0 && (
          <span className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-[var(--ink-light)] shadow-[var(--shadow-1)]">
            🇬🇧 {petitionCount} Petitions
          </span>
        )}
        {billCount > 0 && (
          <span className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-[var(--ink-light)] shadow-[var(--shadow-1)]">
            🇬🇧 {billCount} Bills
          </span>
        )}
        {parliamentCount > 0 && (
          <span className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-[var(--ink-light)] shadow-[var(--shadow-1)]">
            🇬🇧 {parliamentCount} Parliament
          </span>
        )}
        {hyperliquidCount > 0 && (
          <span className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-[var(--ink-light)] shadow-[var(--shadow-1)]">
            💧 {hyperliquidCount} Hyperliquid
          </span>
        )}
        <span className="text-[var(--ink-faint)]">
          {proposals.length} Total
        </span>
      </div>

      {/* Filters — pipe-separated + search */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5 text-[12px]">
        {(
          [
            ["all", "All"],
            ["active", "Active"],
            ["activity", "Activity"],
            ["candidates", "Candidates"],
            ["petitions", "Petitions"],
            ["bills", "Bills"],
            ["parliament", "Parliament"],
            ["hyperliquid", "Hyperliquid"],
            ["pending", "Pending"],
            ["closed", "Closed"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            onClick={() => setStatusFilter(value)}
            aria-pressed={statusFilter === value}
            className={`h-8 rounded-full px-3 transition-colors ${
              statusFilter === value
                ? "bg-[var(--ink)] text-[var(--paper)]"
                : "ctl text-[var(--ink-light)]"
            }`}
          >
            {label}
          </button>
        ))}

        <input
          type="text"
          placeholder="Search..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="ml-auto h-9 w-full rounded-full bg-[var(--surface)] px-4 text-[13px] text-[var(--ink)] shadow-[var(--shadow-1)] outline-none transition-shadow placeholder:text-[var(--ink-faint)] focus:shadow-[var(--shadow-2)] sm:w-56"
        />
      </div>

      {/* Proposal rows */}
      <div className="card">
        {filtered.length === 0 ? (
          <div className="py-12 text-center font-body-serif text-sm italic text-[var(--ink-faint)]">
            No proposals match your filters.
          </div>
        ) : (
          filtered.map((proposal) => (
            <ProposalRow key={proposal.id} proposal={proposal} />
          ))
        )}
      </div>
    </div>
  );
}
