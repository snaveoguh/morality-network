import { DashboardSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <DashboardSkeleton label="vault" stats={4} cards={2} />;
}
