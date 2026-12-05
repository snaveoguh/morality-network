import { ListSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <ListSkeleton label="originals" count={6} />;
}
