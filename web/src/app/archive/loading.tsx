import Link from "next/link";
import { ArchiveSkeleton } from "@/components/archive/ArchiveSkeleton";

export default function Loading() {
  return (
    <section className="mx-auto max-w-4xl py-8">
      <div className="mb-6">
        <div className="mb-3 flex items-center gap-3 font-mono text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
          <Link href="/" className="ctl px-3 py-1">
            &larr; Front Page
          </Link>
          <span>Archive</span>
        </div>
        <h1 className="article-title">
          The Archive
        </h1>
      </div>
      <ArchiveSkeleton />
    </section>
  );
}
