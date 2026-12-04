import { TableSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <TableSkeleton label="arb scanner" stats={4} rows={10} search={false} />
    </div>
  );
}
