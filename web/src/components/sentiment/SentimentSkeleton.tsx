import { Bone, SkelCard } from "@/components/shared/Skeleton";

/** Matches /sentiment: index hero card, definition card, topic card grid. */
export function SentimentSkeleton() {
  return (
    <div>
      {/* Global index card */}
      <SkelCard className="mb-4">
        <Bone className="h-3 w-36" />
        <div className="mt-3 flex items-end gap-4">
          <Bone className="h-14 w-24 rounded-xl" />
          <div className="space-y-2">
            <Bone className="h-4 w-24" />
            <Bone className="h-3.5 w-16" />
          </div>
        </div>
        <div className="mt-4 flex gap-1.5">
          {[0, 1, 2, 3].map((i) => (
            <Bone key={i} className="h-7 w-10 rounded-full" />
          ))}
        </div>
        <Bone className="mt-4 h-2 w-full rounded-full" />
      </SkelCard>

      {/* Definition card */}
      <SkelCard className="mb-6">
        <Bone className="h-3.5 w-2/3" />
        <Bone className="mt-3 h-3 w-full" />
        <Bone className="mt-2 h-3 w-4/5" />
      </SkelCard>

      {/* Topic grid */}
      <Bone className="mb-3 h-6 w-40" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <SkelCard key={i}>
            <Bone className="h-3.5 w-24" />
            <Bone className="mt-3 h-8 w-14" />
            <Bone className="mt-3 h-1.5 w-full rounded-full" />
            <Bone className="mt-4 h-20 w-full rounded-xl" />
          </SkelCard>
        ))}
      </div>
    </div>
  );
}
