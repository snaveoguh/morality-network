import { Bone, SkelCard, SkelPageHead } from "@/components/shared/Skeleton";

/** Matches /coop: header with link pills, then a grid of project cards. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-8" role="status" aria-busy="true">
      <span className="sr-only">Loading co-op…</span>
      <SkelPageHead />
      <div className="mb-6 flex gap-3">
        <Bone className="h-8 w-56 rounded-full" />
        <Bone className="h-8 w-48 rounded-full" />
      </div>
      <Bone className="mb-3 h-6 w-32" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 9 }, (_, i) => (
          <SkelCard key={i}>
            <div className="flex justify-between">
              <Bone className="h-4 w-32" />
              <Bone className="h-3 w-12" />
            </div>
            <Bone className="mt-3 h-3 w-full" />
            <Bone className="mt-2 h-3 w-2/3" />
          </SkelCard>
        ))}
      </div>
    </div>
  );
}
