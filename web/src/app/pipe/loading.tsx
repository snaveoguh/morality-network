import { Bone, SkelCard, SkelPageHead } from "@/components/shared/Skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-[1600px] space-y-3 px-4 py-6" role="status" aria-label="Loading pipe">
      <SkelPageHead />
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {Array.from({ length: 7 }).map((_, i) => (
          <div key={i} className="card px-3 py-2.5">
            <Bone className="h-3 w-10" />
            <Bone className="mt-1.5 h-5 w-14" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <SkelCard className="lg:col-span-2">
          <Bone className="h-3 w-28" />
          <Bone className="mt-2 h-9 w-40" />
          <Bone className="mt-3 h-[180px] w-full" />
        </SkelCard>
        <SkelCard className="hidden lg:block">
          <Bone className="h-4 w-32" />
          <Bone className="mx-auto mt-4 h-[200px] w-[200px] rounded-full" />
        </SkelCard>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <SkelCard key={i} className="space-y-2">
            <Bone className="h-4 w-32" />
            {Array.from({ length: 8 }).map((__, j) => (
              <Bone key={j} className="h-4 w-full" />
            ))}
          </SkelCard>
        ))}
      </div>
    </div>
  );
}
