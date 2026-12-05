"use client";

import { useState } from "react";
import Link from "next/link";
import { EntityType } from "@/lib/contracts";
import { entityTypeLabel } from "@/lib/entity";
import {
  BIAS_LABELS,
  FACTUALITY_LABELS,
  type BiasRating,
  type FactualityRating,
} from "@/lib/bias";

interface LeaderboardEntry {
  rank: number;
  entityHash: string;
  identifier: string;
  entityType: EntityType;
  itemCount: number;
  activeCount?: number;
  logo?: string;
  biasRating?: string | null;
  factuality?: string | null;
  categories?: string[];
}

interface LeaderboardTableProps {
  entries: LeaderboardEntry[];
}

type Filter = "all" | "sources" | "governance";

const FILTERS: { label: string; value: Filter }[] = [
  { label: "All", value: "all" },
  { label: "News sources", value: "sources" },
  { label: "Governance", value: "governance" },
];

const TH =
  "px-3 py-2.5 text-left text-[12px] font-medium text-[var(--ink-faint)]";

function biasLabel(bias?: string | null): string {
  return bias ? BIAS_LABELS[bias as BiasRating] ?? bias : "—";
}

function factualityLabel(f?: string | null): string {
  return f ? FACTUALITY_LABELS[f as FactualityRating] ?? f : "—";
}

export function LeaderboardTable({ entries }: LeaderboardTableProps) {
  const [filter, setFilter] = useState<Filter>("all");

  const filtered = entries.filter((e) =>
    filter === "all"
      ? true
      : filter === "sources"
        ? e.entityType === EntityType.DOMAIN
        : e.entityType !== EntityType.DOMAIN,
  );

  return (
    <div>
      <h2 className="news-label mb-1 px-1 text-[22px] leading-tight text-[var(--ink)]">
        What we track
      </h2>
      <p className="mb-3 max-w-3xl px-1 text-[13px] text-[var(--ink-faint)]">
        News sources in the live feed, with their published bias and factuality ratings,
        and the governance bodies whose proposals we follow. Counts come from the latest crawl.
        Tap any row to rate it onchain.
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[12px]">
        {FILTERS.map((f) => (
          <button
            key={f.value}
              onClick={() => setFilter(f.value)}
            aria-pressed={filter === f.value}
            className={`h-8 rounded-full px-3.5 transition-colors ${
              filter === f.value
                ? "bg-[var(--ink)] text-[var(--paper)]"
                : "ctl text-[var(--ink-light)]"
            }`}
            >
              {f.label}
            </button>
        ))}
        <span className="ml-auto px-1 text-[var(--ink-faint)]">{filtered.length} tracked</span>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr>
              <th className={TH}>Name</th>
              <th className={`${TH} hidden @md:table-cell`}>Bias</th>
              <th className={`${TH} hidden @xl:table-cell`}>Factuality</th>
              <th className={`${TH} text-right`}>In feed</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((entry) => {
              const isSource = entry.entityType === EntityType.DOMAIN;
              return (
                <tr
                  key={entry.entityHash}
                  className="transition-colors hover:bg-[var(--paper-tint)]"
                >
                  <td className="px-3 py-2.5">
                    <Link href={buildEntityHref(entry)} className="group flex items-center gap-2">
                      {entry.logo && (
                        <img
                          src={entry.logo}
                          alt=""
                          className="newspaper-img h-4 w-4 rounded-full"
                          loading="lazy"
                        />
                      )}
                      <span className="max-w-[240px] truncate font-headline-serif text-sm font-semibold text-[var(--ink)] transition-colors group-hover:underline">
                        {entry.identifier}
                      </span>
                    </Link>
                    <div className="mt-0.5 text-[11px] text-[var(--ink-faint)]">
                      {isSource
                        ? (entry.categories ?? []).slice(0, 3).join(" · ")
                        : "Governance"}
                    </div>
                  </td>
                  <td className="hidden px-3 py-2.5 text-xs text-[var(--ink-light)] @md:table-cell">
                    {isSource ? biasLabel(entry.biasRating) : "—"}
                  </td>
                  <td className="hidden px-3 py-2.5 text-xs text-[var(--ink-light)] @xl:table-cell">
                    {isSource ? factualityLabel(entry.factuality) : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs text-[var(--ink-light)]">
                    {isSource
                      ? `${entry.itemCount} ${entry.itemCount === 1 ? "story" : "stories"}`
                      : `${entry.itemCount} proposals${entry.activeCount ? ` · ${entry.activeCount} open` : ""}`}
                  </td>
                </tr>
              );
            })}

            {filtered.length === 0 && (
              <tr>
                <td
                  colSpan={4}
                  className="px-4 py-12 text-center font-body-serif text-sm italic text-[var(--ink-faint)]"
                >
                  The feed is still loading. Try again in a minute.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function buildEntityHref(entry: LeaderboardEntry): string {
  const params = new URLSearchParams({
    title: entry.identifier,
    source: "Universal Ledger",
    type: entityTypeLabel(entry.entityType).toLowerCase(),
  });

  const descriptionParts = [
    entry.categories?.length ? entry.categories.slice(0, 3).join(", ") : null,
    entry.biasRating ? `bias: ${entry.biasRating}` : null,
    entry.factuality ? `factuality: ${entry.factuality}` : null,
  ].filter(Boolean);

  if (descriptionParts.length > 0) {
    params.set("description", descriptionParts.join(" · "));
  }

  return `/entity/${entry.entityHash}?${params.toString()}`;
}