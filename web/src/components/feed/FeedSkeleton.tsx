// ============================================================================
// FEED SKELETON — placeholders while the feed streams in
//
// Emits the same grid children as <FrontFeed> (trending row, feed-mix chart
// card, tabbed news cards) with the same order/placement classes, so the
// page doesn't jump when real content replaces it. Depth system: grey bones
// in white cards, no rules.
// ============================================================================

const BONE = "skel rounded-md";

export function FeedSkeleton() {
  return (
    <>
      <div
        aria-hidden
        className="order-0 -mx-4 flex h-12 items-center gap-1 overflow-hidden px-4 lg:col-span-12 lg:row-start-1 lg:mx-0 lg:justify-center lg:gap-1.5"
      >
        <span className="pr-2 text-sm font-bold text-[var(--ink)] lg:text-[15px]">Trending</span>
        {[64, 48, 72, 56, 60].map((w, i) => (
          <span key={i} className="flex h-10 shrink-0 items-center px-3">
            <span className={`h-3 ${BONE}`} style={{ width: w }} />
          </span>
        ))}
      </div>

      <div aria-hidden className="card card-pad order-4 lg:order-[11] lg:col-span-12">
        <div className="flex flex-col gap-4 @3xl:grid @3xl:grid-cols-12 @3xl:gap-8">
          <div className="flex flex-col gap-2.5 @3xl:col-span-4">
            <div className={`h-6 w-4/5 ${BONE} @3xl:h-8`} />
            <div className={`h-3 w-full ${BONE}`} />
            <div className={`h-3 w-2/3 ${BONE}`} />
          </div>
          <div className="flex flex-col gap-2.5 @3xl:col-span-8 @3xl:justify-center">
            {["w-3/5", "w-full", "w-2/5"].map((w) => (
              <div key={w} className="grid grid-cols-[56px_1fr_40px] items-center gap-2">
                <div className={`h-3 w-10 ${BONE}`} />
                <div className={`h-[18px] ${w} ${BONE} @3xl:h-6`} />
                <div className={`ml-auto h-3 w-8 ${BONE}`} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div aria-hidden className="@container order-5 flex flex-col gap-3 lg:order-[13] lg:col-span-8">
        <div className="-mx-4 flex gap-1.5 overflow-hidden px-4 py-1 lg:mx-0 lg:px-0">
          <span className="flex min-h-11 shrink-0 items-center rounded-full bg-[var(--ink)] px-4 text-[15px] font-bold text-[var(--paper)]">
            Latest
          </span>
          {[56, 64, 88].map((w) => (
            <span key={w} className="flex min-h-11 shrink-0 items-center rounded-full bg-[var(--surface)] px-4 shadow-[var(--shadow-1)]">
              <span className={`h-3 ${BONE}`} style={{ width: w }} />
            </span>
          ))}
        </div>
        <div className="grid gap-3 @xl:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="card">
              <div className="skel aspect-[3/2] w-full" />
              <div className="flex flex-col gap-2 p-4">
                <div className={`h-3 w-32 ${BONE}`} />
                <div className={`h-5 w-11/12 ${BONE}`} />
                <div className={`h-5 w-3/5 ${BONE}`} />
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-3 @xl:grid-cols-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="card flex gap-3.5 p-4">
              <div className="flex flex-1 flex-col gap-2">
                <div className={`h-3 w-40 ${BONE}`} />
                <div className={`h-5 w-11/12 ${BONE}`} />
                <div className={`h-5 w-2/3 ${BONE}`} />
              </div>
              <div className="skel h-[72px] w-[72px] shrink-0 rounded-xl" />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
