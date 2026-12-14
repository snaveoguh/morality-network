"use client";

// The composer shown while "Post anonymously" is on: the first-time
// explainer and seed flow if this device has no seed yet, then the form and
// the posting state of this thread's pending posts.

import { AnonCommentForm, AnonPendingList } from "./AnonCommentForm";
import { useAnonContext } from "./AnonContext";
import { AnonOptIn } from "./AnonOptIn";

export function AnonComposer({
  onCancel,
  onPosted,
  compact,
}: {
  onCancel: () => void;
  onPosted: () => void;
  compact: boolean;
}) {
  const ctx = useAnonContext();
  if (!ctx.seed) {
    return <AnonOptIn onCancel={onCancel} onDone={ctx.setSeed} />;
  }
  return (
    <div className="space-y-2">
      <AnonCommentForm compact={compact} onPosted={onPosted} />
      <AnonPendingList />
    </div>
  );
}
