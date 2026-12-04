import { Bone, SkelCard } from "@/components/shared/Skeleton";

/** Live room: one card with a header, a stack of message bubbles, and the composer. */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-live="polite" className="mx-auto max-w-3xl py-6">
      <span className="sr-only">Loading discussion…</span>
      <SkelCard>
        <div className="flex items-center gap-2">
          <Bone className="h-4 w-40" />
          <Bone className="h-3 w-10" />
          <span className="flex-1" />
          <Bone className="h-3 w-24" />
        </div>
        <div className="mt-4 space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="rounded-xl bg-[var(--paper-tint)] px-3 py-2.5">
              <Bone className="h-2.5 w-28" />
              <Bone className={`mt-2 h-3.5 ${i % 2 ? "w-2/3" : "w-11/12"}`} />
            </div>
          ))}
        </div>
        <Bone className="mt-4 h-16 w-full rounded-[var(--radius-ctl)]" />
      </SkelCard>
    </div>
  );
}
