import { SignalsSkeleton } from "@/components/trading/SignalsSkeleton";

export default function Loading() {
  return (
    <div>
      <div className="mb-5">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          Bearometer
        </h1>
        <p className="mt-1 text-sm leading-normal text-[var(--ink-light)]">
          Directional market signals aggregated from AI-generated editorial
          analysis — weighted by recency, conviction, and significance
        </p>
      </div>
      <SignalsSkeleton />
    </div>
  );
}
