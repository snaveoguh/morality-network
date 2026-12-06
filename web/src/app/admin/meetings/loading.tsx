import { TableSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <TableSkeleton label="records" rows={3} search={false} />;
}
