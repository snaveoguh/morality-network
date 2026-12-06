import { TableSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <TableSkeleton label="claims" stats={4} rows={6} search={false} />;
}
