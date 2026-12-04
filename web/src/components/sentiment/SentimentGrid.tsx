"use client";

import { useState } from "react";
import { SentimentBar } from "./SentimentBar";
import { sentimentLabel, trendArrow, type TopicSentimentResult } from "@/lib/sentiment";

type Filter = "all" | "asset" | "thematic";

interface SentimentGridProps {
  topics: TopicSentimentResult[];
}

const SIGNAL_LABELS: Record<string, string> = {
  sentimentScore: "Sentiment",
  severityScore: "Severity",
  volumeScore: "Velocity",
  contradictionScore: "Consensus",
  marketScore: "Market",
  biasSpreadScore: "Bias Spread",
};

export function SentimentGrid({ topics }: SentimentGridProps) {
  const [filter, setFilter] = useState<Filter>("all");

  const filtered =
    filter === "all"
      ? topics
      : topics.filter((t) => t.category === filter);

  const filters: { value: Filter; label: string }[] = [
    { value: "all", label: "All" },
    { value: "asset", label: "Assets" },
    { value: "thematic", label: "Thematic" },
  ];

  return (
    <div>
      {/* Filter tabs */}
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[13px]" role="tablist" aria-label="Filter topics">
          {filters.map((f) => (
            <button
              key={f.value}
              role="tab"
              aria-selected={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={`h-8 rounded-full px-3.5 transition-colors ${
                filter === f.value
                  ? "bg-[var(--ink)] text-[var(--paper)]"
                  : "ctl text-[var(--ink-light)]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <span className="text-[12px] text-[var(--ink-faint)]">
          {filtered.length} topics
        </span>
      </div>

      {/* Topic grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filtered
          .sort((a, b) => b.articleCount - a.articleCount)
          .map((topic) => (
            <TopicCard key={topic.slug} topic={topic} />
          ))}
      </div>
    </div>
  );
}

function TopicCard({ topic }: { topic: TopicSentimentResult }) {
  const arrow = trendArrow(topic.trend);
  const label = sentimentLabel(topic.score);
  const trendColor =
    topic.trend > 3
      ? "text-[var(--ink)]"
      : topic.trend < -3
        ? "text-[var(--ink-light)]"
        : "text-[var(--ink-faint)]";

  return (
    <div className="card card-pad lift">
      {/* Header */}
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-base">{topic.symbol}</span>
          <span className="text-[13px] font-bold text-[var(--ink)]">
            {topic.displayName}
          </span>
        </div>
        <span
          className={`text-[11px] capitalize ${
            topic.category === "asset"
              ? "text-[var(--ink)]"
              : "text-[var(--ink-faint)]"
          }`}
        >
          {topic.category}
        </span>
      </div>

      {/* Score + trend */}
      <div className="mb-2 flex items-end gap-2 sm:gap-3">
        <span className="font-headline text-[34px] leading-none text-[var(--ink)]">
          {topic.score}
        </span>
        {topic.trend !== 0 && (
          <span className={`font-mono text-[10px] font-bold sm:text-xs ${trendColor}`}>
            {arrow} {topic.trend > 0 ? "+" : ""}{topic.trend}
          </span>
        )}
        <span className="ml-auto font-body-serif text-[10px] italic text-[var(--ink-faint)] sm:text-xs">
          {label}
        </span>
      </div>

      {/* Bar */}
      <SentimentBar score={topic.score} height={5} className="mb-2" />

      {/* Meta */}
      <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--ink-faint)]">
        <span>{topic.eventCount ?? topic.articleCount} {topic.eventCount ? "events" : "articles"}</span>
        {topic.eventCount ? (
          <>
            <span>&middot;</span>
            <span>{topic.articleCount} articles</span>
          </>
        ) : null}
        <span>&middot;</span>
        <span>{topic.sourceCount} sources</span>
      </div>

      <div className="mt-3 space-y-2 rounded-xl bg-[var(--paper-tint)] p-3">
        <p className="text-[11px] font-bold text-[var(--ink-light)]">
          Signal Breakdown
        </p>
        {Object.entries(SIGNAL_LABELS).map(([key, signalLabel]) => {
          const value = topic.signals[key as keyof typeof topic.signals];
          if (value === null || value === undefined) return null;
          const numValue = typeof value === "number" ? value : 0;
          const isSeverity = key === "severityScore";
          // One ink colour; heavy severity reads darker, not red.
          const barColor = isSeverity && numValue > 50
            ? "bg-[var(--ink)]"
            : "bg-[var(--ink-light)]";
          return (
            <div key={key} className="flex items-center gap-2">
              <span className="w-20 text-[11px] text-[var(--ink-faint)]">
                {signalLabel}
              </span>
              <div className="flex-1">
                <div className="relative h-1 w-full overflow-hidden rounded-full bg-[var(--paper-dark)]">
                  <div
                    className={`absolute inset-y-0 left-0 rounded-full ${barColor}`}
                    style={{ width: `${numValue}%` }}
                  />
                </div>
              </div>
              <span className="w-6 text-right font-mono text-[11px] text-[var(--ink-light)]">
                {Math.round(numValue)}
              </span>
            </div>
          );
        })}

        {topic.topSources.length > 0 && (
          <div className="mt-2">
            <p className="text-[11px] text-[var(--ink-faint)]">
              Top sources: {topic.topSources.join(" / ")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
