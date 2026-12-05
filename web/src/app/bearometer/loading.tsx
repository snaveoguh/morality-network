import { SignalsSkeleton } from "@/components/trading/SignalsSkeleton";
import { SkelPageHead } from "@/components/shared/Skeleton";

// /bearometer redirects to /signals; show the same skeleton meanwhile.
export default function Loading() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading bearometer…</span>
      <SkelPageHead />
      <SignalsSkeleton />
    </div>
  );
}
