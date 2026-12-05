import { SkelPageHead } from "@/components/shared/Skeleton";
import { ProposalsSkeleton } from "@/components/proposals/ProposalsSkeleton";

export default function Loading() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading governance…</span>
      <SkelPageHead />
      <ProposalsSkeleton />
    </div>
  );
}
