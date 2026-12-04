import { DashboardSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <DashboardSkeleton label="account" stats={3} cards={2} />;
}
