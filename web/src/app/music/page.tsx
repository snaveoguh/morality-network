import type { Metadata } from "next";
import { withBrand } from "@/lib/brand";
import { MusicPlayer } from "./MusicPlayer";

export const metadata: Metadata = {
  title: withBrand("Music"),
  description: "Taste-aware music discovery. Searches all of YouTube. Like what you hear, skip what you don't.",
};

export default function MusicPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      {/* Header */}
      <header className="mb-5">
        <p className="mb-1 text-[12px] text-[var(--ink-faint)]">
          Music &middot; Discovery
        </p>
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          The Underground
        </h1>
        <p className="mt-1 max-w-xl text-sm leading-normal text-[var(--ink-light)]">
          Pulls from everywhere. Gets smarter as you like and skip.
          Hit shuffle for a fresh batch.
        </p>
      </header>

      <MusicPlayer />
    </main>
  );
}
