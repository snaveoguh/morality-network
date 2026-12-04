import { DashboardSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <DashboardSkeleton label="agents" stats={4} cards={6} />;
}
