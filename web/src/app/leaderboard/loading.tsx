import { Bone, SkelCard, SkelPageHead } from "@/components/shared/Skeleton";

/** /leaderboard redirects to /registry. Matches /registry: page head, Oracle search card, then the tracked table. */
export default function Loading() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading registry…</span>
      <SkelPageHead />
      <SkelCard className="mb-6">
        <Bone className="h-5 w-40" />
        <Bone className="mt-2 h-3 w-full max-w-lg" />
        <Bone className="mt-4 h-11 w-full rounded-full" />
      </SkelCard>
      <Bone className="mb-2 h-6 w-40" />
      <div className="mb-3 flex gap-1.5">
        {[0, 1, 2].map((i) => (
          <Bone key={i} className="h-8 w-20 rounded-full" />
        ))}
      </div>
      <div className="card">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3.5">
            <Bone className="h-4 w-4 shrink-0 rounded-full" />
            <Bone className="h-3.5 w-1/3 max-w-[220px]" />
            <span className="flex-1" />
            <Bone className="hidden h-3.5 w-16 sm:block" />
            <Bone className="h-3.5 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}
