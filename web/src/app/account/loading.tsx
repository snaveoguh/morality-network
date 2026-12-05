import { Bone, BoneLines, SkelCard } from "@/components/shared/Skeleton";

/** Matches /account: header, big balance card, then history card. */
export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-12 sm:px-8 sm:py-16" role="status" aria-busy="true">
      <span className="sr-only">Loading account…</span>
      <Bone className="h-3 w-24" />
      <Bone className="mb-5 mt-2 h-9 w-52" />
      <Bone className="mb-3 h-3.5 w-40" />
      <SkelCard className="mb-4">
        <Bone className="h-3 w-20" />
        <Bone className="mt-3 h-12 w-48 rounded-xl" />
        <BoneLines lines={2} className="mt-4 max-w-lg" />
      </SkelCard>
      <SkelCard>
        <Bone className="h-5 w-24" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="mt-4 flex justify-between">
            <Bone className="h-3.5 w-48" />
            <Bone className="h-3.5 w-16" />
          </div>
        ))}
      </SkelCard>
    </main>
  );
}
