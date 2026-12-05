import type { PledgeStatus } from "@/lib/ledger/pledges";

export const STATUS_LABEL: Record<PledgeStatus, string> = {
  announced: "Announced",
  allocated: "Allocated",
  spent: "Spent",
  delivered: "Delivered",
  unknown: "Unknown",
};

// Status is plain small text (pooter-brand: no badges or seals, no colour
// meaning). Weight separates the confirmed end of the track from the rest.
const STATUS_CLASS: Record<PledgeStatus, string> = {
  announced: "text-[var(--ink-light)]",
  allocated: "text-[var(--ink)]",
  spent: "font-semibold text-[var(--ink)]",
  delivered: "font-semibold text-[var(--ink)]",
  unknown: "italic text-[var(--ink-light)]",
};

export function StatusBadge({ status }: { status: PledgeStatus }) {
  return (
    <span className={`inline-block text-[12px] ${STATUS_CLASS[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}
