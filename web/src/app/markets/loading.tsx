import { TableSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <TableSkeleton label="markets" stats={3} rows={10} search={false} />;
}
