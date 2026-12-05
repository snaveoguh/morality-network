import Link from "next/link";
import type { FeedItem } from "@/lib/rss";
import type { PooterOriginal } from "@/lib/editorial-archive";
import { computeEntityHash } from "@/lib/entity";
import { biasBucket, biasWords, timeAgo, topTags } from "@/lib/front";
import { NewsSection, type NewsItem, type NewsTab } from "./NewsSection";

// ============================================================================
// FRONT FEED — the direction C front page body (server component)
//
// Signals and charts lead; the day's news sits below them behind section
// tabs. Every block is a direct child of <FrontGrid> so the page can
// interleave blocks that stream in through their own Suspense boundaries
// (lead, Bearometer signals, ledger, commentary):
//
//   phone (flex column, by `order`)      ≥1024 (12-col grid)
//   0 Trending row (NewsSection)         row 1  Trending ─────────── 12
//   1 Lead story        (AsyncMasthead)  row 2  Lead ──────── 9 │ Ledger 3
//   2 Bearometer signals (AsyncSignals)  row 3  Signals ───── 9 │ rail
//   3 Claim Ledger cards (LedgerStrip)   then   (cards, no rules)
//   4 Feed-mix chart (card)                     Data: text 4 │ chart 8
//   5 News, tabbed (NewsSection)                Commentary 4 │ News 8
//   6 pooter1 + Conversation (AsyncCommentary)  Originals ─────────── 12
//   7 Pooter originals (sideways cards)
// ============================================================================

const NEWS_PER_TAB = 60;

const TABS: NewsTab[] = [
  { value: "latest", label: "Latest", categories: [] },
  { value: "world", label: "World", categories: ["World"] },
  { value: "politics", label: "Politics", categories: ["Politics", "Governance"] },
  { value: "markets", label: "Business & markets", categories: ["Business", "Crypto"] },
  { value: "tech", label: "Tech & science", categories: ["Tech", "Science"] },
  { value: "environment", label: "Environment", categories: ["Environment"] },
  { value: "sport", label: "Sport", categories: ["Sport"] },
];

export function FrontGrid({ children }: { children: React.ReactNode }) {
  // Row 3 is 1fr so the ledger rail (rows 2-3) grows the signals row,
  // never the lead row.
  // No rules between blocks: each is a white card on the grey ground,
  // separated by the grid gap (depth system).
  return <div className="flex flex-col gap-4 lg:grid lg:grid-cols-12 lg:grid-rows-[auto_auto_1fr]">{children}</div>;
}

function sourceLine(item: FeedItem): string {
  return [item.source, biasWords(item.bias?.bias), timeAgo(item.pubDate)]
    .filter(Boolean)
    .join(" · ");
}

// ── Feed-mix chart (white card, one ink colour) ─────────────────────────────

function FeedMixChart({ items }: { items: FeedItem[] }) {
  const seen = new Set<string>();
  const counts = { Left: 0, Centre: 0, Right: 0 };
  for (const item of items) {
    const bias = item.bias;
    if (!bias || seen.has(bias.domain)) continue;
    seen.add(bias.domain);
    counts[biasBucket(bias.bias)] += 1;
  }
  const total = counts.Left + counts.Centre + counts.Right;
  if (total === 0) return null;
  const rows = (Object.keys(counts) as Array<keyof typeof counts>).map((label) => ({
    label,
    pct: Math.round((counts[label] / total) * 100),
  }));
  const max = Math.max(...rows.map((r) => r.pct));
  const dateStr = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

  return (
    <section
      aria-label="Where today’s feed comes from"
      className="card card-pad order-4 text-[var(--ink)] lg:order-[11] lg:col-span-12"
    >
      <div className="flex flex-col gap-4 @3xl:grid @3xl:grid-cols-12 @3xl:gap-8">
        <div className="flex flex-col gap-2.5 @3xl:col-span-4">
          <span className="hidden text-[13px] font-semibold text-[var(--ink-faint)] @3xl:block">Data ›</span>
          <h2 className="news-head text-[22px] leading-[1.15] @3xl:text-[28px] @3xl:leading-[1.12]">
            Where today&rsquo;s feed comes from
          </h2>
          <p className="text-[14px] leading-normal text-[var(--ink-light)] @3xl:text-[15px]">
            Share of the {total} sources in today&rsquo;s feed, by rated bias. Every chart on pooter world is drawn
            from data we collect ourselves.
          </p>
        </div>
        <div className="flex flex-col gap-3 @3xl:col-span-8 @3xl:justify-center">
          <span className="hidden text-[15px] text-[var(--ink-light)] @3xl:block">
            Today&rsquo;s feed by rated source bias, {total} sources
          </span>
          <div className="flex flex-col gap-2.5 text-[13px] @3xl:text-sm">
            {rows.map((r) => (
              <div key={r.label} className="grid grid-cols-[56px_1fr_40px] items-center gap-2">
                <span>{r.label}</span>
                <span
                  className="h-[18px] rounded-[5px] bg-[var(--ink)] @3xl:h-6"
                  style={{ width: `${max ? (r.pct / max) * 100 : 0}%` }}
                />
                <span className="text-right font-bold tabular-nums">{r.pct}%</span>
              </div>
            ))}
          </div>
          <span className="text-[11px] text-[var(--ink-faint)] @3xl:text-xs">
            Source: pooter.world feed crawl, {dateStr} &middot; updates live
          </span>
        </div>
      </div>
    </section>
  );
}

