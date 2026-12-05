"use client";

import type { NewsdeskEnrichedSignal } from "@/lib/trading/signals";

interface SignalDashboardProps {
  signals: NewsdeskEnrichedSignal[];
}

function directionArrow(direction: string): { symbol: string; className: string } {
  // One ink colour (brand: no red/green meaning); the arrow carries direction.
  switch (direction) {
    case "bullish":  return { symbol: "\u25B2", className: "text-[var(--ink)]" };
    case "bearish":  return { symbol: "\u25BC", className: "text-[var(--ink-light)]" };
    default:         return { symbol: "\u00B7", className: "text-[var(--ink-faint)]" };
  }
}

function scoreBarWidth(score: number, maxScore: number): string {
  if (maxScore <= 0) return "0%";
  return `${Math.min(100, (score / maxScore) * 100)}%`;
}

function scoreColor(score: number): string {
  if (score >= 1.5) return "bg-[var(--ink)]";
  if (score >= 0.8) return "bg-[var(--ink-light)]";
  return "bg-[var(--ink-faint)]";
}

/** Suggested action as plain small text (no badges). */
function actionLabel(action: string | undefined): string | null {
  switch (action) {
    case "enter-long":  return "Enter long";
    case "enter-short": return "Enter short";
    case "exit":        return "Exit";
    case "hold":        return "Hold";
    default:            return null;
  }
}

export function SignalDashboard({ signals }: SignalDashboardProps) {
  if (signals.length === 0) {
    return (
      <div className="card card-pad py-10 text-center">
        <p className="font-body-serif text-sm italic text-[var(--ink-faint)]">
          No qualifying signals. Editorials with market impact analysis will
          appear here as they are generated.
        </p>
      </div>
    );
  }

  const maxScore = Math.max(...signals.map((s) => s.score), 0.1);

  return (
    <section aria-label="Active signals">
      {/* Header */}
      <div className="mb-3 flex items-baseline gap-3 px-1">
        <h2 className="news-label text-[20px] leading-tight text-[var(--ink)]">
          Active Signals
        </h2>
        <span className="text-[12px] text-[var(--ink-faint)]">
          {signals.length} ticker{signals.length !== 1 ? "s" : ""}
        </span>
        <span className="ml-auto text-[12px] text-[var(--ink-faint)]">
          Long + Short
        </span>
      </div>

      {/* Signal rows: one card per ticker, laid out by container width */}
      <div className="grid gap-3 lg:grid-cols-2">
        {signals.map((signal) => {
          const arrow = directionArrow(signal.direction);
          const isConflicted = signal.contradictionPenalty > 0.3;
          const action = actionLabel(signal.suggestedAction);

          return (
            <article
              key={signal.symbol}
              className="card card-pad lift flex items-start gap-3"
            >
              {/* Direction arrow */}
              <span className={`mt-1 font-mono text-sm font-bold ${arrow.className}`}>
                {arrow.symbol}
              </span>

              {/* Main content */}
              <div className="min-w-0 flex-1">
                {/* Ticker + direction + action + contradiction */}
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-mono text-[20px] font-bold uppercase leading-none tracking-wide text-[var(--ink)]">
                    {signal.symbol}
                  </span>
                  <span className="text-[12px] capitalize text-[var(--ink-faint)]">
                    {signal.direction}
                    {action && <> &middot; {action}</>}
                  </span>
                  {isConflicted && (
                    <span
                      className="text-[12px] text-[var(--ink-light)]"
                      title={`Contradiction penalty: ${Math.round(signal.contradictionPenalty * 100)}% \u2014 sources disagree on direction`}
                    >
                      &#9889; {Math.round(signal.contradictionPenalty * 100)}% conflict
                    </span>
                  )}
                  <span className="ml-auto font-mono text-[22px] leading-none text-[var(--ink)]">
                    {signal.score.toFixed(2)}
                  </span>
                </div>

                {/* Score bar */}
                <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--paper-dark)]">
                  <div
                    className={`h-full rounded-full transition-all ${scoreColor(signal.score)}`}
                    style={{ width: scoreBarWidth(signal.score, maxScore) }}
                  />
                </div>

                {/* Weight breakdown */}
                <div className="mt-1.5 flex flex-wrap gap-x-3 font-mono text-[10px] text-[var(--ink-faint)]">
                  <span>
                    Bull {signal.bullishWeight.toFixed(2)}
                  </span>
                  <span>
                    Bear {signal.bearishWeight.toFixed(2)}
                  </span>
                  <span>
                    Raw {signal.rawScore >= 0 ? "+" : ""}{signal.rawScore.toFixed(2)}
                  </span>
                  <span className="ml-auto">
                    from {signal.observations} article{signal.observations !== 1 ? "s" : ""}
                    {signal.synthesisConfidence != null && (
                      <> &middot; {Math.round(signal.synthesisConfidence * 100)}% conf</>
                    )}
                  </span>
                </div>

                {/* Supporting claims */}
                {signal.supportingClaims.length > 0 && (
                  <div className="mt-3 space-y-1">
                    {signal.supportingClaims.map((claim, i) => (
                      <p
                        key={i}
                        className="font-body-serif text-[13px] italic leading-relaxed text-[var(--ink-light)]"
                      >
                        &ldquo;{claim}&rdquo;
                      </p>
                    ))}
                  </div>
                )}

                {/* Newsdesk narrative (LLM synthesis — only when present) */}
                {signal.narrative && (
                  <div className="mt-3 rounded-xl bg-[var(--paper-tint)] px-3 py-2">
                    <p className="font-body-serif text-[13px] leading-relaxed text-[var(--ink)]">
                      {signal.narrative}
                    </p>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Footer */}
      <p className="mt-4 px-1 text-[11px] text-[var(--ink-faint)]">
        Signals aggregated from editorial archive &middot; 48h exponential
        decay &middot; Contradiction-dampened &middot; Long + Short
      </p>
    </section>
  );
}
