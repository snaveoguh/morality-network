import { Bone, SkelCard } from "@/components/shared/Skeleton";

/** Rail card of related stories, matching the article's side cards. */
export function RelatedSkeleton() {
  return (
    <SkelCard className="space-y-4">
      <Bone className="h-5 w-32" />
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i}>
          <Bone className="h-2.5 w-16" />
          <Bone className="mt-2 h-3.5 w-full" />
          <Bone className="mt-1.5 h-3.5 w-3/4" />
        </div>
      ))}
    </SkelCard>
  );
}
