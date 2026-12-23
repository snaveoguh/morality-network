"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { TickerStory } from "@/lib/impact";

// ============================================================================
// HEADER TICKER — the day's top stories by impact (lib/impact.ts), scrolling
// right to left under the masthead line.
//
// CSS animation only (.ticker in globals.css). Hover pauses it; keyboard
// focus stops it and lets the strip scroll so the focused link is in view.
// prefers-reduced-motion shows the first story, static. The second copy of
// the list exists only to make the loop seamless: hidden from assistive tech
// and out of the tab order.
// ============================================================================

const SECONDS_PER_STORY = 7;

function StoryList({ stories, copy }: { stories: TickerStory[]; copy?: boolean }) {
  return (
    <ul className="ticker-list" aria-hidden={copy || undefined}>
      {stories.map((s) => (
        <li key={s.id}>
          <Link
            href={s.href}
            tabIndex={copy ? -1 : undefined}
            className="text-[var(--ink)] hover:underline hover:underline-offset-4 focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ink)]"
          >
            {s.headline}
          </Link>
          {s.signals.length > 0 && (
            <span className="ml-1.5 font-mono text-[11px] text-[var(--ink-faint)]" title="Touches a Bearometer signal">
              <span className="sr-only">Bearometer: </span>
              {s.signals.join(" · ")}
            </span>
          )}
          <span aria-hidden className="ticker-sep text-[var(--ink-faint)]">
            ·
          </span>
        </li>
      ))}
    </ul>
  );
}

export function HeaderTicker() {
  const [stories, setStories] = useState<TickerStory[]>([]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/ticker", { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : { stories: [] }))
      .then((d: { stories?: TickerStory[] }) => setStories(d.stories ?? []))
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  return (
    <section
      aria-label="Today's top stories"
      className="ticker h-8 text-[13px] leading-8"
      // Focus stops the animation, which moves the link; bring it into view
      // once the strip has settled.
      onFocus={(e) => {
        const link = e.target;
        requestAnimationFrame(() => link.scrollIntoView({ block: "nearest", inline: "nearest" }));
      }}
    >
      {stories.length > 0 && (
        <div
          className="ticker-track"
          style={{ "--ticker-duration": `${stories.length * SECONDS_PER_STORY}s` } as React.CSSProperties}
        >
          <StoryList stories={stories} />
          <StoryList stories={stories} copy />
        </div>
      )}
    </section>
  );
}
