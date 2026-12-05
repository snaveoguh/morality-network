import { Bone, SkelCard, SkelPageHead } from "@/components/shared/Skeleton";

/** Matches /bots: header, health strip card, tab pills, trader card with
 *  metric tiles, then the pipeline card. */
export default function Loading() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading agents…</span>
      <SkelPageHead />
      <SkelCard className="mb-4">
        <div className="flex flex-wrap gap-4">
          {[0, 1, 2, 3, 4].map((i) => (
            <Bone key={i} className="h-3 w-20" />
          ))}
        </div>
        <Bone className="mt-2.5 h-3 w-2/3" />
      </SkelCard>
      <div className="mb-4 flex gap-1.5">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Bone key={i} className="h-8 w-20 rounded-full" />
        ))}
      </div>
      <SkelCard className="mb-4">
        <Bone className="h-3 w-16" />
        <Bone className="mt-2 h-7 w-44" />
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Bone key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      </SkelCard>
      <SkelCard>
        <Bone className="h-3 w-24" />
        <Bone className="mt-2 h-7 w-40" />
        <div className="mt-3 flex flex-wrap gap-2">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Bone key={i} className="h-14 w-28 rounded-xl" />
          ))}
        </div>
      </SkelCard>
    </div>
  );
}
