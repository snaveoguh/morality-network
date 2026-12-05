import { Bone, BoneLines, SkelCard, SkelPageHead } from "@/components/shared/Skeleton";

/** Matches /vault: header, flow-diagram card, three methodology cards, sections. */
export default function Loading() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-8" role="status" aria-busy="true">
      <span className="sr-only">Loading vault…</span>
      <SkelPageHead />
      <SkelCard className="mb-4">
        <Bone className="h-6 w-40" />
        <BoneLines lines={2} className="mt-3" />
        <Bone className="mx-auto mt-6 h-64 w-full max-w-3xl rounded-xl" />
      </SkelCard>
      <Bone className="mb-3 h-6 w-36" />
      <div className="mb-4 grid gap-3 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <SkelCard key={i}>
            <Bone className="h-4 w-32" />
            <BoneLines lines={3} className="mt-3" />
          </SkelCard>
        ))}
      </div>
      {[0, 1].map((i) => (
        <SkelCard key={i} className="mb-4">
          <Bone className="h-6 w-44" />
          <BoneLines lines={2} className="mt-3" />
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((j) => (
              <Bone key={j} className="h-24 rounded-xl" />
            ))}
          </div>
        </SkelCard>
      ))}
    </main>
  );
}
