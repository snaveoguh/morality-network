import { Bone, BoneLines, SkelCard } from "@/components/shared/Skeleton";

/** Matches /signals: supply-chain card, then a grid of signal cards. */
export function SignalsSkeleton() {
  return (
    <div>
      <SkelCard className="mb-6">
        <Bone className="h-5 w-48" />
        <BoneLines lines={2} className="mt-3" />
        <div className="mt-4 space-y-2.5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Bone className="h-3 w-28" />
              <Bone className="h-2 flex-1 rounded-full" />
              <Bone className="h-3 w-16" />
            </div>
          ))}
        </div>
      </SkelCard>
      <Bone className="mb-3 h-5 w-36" />
      <div className="grid gap-3 lg:grid-cols-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <SkelCard key={i} className="flex items-start gap-3">
            <Bone className="mt-1 h-4 w-4 rounded-full" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Bone className="h-5 w-16" />
                <Bone className="h-3 w-20" />
                <span className="flex-1" />
                <Bone className="h-5 w-12" />
              </div>
              <Bone className="mt-3 h-1.5 w-full rounded-full" />
              <Bone className="mt-3 h-3" />
              <Bone className="mt-2 h-3 w-2/3" />
            </div>
          </SkelCard>
        ))}
      </div>
    </div>
  );
}
