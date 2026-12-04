import { GallerySkeleton } from "@/components/shared/Skeleton";

export default function Loading() {
  return (
    <main className="mx-auto max-w-7xl px-4 py-6">
      <GallerySkeleton label="nouns" count={10} />
    </main>
  );
}
