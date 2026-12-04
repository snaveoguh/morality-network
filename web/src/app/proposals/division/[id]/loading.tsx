import { TableSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <TableSkeleton label="division" stats={3} rows={12} search={false} />;
}