// ── Pooter originals (sideways cards, like the ledger) ──────────────────────

function OriginalsRow({ originals }: { originals: PooterOriginal[] }) {
  return (
    <section aria-label="Pooter originals" className="order-[7] -mx-4 pt-2 lg:order-[14] lg:col-span-12 lg:mx-0">
      <Link href="/originals" className="news-label px-4 text-xl leading-tight text-[var(--ink)] hover:underline hover:decoration-1 hover:underline-offset-4 lg:px-0">
        Pooter originals ›
      </Link>
      {/* Vertical padding keeps the cards' shadow and lift inside the scroller. */}
      <div className="scrollbar-hide mt-1 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-4 px-4 pb-4 pt-2 lg:grid lg:grid-cols-4 lg:gap-4 lg:overflow-visible lg:px-0">
        {originals.map((o) => (
          <Link
            key={o.hash}
            href={`/article/${o.hash}`}
            className="card lift group flex w-[240px] shrink-0 snap-start flex-col lg:w-auto"
          >
            {o.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={o.imageUrl} alt="" loading="lazy" className="halftone aspect-[3/2] w-full object-cover" />
            ) : (
              <span aria-hidden className="halftone aspect-[3/2] w-full" />
            )}
            <span className="flex flex-col gap-1.5 p-4">
              <span className="text-xs text-[var(--ink-faint)]">
                {[o.source, timeAgo(o.generatedAt)].filter(Boolean).join(" · ")}
              </span>
              <span className="news-head line-clamp-3 text-lg leading-[1.22] text-[var(--ink)] group-hover:underline group-hover:decoration-[var(--ink-faint)] group-hover:decoration-1 group-hover:underline-offset-4">
                {o.title}
              </span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

// ── Composition ─────────────────────────────────────────────────────────────

/** Newest stories per tab and per trending tag, newsroom picks first in
 *  Latest, as plain data. */
function newsItems(rssItems: FeedItem[], publishedHashes: Set<string>, trending: string[]): NewsItem[] {
  const toNews = (item: FeedItem): NewsItem => ({
    id: item.id,
    href: `/article/${computeEntityHash(item.link)}`,
    title: item.title,
    meta: sourceLine(item),
    imageUrl: item.imageUrl || undefined,
    category: item.category,
    tags: (item.tags ?? []).map((t) => t.toLowerCase()),
  });
  const picked = rssItems.filter((i) => publishedHashes.has(computeEntityHash(i.link)));
  const ordered = [...picked, ...rssItems.filter((i) => !picked.includes(i))];
  // Keep the payload small: at most NEWS_PER_TAB per category and per
  // trending tag, plus the newest NEWS_PER_TAB overall for Latest.
  const perGroup = new Map<string, number>();
  const keep = new Set<FeedItem>(ordered.slice(0, NEWS_PER_TAB));
  const take = (key: string, item: FeedItem) => {
    const n = perGroup.get(key) ?? 0;
    if (n < NEWS_PER_TAB) {
      keep.add(item);
      perGroup.set(key, n + 1);
    }
  };
  for (const item of ordered) {
    take(`c:${item.category}`, item);
    for (const tag of item.tags ?? []) {
      const key = tag.toLowerCase();
      if (trending.includes(key)) take(`t:${key}`, item);
    }
  }
  return ordered.filter((i) => keep.has(i)).map(toNews);
}

export function FrontFeed({
  rssItems,
  publishedHashes,
  originals = [],
}: {
  rssItems: FeedItem[];
  publishedHashes: Set<string>;
  originals?: PooterOriginal[];
}) {
  const tags = topTags(rssItems.slice(0, 200), 6);
  const news = newsItems(rssItems, publishedHashes, tags);
  // Only offer tabs that have something in them today.
  const tabs = TABS.filter(
    (t) => t.categories.length === 0 || news.filter((n) => t.categories.includes(n.category)).length >= 3,
  );

  return (
    <>
      <FeedMixChart items={rssItems} />
      {news.length > 0 && <NewsSection items={news} tabs={tabs} trending={tags} total={rssItems.length} />}
      {originals.length > 0 && <OriginalsRow originals={originals.slice(0, 8)} />}
    </>
  );
}
