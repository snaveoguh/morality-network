import { TableSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <TableSkeleton label="coins" stats={4} rows={12} />;
}
