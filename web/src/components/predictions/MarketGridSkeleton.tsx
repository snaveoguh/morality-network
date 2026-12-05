import { Bone, SkelCard } from "@/components/shared/Skeleton";

export function MarketGridSkeleton() {
  return (
    <section className="mb-8">
      <Bone className="mb-3 h-5 w-40" />
      <div className="grid gap-3 sm:grid-cols-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <SkelCard key={i}>
            <div className="mb-3 flex items-center gap-2">
              <Bone className="h-3 w-14" />
              <Bone className="h-3 w-8" />
            </div>
            <Bone className="h-4 w-5/6" />
            <Bone className="mt-2 h-4 w-2/3" />
            <Bone className="mt-4 h-8 w-full rounded-full" />
            <Bone className="mt-3 h-3 w-32" />
          </SkelCard>
        ))}
      </div>
    </section>
  );
}
