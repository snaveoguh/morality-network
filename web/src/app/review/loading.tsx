import { Bone, BoneLines, SkelCard } from "@/components/shared/Skeleton";

/** Matches /review: header, three stat cards, then claim cards. */
export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-12 sm:px-8 sm:py-16" role="status" aria-busy="true">
      <span className="sr-only">Loading review queue…</span>
      <Bone className="h-3 w-28" />
      <Bone className="mb-5 mt-2 h-9 w-56" />
      <Bone className="h-3.5 w-48" />
      <div className="mb-4 mt-3 grid grid-cols-3 gap-3">
        {[0, 1, 2].map((i) => (
          <SkelCard key={i}>
            <Bone className="h-3 w-16" />
            <Bone className="mt-2 h-6 w-10" />
          </SkelCard>
        ))}
      </div>
      {[0, 1].map((i) => (
        <SkelCard key={i} className="mb-4">
          <Bone className="h-3 w-32" />
          <Bone className="mt-4 h-5 w-11/12" />
          <Bone className="mt-2 h-5 w-2/3" />
          <BoneLines lines={3} className="mt-5" />
          <div className="mt-5 flex gap-3">
            <Bone className="h-10 w-28 rounded-full" />
            <Bone className="h-10 w-28 rounded-full" />
          </div>
        </SkelCard>
      ))}
    </main>
  );
}
