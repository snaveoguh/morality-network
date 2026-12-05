import { Bone } from "@/components/shared/Skeleton";

/** Matches ProposalsList: stat pills, filter pills + search, then a card of rows. */
export function ProposalsSkeleton() {
  return (
    <div>
      <div className="mb-5 flex flex-wrap gap-3">
        {["w-20", "w-24", "w-16"].map((w) => (
          <Bone key={w} className={`h-7 rounded-full ${w}`} />
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <Bone key={i} className="h-8 w-16 rounded-full" />
        ))}
        <Bone className="ml-auto h-9 w-full rounded-full sm:w-56" />
      </div>
      <div className="card">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3.5">
            <Bone className="h-7 w-7 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1">
              <Bone className="h-4" />
              <Bone className="mt-2 h-3 w-1/2" />
            </div>
            <Bone className="hidden h-2 w-28 rounded-full sm:block" />
            <Bone className="h-3 w-14" />
          </div>
        ))}
      </div>
    </div>
  );
}
