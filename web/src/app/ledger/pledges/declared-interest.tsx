// Declared-interest note for the Pledge Ledger. Shown on every pledge page:
// the co-op that publishes this ledger may itself apply to programmes it
// tracks, and readers should know that before they read a status.

export function DeclaredInterest() {
  return (
    <aside className="card card-pad">
      <p className="news-label text-[16px] text-[var(--ink)]">
        Declared interest
      </p>
      <p className="mt-1 text-sm leading-relaxed text-[var(--ink-light)]">
        This ledger is published by Morality Co-operative Ltd, a worker
        co-operative. Morality Co-operative may apply to programmes this page
        tracks &mdash; including the Co-operative Development Programme. Pledges
        where that applies are marked. Statuses are set from the public record
        only, and every one links to its source.
      </p>
    </aside>
  );
}
