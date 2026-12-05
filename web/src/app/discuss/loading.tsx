import { ListSkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return <ListSkeleton label="discussions" count={6} />;
}
