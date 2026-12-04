// ============================================================================
// SKELETONS — lofi loading states that match the page they stand in for.
//
// Built from the depth system (white cards on grey, no lines): the same card
// shapes, gaps and container queries as the real page, so loading → content
// is a fill-in, not a jump. Bones shimmer once per 1.6s; static under
// prefers-reduced-motion. Every route has a loading.tsx that picks one of the
// archetypes below (see `pooter-brand` skill, "Loading").
// ============================================================================

type C = { className?: string };

/** One grey bone. Size it with width/height classes. */
export function Bone({ className = "" }: C) {
  return <span aria-hidden className={`skel block ${/\brounded/.test(className) ? "" : "rounded-md"} ${className}`} />;
}

/** A few lines of text; the last one shorter, like a real paragraph. */
export function BoneLines({ lines = 3, className = "" }: { lines?: number } & C) {
  return (
    <span aria-hidden className={`flex flex-col gap-2 ${className}`}>
      {Array.from({ length: lines }, (_, i) => (
        <Bone key={i} className={`h-3 ${i === lines - 1 ? "w-2/3" : "w-full"}`} />
      ))}
    </span>
  );
}

/** A white card holding bones. */
export function SkelCard({ className = "", children }: C & { children?: React.ReactNode }) {
  return <div className={`card card-pad ${className}`}>{children}</div>;
}

/** Page title + one-line dek, matching the real page headers. */
export function SkelPageHead({ dek = true }: { dek?: boolean }) {
  return (
    <div className="mb-5">
      <Bone className="h-8 w-48 sm:h-9 sm:w-64" />
      {dek && <Bone className="mt-3 h-3.5 w-full max-w-xl" />}
    </div>
  );
}

/** Wrapper: screen-reader status + page frame. */
function Frame({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading {label}…</span>
      {children}
    </div>
  );
}

// ── Archetypes ───────────────────────────────────────────────────────────────

/** Row of stat cards (figures + labels). */
export function SkelStats({ count = 4 }: { count?: number }) {
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {Array.from({ length: count }, (_, i) => (
        <SkelCard key={i}>
          <Bone className="h-3 w-20" />
          <Bone className="mt-3 h-6 w-24" />
        </SkelCard>
      ))}
    </div>
  );
}

/** Table/register: optional stats, a search pill, then a card of rows. */
export function TableSkeleton({ label = "page", stats = 0, rows = 10, search = true }: { label?: string; stats?: number; rows?: number; search?: boolean }) {
  return (
    <Frame label={label}>
      <SkelPageHead />
      {stats > 0 && <SkelStats count={stats} />}
      {search && <Bone className="mb-3 h-11 w-full rounded-full" />}
      <div className="card">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3.5">
            <Bone className="h-6 w-6 shrink-0 rounded-full" />
            <Bone className="h-3.5 w-1/3 max-w-[220px]" />
            <span className="flex-1" />
            <Bone className="h-3.5 w-16" />
            <Bone className="hidden h-3.5 w-14 sm:block" />
            <Bone className="hidden h-6 w-24 md:block" />
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** Dashboard: stats, then a grid of cards with a chart-ish block. */
export function DashboardSkeleton({ label = "page", stats = 4, cards = 4 }: { label?: string; stats?: number; cards?: number }) {
  return (
    <Frame label={label}>
      <SkelPageHead />
      {stats > 0 && <SkelStats count={stats} />}
      <div className="grid gap-3 md:grid-cols-2">
        {Array.from({ length: cards }, (_, i) => (
          <SkelCard key={i}>
            <Bone className="h-5 w-2/5" />
            <Bone className="mt-4 h-28 w-full rounded-xl" />
            <BoneLines lines={2} className="mt-4" />
          </SkelCard>
        ))}
      </div>
    </Frame>
  );
}

/** Long-form article: image, headline, dek, byline, body. */
export function ArticleSkeleton({ label = "article", image = true }: { label?: string; image?: boolean }) {
  return (
    <Frame label={label}>
      <div className="mx-auto max-w-3xl">
        {image && <Bone className="mb-5 aspect-video w-full rounded-[var(--radius-card)]" />}
        <Bone className="h-3 w-24" />
        <Bone className="mt-3 h-8 w-full sm:h-10" />
        <Bone className="mt-2 h-8 w-3/4 sm:h-10" />
        <BoneLines lines={2} className="mt-5" />
        <Bone className="mt-4 h-3 w-40" />
        <div className="mt-8 space-y-6">
          <BoneLines lines={5} />
          <BoneLines lines={4} />
          <BoneLines lines={5} />
        </div>
      </div>
    </Frame>
  );
}

/** Profile (MP, member, address): identity card, stats, then records. */
export function ProfileSkeleton({ label = "profile" }: { label?: string }) {
  return (
    <Frame label={label}>
      <SkelCard className="mb-4 flex items-center gap-4">
        <Bone className="h-16 w-16 shrink-0 rounded-full sm:h-20 sm:w-20" />
        <div className="min-w-0 flex-1">
          <Bone className="h-6 w-48" />
          <Bone className="mt-2.5 h-3.5 w-64 max-w-full" />
        </div>
      </SkelCard>
      <SkelStats count={4} />
      <div className="space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <SkelCard key={i}>
            <Bone className="h-3 w-32" />
            <Bone className="mt-3 h-4 w-11/12" />
            <Bone className="mt-2 h-4 w-3/5" />
          </SkelCard>
        ))}
      </div>
    </Frame>
  );
}

