import { Bone } from "@/components/shared/Skeleton";

/** Archive loading state: category heads, then a stack of story cards. */
export function ArchiveSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="space-y-8">
      <span className="sr-only">Loading archive…</span>
      {Array.from({ length: 3 }).map((_, catIdx) => (
        <section key={catIdx}>
          <div className="mb-3 flex items-baseline gap-2">
            <Bone className="h-5 w-28" />
            <Bone className="h-2.5 w-12" />
          </div>
          <div className="space-y-3">
            {Array.from({ length: 4 + catIdx }).map((_, i) => (
              <div key={i} className="card card-pad flex items-start gap-3">
                <div className="hidden w-24 shrink-0 space-y-1.5 @md:block">
                  <Bone className="h-2 w-16" />
                  <Bone className="h-2 w-12" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <Bone className="h-2 w-24 @md:hidden" />
                  <Bone className={`h-4 ${["w-3/5", "w-4/5", "w-2/3", "w-11/12"][i % 4]}`} />
                  <Bone className="h-3 w-3/4" />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
