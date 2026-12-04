import { ListSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <ListSkeleton label="manifestos" count={6} />;
}
