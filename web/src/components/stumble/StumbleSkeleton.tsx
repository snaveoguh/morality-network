import { Bone, BoneLines } from "@/components/shared/Skeleton";

/** Stumble loading state: a preview card centred on the grey stage, with its controls. */
export function StumbleSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="mx-auto max-w-3xl py-12">
      <span className="sr-only">Loading stumble…</span>
      <div className="card p-5 sm:p-8">
        <Bone className="mb-4 h-2.5 w-40" />
        <Bone className="h-7 w-4/5 sm:h-9" />
        <Bone className="mt-2 h-7 w-3/5 sm:h-9" />
        <BoneLines lines={3} className="mt-5" />
        <div className="mt-6 flex gap-3">
          <Bone className="h-9 w-32 rounded-full" />
          <Bone className="h-9 w-28 rounded-full" />
        </div>
      </div>
    </div>
  );
}