/** Image grid (gallery, nouns, archive tiles). */
export function GallerySkeleton({ label = "page", count = 12, square = true }: { label?: string; count?: number; square?: boolean }) {
  return (
    <Frame label={label}>
      <SkelPageHead />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="card">
            <Bone className={`${square ? "aspect-square" : "aspect-video"} w-full rounded-none`} />
            <div className="card-pad">
              <Bone className="h-3.5 w-3/4" />
              <Bone className="mt-2 h-3 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** Stack of story/post cards (discussions, proposals, search results). */
export function ListSkeleton({ label = "page", count = 6, search = false }: { label?: string; count?: number; search?: boolean }) {
  return (
    <Frame label={label}>
      <SkelPageHead />
      {search && <Bone className="mb-4 h-12 w-full rounded-full" />}
      <div className="space-y-3">
        {Array.from({ length: count }, (_, i) => (
          <SkelCard key={i} className="flex gap-4">
            <div className="min-w-0 flex-1">
              <Bone className="h-3 w-28" />
              <Bone className="mt-3 h-5 w-11/12" />
              <Bone className="mt-2 h-5 w-2/3" />
              <Bone className="mt-3 h-3 w-40" />
            </div>
            <Bone className="hidden aspect-video w-40 shrink-0 rounded-xl sm:block" />
          </SkelCard>
        ))}
      </div>
    </Frame>
  );
}

/** Plain prose page (terms, privacy, docs, forms). */
export function ProseSkeleton({ label = "page" }: { label?: string }) {
  return (
    <Frame label={label}>
      <SkelCard className="mx-auto max-w-3xl">
        <Bone className="h-8 w-56" />
        <Bone className="mt-3 h-3.5 w-full max-w-md" />
        <div className="mt-8 space-y-7">
          {[5, 4, 6, 3].map((n, i) => (
            <div key={i}>
              <Bone className="mb-3 h-5 w-48" />
              <BoneLines lines={n} />
            </div>
          ))}
        </div>
      </SkelCard>
    </Frame>
  );
}

/** Tile menu (More). */
export function TilesSkeleton({ label = "menu" }: { label?: string }) {
  return (
    <Frame label={label}>
      {[8, 12, 6].map((n, s) => (
        <div key={s} className="mb-6">
          <Bone className="mb-3 h-4 w-24" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: n }, (_, i) => (
              <SkelCard key={i}>
                <Bone className="h-4 w-2/3" />
              </SkelCard>
            ))}
          </div>
        </div>
      ))}
    </Frame>
  );
}
