import { Bone, SkelCard } from "@/components/shared/Skeleton";

/** Matches GovernanceSocialList: heading, then cast cards in two columns. */
export function GovernanceSocialSkeleton() {
  return (
    <div className="mb-6">
      <Bone className="mb-3 h-6 w-44" />
      <div className="grid gap-3 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <SkelCard key={i}>
            <div className="flex items-start gap-3">
              <Bone className="h-10 w-10 shrink-0 rounded-full" />
              <div className="flex-1">
                <Bone className="h-3.5 w-28" />
                <Bone className="mt-2 h-3 w-20" />
              </div>
            </div>
            <Bone className="mt-4 h-4" />
            <Bone className="mt-2 h-4 w-3/4" />
          </SkelCard>
        ))}
      </div>
    </div>
  );
}
