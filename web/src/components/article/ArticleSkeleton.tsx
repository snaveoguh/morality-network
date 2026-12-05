import { Bone, BoneLines, SkelCard } from "@/components/shared/Skeleton";

/**
 * Article loading state — same shape as ArticleTemplate: one white page card
 * (lead image, headline, dek, byline, body) with a rail of side cards.
 */
export function ArticleSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="mx-auto max-w-6xl pb-10">
      <span className="sr-only">Loading article…</span>

      {/* Back nav pills */}
      <div className="mb-4 flex items-center gap-2">
        <Bone className="h-7 w-28 rounded-full" />
        <Bone className="h-7 w-20 rounded-full" />
        <span className="flex-1" />
        <Bone className="h-3 w-16" />
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="min-w-0 space-y-4">
          <div className="card -mx-4 px-5 pt-5 pb-8 max-sm:rounded-none sm:mx-0 sm:px-8 sm:pt-8 sm:pb-10 lg:px-12">
            <div className="mx-auto max-w-[44rem]">
              <Bone className="mb-6 aspect-video w-full rounded-xl" />
              <Bone className="h-3 w-32" />
              <Bone className="mt-3 h-8 w-full sm:h-10" />
              <Bone className="mt-2 h-8 w-3/4 sm:h-10" />
              <BoneLines lines={2} className="mt-5" />
              <Bone className="mt-5 h-16 w-full rounded-xl" />
              <Bone className="mt-4 h-3 w-48" />
              <div className="mt-8 space-y-6">
                <BoneLines lines={5} />
                <BoneLines lines={4} />
                <BoneLines lines={5} />
              </div>
            </div>
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          {[4, 3].map((n, i) => (
            <SkelCard key={i}>
              <Bone className="h-5 w-2/3" />
              <div className="mt-4 space-y-4">
                {Array.from({ length: n }, (_, j) => (
                  <div key={j}>
                    <Bone className="h-2.5 w-20" />
                    <Bone className="mt-2 h-3.5 w-full" />
                    <Bone className="mt-1.5 h-3.5 w-3/4" />
                  </div>
                ))}
              </div>
            </SkelCard>
          ))}
        </div>
      </div>
    </div>
  );
}
