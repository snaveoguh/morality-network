import { Bone, BoneLines, SkelCard } from "@/components/shared/Skeleton";

/** Gallery item detail (noun, pepe): breadcrumb, image card left, details card right. */
export function MediaDetailSkeleton({ label = "item" }: { label?: string }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading {label}…</span>
      <Bone className="mb-4 h-3 w-32" />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex items-start justify-center">
          <div className="card w-full max-w-md">
            <Bone className="aspect-square w-full rounded-none" />
          </div>
        </div>
        <SkelCard className="self-start">
          <Bone className="h-3 w-32" />
          <Bone className="mt-3 h-10 w-56 max-w-full" />
          <BoneLines lines={3} className="mt-5 max-w-xs" />
          <Bone className="mt-5 h-20 w-full rounded-xl" />
          <Bone className="mt-5 h-3 w-56 max-w-full" />
        </SkelCard>
      </div>
    </div>
  );
}
