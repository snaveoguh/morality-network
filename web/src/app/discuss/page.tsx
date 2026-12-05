import { Suspense } from "react";
import { RoomList } from "@/components/discuss/RoomList";
import { withBrand } from "@/lib/brand";

export const revalidate = 3600; // 1 hour ISR

export const metadata = {
  title: withBrand("Discussion Rooms"),
  description:
    "Live onchain discussion rooms. Every message is permanent, every voice is heard.",
};

export default function DiscussPage() {
  return (
    <main className="mx-auto max-w-3xl py-6">
      <div className="mb-6">
        <h1 className="article-title">
          Discussion Rooms
        </h1>
        <p className="mt-1 font-body-serif text-sm text-[var(--ink-light)]">
          Live onchain conversations. Every message is stored permanently on
          Base.
        </p>
        <div className="mt-2 font-mono text-[8px] uppercase tracking-wider text-[var(--ink-faint)]">
          Base Mainnet &bull; All messages are public and immutable
        </div>
      </div>

      <section>
        <h2 className="mb-3 article-section-head">
          Active Rooms
        </h2>
        <Suspense
          fallback={
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="card card-pad">
                  <div className="skel h-4 w-48 rounded-md" />
                  <div className="skel mt-2 h-3 w-32 rounded-md" />
                </div>
              ))}
            </div>
          }
        >
          <RoomList />
        </Suspense>
      </section>
    </main>
  );
}
