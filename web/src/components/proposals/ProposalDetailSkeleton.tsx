import { Bone, BoneLines, SkelCard } from "@/components/shared/Skeleton";

/** Matches ProposalDetail / CandidateDetail / DivisionDetail: a main column of
 *  cards (header, tally, tabbed body) and a sidebar of cards. */
export function ProposalDetailSkeleton({ label = "proposal" }: { label?: string }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading {label}…</span>
      <Bone className="mb-4 h-3 w-28" />
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-3">
          <SkelCard>
            <Bone className="h-3 w-40" />
            <Bone className="mt-3 h-8 w-11/12 sm:h-10" />
            <Bone className="mt-2 h-8 w-2/3 sm:h-10" />
            <Bone className="mt-4 h-3 w-48" />
          </SkelCard>
          <SkelCard>
            <Bone className="h-4 w-32" />
            <div className="mt-4 flex gap-6">
              <Bone className="h-7 w-16" />
              <Bone className="h-7 w-16" />
            </div>
            <Bone className="mt-3 h-2 w-full rounded-full" />
          </SkelCard>
          <SkelCard>
            <div className="flex gap-1.5">
              <Bone className="h-8 w-24 rounded-full" />
              <Bone className="h-8 w-20 rounded-full" />
            </div>
            <BoneLines lines={6} className="mt-5" />
          </SkelCard>
        </div>
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <SkelCard key={i}>
              <Bone className="h-4 w-28" />
              <BoneLines lines={3} className="mt-4" />
              <Bone className="mt-4 h-9 w-full rounded-full" />
            </SkelCard>
          ))}
        </div>
      </div>
    </div>
  );
}
