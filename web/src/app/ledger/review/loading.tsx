import { ListSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <ListSkeleton label="review queue" count={5} />;
}
