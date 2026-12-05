"use client";

import { useState, useEffect } from "react";
import { SentimentBar } from "./SentimentBar";
import {
  sentimentLabel,
  trendArrowPercent,
  formatPercentTrend,
} from "@/lib/sentiment";

type TrendRange = "1D" | "3D" | "1W" | "1M";
const RANGES: TrendRange[] = ["1D", "3D", "1W", "1M"];

interface BoundaryEntry {
  g: number;
  s: Record<string, number>;
}

interface GlobalIndexCardProps {
  globalScore: number;
  globalTrend: number;
  feedItemsScanned: number;
  eventCount?: number;
  topicCount: number;
  generatedAt: string;
  sourceRegistrySize?: number;
  queuedCrawlTargets?: number;
}

export function GlobalIndexCard({
  globalScore,
  globalTrend,
  feedItemsScanned,
  eventCount,
  topicCount,
  generatedAt,
  sourceRegistrySize,
  queuedCrawlTargets,
}: GlobalIndexCardProps) {
  const label = sentimentLabel(globalScore);

  // ── Time-range tabs ──────────────────────────────────────────────────────
  const [range, setRange] = useState<TrendRange>("1D");
  const [boundaries, setBoundaries] = useState<Record<
    TrendRange,
    BoundaryEntry | null
  > | null>(null);

  useEffect(() => {
    fetch("/api/sentiment/history")
      .then((res) => res.json())
      .then((data) => setBoundaries(data.boundaries))
      .catch(() => {});
  }, []);

  // Compute percentage trend for selected range
  const pastScore = boundaries?.[range]?.g ?? null;
  const pctTrend =
    pastScore !== null && pastScore !== 0
      ? ((globalScore - pastScore) / pastScore) * 100
      : null;

  const arrow = trendArrowPercent(pctTrend);
  const trendText = formatPercentTrend(pctTrend);

  const trendColor =
    pctTrend !== null && pctTrend > 1
      ? "text-[var(--ink)]"
      : pctTrend !== null && pctTrend < -1
        ? "text-[var(--ink-light)]"
        : "text-[var(--ink-faint)]";

  const formattedTime = new Date(generatedAt).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });

  return (
    <div className="card card-pad">
      <p className="mb-2 text-[12px] text-[var(--ink-faint)]">
        Global Morality Index
      </p>

      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <span className="font-headline text-[56px] leading-none text-[var(--ink)] @md:text-[72px]">
          {globalScore}
        </span>
        <div className="mb-1">
          <p className="font-body-serif text-lg italic text-[var(--ink-light)]">
            {label}
          </p>
          <p className={`font-mono text-sm font-bold ${trendColor}`}>
            {arrow} {trendText}
          </p>
        </div>
      </div>

      {/* Time-range tabs */}
      <div className="mt-4 flex items-center gap-1.5 font-mono text-[11px]" role="tablist" aria-label="Trend range">
        {RANGES.map((r) => (
          <button
            key={r}
            role="tab"
            aria-selected={range === r}
            onClick={() => setRange(r)}
            className={`h-7 rounded-full px-3 transition-colors ${
              range === r
                ? "bg-[var(--ink)] text-[var(--paper)]"
                : "ctl text-[var(--ink-light)]"
            }`}
          >
            {r}
          </button>
        ))}
      </div>

      <SentimentBar
        score={globalScore}
        height={8}
        showLabels
        className="mt-4"
      />

      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--ink-faint)]">
        <span>
          {eventCount ?? feedItemsScanned}{" "}
          {eventCount ? "events" : "articles"} scanned
        </span>
        {eventCount ? (
          <>
            <span>&middot;</span>
            <span>{feedItemsScanned} raw articles</span>
          </>
        ) : null}
        <span>&middot;</span>
        <span>{topicCount} topics tracked</span>
        {sourceRegistrySize ? (
          <>
            <span>&middot;</span>
            <span>{sourceRegistrySize} sources in registry</span>
          </>
        ) : null}
        {queuedCrawlTargets !== undefined ? (
          <>
            <span>&middot;</span>
            <span>{queuedCrawlTargets} crawl targets queued</span>
          </>
        ) : null}
        <span>&middot;</span>
        <span>Updated {formattedTime}</span>
      </div>
    </div>
  );
}
