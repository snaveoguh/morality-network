import { MastheadSkeleton } from "@/components/layout/MastheadSkeleton";
import { FeedSkeleton } from "@/components/feed/FeedSkeleton";
import { FrontGrid } from "@/components/feed/FrontFeed";
import { LedgerCardsSkeleton } from "@/components/ledger/LedgerStrip";
import { RecordBandSkeleton } from "@/components/ledger/RecordBand";
import { PoliticsSliderSkeleton } from "@/components/feed/AsyncPoliticsSlider";
import { SignalsSkeleton } from "@/components/feed/AsyncSignals";
import { CommentarySkeleton } from "@/components/feed/AsyncCommentary";

// ============================================================================
// ROOT LOADING — the home page skeleton
//
// The same Suspense fallbacks the page uses, in the same order and grid
// (depth system: grey bones in white cards), so loading → content is a
// fill-in, not a jump.
// ============================================================================

export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading the front page…</span>
      <PoliticsSliderSkeleton />
      <RecordBandSkeleton />
      <FrontGrid>
        <FeedSkeleton />
        <MastheadSkeleton />
        <div className="contents max-lg:[&>section]:-order-1">
          <LedgerCardsSkeleton />
        </div>
        <SignalsSkeleton />
        <CommentarySkeleton />
      </FrontGrid>
    </div>
  );
}
