import { TableSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <TableSkeleton label="corrections register" stats={4} rows={10} />;
}
