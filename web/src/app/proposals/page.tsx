import { Suspense } from "react";
import { fetchAllProposals, fetchGovernanceSocialSignals } from "@/lib/governance";
import { GovernanceSocialList } from "@/components/proposals/GovernanceSocialList";
import { ProposalsList } from "@/components/proposals/ProposalsList";
import { CreateProposalForm } from "@/components/proposals/CreateProposalForm";
import { ProposalsSkeleton } from "@/components/proposals/ProposalsSkeleton";

export const revalidate = 3600; // 1 hour ISR
export const maxDuration = 55;

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

export default function ProposalsPage() {
  return (
    <div>
      <div className="mb-5">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          Governance
        </h1>
        <p className="mt-1 text-[12px] text-[var(--ink-faint)]">
          Nouns DAO · Parliament · Congress · Hyperliquid · Governance Wire
        </p>
        <p className="mt-1 max-w-xl text-sm leading-normal text-[var(--ink-light)]">
          Self-governance requires deliberation, not just voting. Propose, argue, and counter-argue onchain. Every argument is permanent and attributable.
        </p>
      </div>
      <CreateProposalForm />
      <Suspense fallback={<GovernanceSkeleton />}>
        <AsyncGovernanceContent />
      </Suspense>
    </div>
  );
}

async function AsyncGovernanceContent() {
  const [proposals, socialSignals] = await Promise.all([
    withTimeout(fetchAllProposals(), 8000, []),
    withTimeout(fetchGovernanceSocialSignals(), 6000, []),
  ]);

  return (
    <>
      <GovernanceSocialList signals={socialSignals} />
      <ProposalsList proposals={proposals} />
    </>
  );
}

function GovernanceSkeleton() {
  return <ProposalsSkeleton />;
}
