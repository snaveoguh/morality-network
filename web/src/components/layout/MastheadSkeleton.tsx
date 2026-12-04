// ============================================================================
// MASTHEAD SKELETON — placeholder for the lead story while the edition loads
// Same card as <Masthead>: image across the top when narrow; text left and
// image right once the card is wide (@2xl). Grey bones, no rules.
// ============================================================================

const BONE = "skel rounded-md";

export function MastheadSkeleton() {
  return (
    <div aria-hidden className="card order-1 lg:col-span-9 lg:row-start-2">
      <div className="flex flex-col @2xl:grid @2xl:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
        <div className="@2xl:col-start-2 @2xl:row-start-1">
          <div className="skel aspect-[3/2] w-full @2xl:aspect-[4/3]" />
        </div>
        <div className="card-pad flex flex-col gap-3 @2xl:col-start-1 @2xl:row-start-1 @2xl:gap-3.5 @2xl:self-center">
          <div className="flex min-h-11 items-center gap-2 text-[15px] font-bold text-[var(--ink)] @2xl:min-h-0">
            <span className="h-2 w-2 rounded-full bg-[var(--ink)]" />
            Today&rsquo;s edition ›
          </div>
          <div className="flex flex-col gap-2.5">
            <div className={`h-8 w-11/12 ${BONE}`} />
            <div className={`h-8 w-4/5 ${BONE}`} />
            <div className={`h-8 w-3/5 ${BONE}`} />
            <div className={`mt-1 h-4 w-full ${BONE}`} />
            <div className={`h-4 w-2/3 ${BONE}`} />
            <div className={`mt-1 h-3 w-40 ${BONE}`} />
          </div>
        </div>
      </div>
    </div>
  );
}
