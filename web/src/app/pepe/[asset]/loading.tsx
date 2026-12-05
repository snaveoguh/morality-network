import { MediaDetailSkeleton } from "@/components/shared/MediaDetailSkeleton";

export default function Loading() {
  return (
    <main className="mx-auto max-w-7xl px-4 py-6">
      <MediaDetailSkeleton label="pepe" />
    </main>
  );
}
