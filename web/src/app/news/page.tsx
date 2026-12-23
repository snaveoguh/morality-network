import { Suspense } from "react";
import type { Metadata } from "next";
import { PooterTheme } from "@/components/PooterTheme";
import { MastheadSkeleton } from "@/components/layout/MastheadSkeleton";
import { FeedSkeleton } from "@/components/feed/FeedSkeleton";
import { AsyncMasthead } from "@/components/layout/AsyncMasthead";
import { AsyncFeed } from "@/components/feed/AsyncFeed";
import { LedgerStrip, LedgerCardsSkeleton } from "@/components/ledger/LedgerStrip";
import { RecordBand, RecordBandSkeleton, RECORD_LINE } from "@/components/ledger/RecordBand";
import { FrontGrid } from "@/components/feed/FrontFeed";
import { AsyncPoliticsSlider, PoliticsSliderSkeleton } from "@/components/feed/AsyncPoliticsSlider";
import { AsyncSignals, SignalsSkeleton } from "@/components/feed/AsyncSignals";
import { AsyncCommentary, CommentarySkeleton } from "@/components/feed/AsyncCommentary";
import { AsyncDayBrief } from "@/components/brief/AsyncDayBrief";
import { DayBriefSkeleton } from "@/components/brief/DayBrief";
import { TrendingCoins, TrendingCoinsSkeleton } from "@/components/coins/TrendingCoins";
import { SITE_URL, withBrand } from "@/lib/brand";

export const revalidate = 900; // 15 min ISR (was 60s — $70+/mo savings)
export const maxDuration = 30;

// ============================================================================
// NEWS (/news) — instant shell, data streams in via Suspense. This was the
// front page until 2026-12-22, when the finds took its place.
//
// "Your day" opens the page: an AI rundown of the last 24 hours with topic
// chips and a box to ask about the news (components/brief). A politics
// slider follows (UK politics, or global politics relevant
// to the UK, with images; it refreshes as stories come in). The record
// follows: the Accountability record band (corrections, PMQs
// claims, pledges) sits above everything, then the Claim Ledger cards, then
// the news, signals and commentary.
//
// The page shell (PooterTheme + skeleton placeholders) renders immediately.
// AsyncMasthead, AsyncFeed and LedgerStrip are async server components that
// fetch data independently — each streams into its Suspense boundary as soon
// as ready.
//
// Result: user sees the newspaper layout + lofi skeletons in <100ms,
// content fills in progressively over the next few seconds.
// ============================================================================

export const metadata: Metadata = {
  title: withBrand("News"),
  description: RECORD_LINE,
  alternates: { canonical: `${SITE_URL}/news` },
};

export default function NewsPage() {
  // Independent Suspense boundaries share one grid: the feed's blocks, the
  // lead story, the ledger rail, the Bearometer signals and the commentary
  // column each place themselves (see FrontFeed). The record band sits above
  // the grid. On phone the ledger cards are lifted to the top of the grid so
  // they follow the band; from 1024 they stay the right-hand rail beside the
  // lead (display: contents keeps their grid placement).
  return (
    <>
      <PooterTheme />
      <Suspense fallback={<DayBriefSkeleton />}>
        <AsyncDayBrief />
      </Suspense>
      <Suspense fallback={<PoliticsSliderSkeleton />}>
        <AsyncPoliticsSlider />
      </Suspense>
      <Suspense fallback={<RecordBandSkeleton />}>
        <RecordBand />
      </Suspense>
      <Suspense fallback={<TrendingCoinsSkeleton />}>
        <TrendingCoins />
      </Suspense>
      <FrontGrid>
        <Suspense fallback={<FeedSkeleton />}>
          <AsyncFeed />
        </Suspense>
        <Suspense fallback={<MastheadSkeleton />}>
          <AsyncMasthead />
        </Suspense>
        <div className="contents max-lg:[&>section]:-order-1">
          <Suspense fallback={<LedgerCardsSkeleton />}>
            <LedgerStrip />
          </Suspense>
        </div>
        <Suspense fallback={<SignalsSkeleton />}>
          <AsyncSignals />
        </Suspense>
        <Suspense fallback={<CommentarySkeleton />}>
          <AsyncCommentary />
        </Suspense>
      </FrontGrid>
    </>
  );
}
