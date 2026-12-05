// Visible launch-gate flag (MP_RECORD_SPEC §12): shown on every MP Record
// page until the media solicitor's sign-off reference is configured.

import { LEGAL_REVIEW_NOTICE, mpLaunchGate } from "@/lib/mp-record/launch-gate";

export function LegalReviewBanner() {
  const gate = mpLaunchGate();
  if (gate.signedOff) return null;
  return (
    <div role="status" className="card card-pad mb-4">
      <p className="news-label text-[16px] text-[var(--ink)]">
        Legal review open
      </p>
      <p className="mt-1 text-sm leading-relaxed text-[var(--ink-light)]">{LEGAL_REVIEW_NOTICE}</p>
    </div>
  );
}
