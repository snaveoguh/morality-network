import { SkelPageHead } from "@/components/shared/Skeleton";
import { MusicSkeleton } from "./MusicPlayer";

export default function Loading() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <SkelPageHead />
      <MusicSkeleton />
    </main>
  );
}
