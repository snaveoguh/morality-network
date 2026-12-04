import { TableSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <TableSkeleton label="leaderboard" rows={12} search={false} />;
}
