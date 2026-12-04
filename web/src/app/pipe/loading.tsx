import { DashboardSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <DashboardSkeleton label="pipe" stats={0} cards={6} />;
}
