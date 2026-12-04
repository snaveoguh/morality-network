import { SentimentSkeleton } from "@/components/sentiment/SentimentSkeleton";

export default function Loading() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading the Morality Index…</span>
      <div className="mb-5">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          The Morality Index
        </h1>
        <p className="mt-1 text-sm leading-normal text-[var(--ink-light)]">
          A provisional world-state index, not divine truth: it scores how the
          news graph is interpreting harm, agency, truth clarity, and power
          asymmetry across markets and events.
        </p>
      </div>
      <SentimentSkeleton />
    </div>
  );
}
