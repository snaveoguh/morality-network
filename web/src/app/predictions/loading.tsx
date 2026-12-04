import { MarketGridSkeleton } from "@/components/predictions/MarketGridSkeleton";
import { SkelPageHead } from "@/components/shared/Skeleton";

export default function PredictionsLoading() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-8" role="status" aria-busy="true">
      <span className="sr-only">Loading predictions…</span>
      <SkelPageHead />
      <MarketGridSkeleton />
    </main>
  );
}
