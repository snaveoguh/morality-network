import { getSupplyChainSnapshot } from "@/lib/bearometer/supply-chain";
import type {
  PressureLabel,
  SupplyChainIndicator,
  SupplyChainSnapshot,
  TaggedSupplyChainItem,
} from "@/lib/bearometer/supply-chain-score";
import type { WatchTicker } from "@/lib/bearometer/supply-chain-taxonomy";

// Server component: China supply-chain pressure per component group.
// Rendered under Suspense on /signals so slow feeds never hold up the page.

// Status is plain small text in one ink (brand: no badges, no red/green).
const LABEL_CLASS: Record<PressureLabel, string> = {
  TIGHTENING: "text-[var(--ink)]",
  EASING: "text-[var(--ink)]",
  MIXED: "text-[var(--ink-light)]",
  "NO DIRECTION": "text-[var(--ink-faint)]",
  QUIET: "text-[var(--ink-faint)]",
};

const DIRECTION_MARK: Record<TaggedSupplyChainItem["direction"], string> = {
  tightening: "▲",
  easing: "▼",
  neutral: "·",
};

function ago(pubDate: string): string {
  const hours = Math.max(0, (Date.now() - Date.parse(pubDate)) / 3_600_000);
  if (!Number.isFinite(hours)) return "";
  if (hours < 1) return "<1h";
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

function PressureBar({ pressure }: { pressure: number }) {
  const width = `${Math.min(50, Math.abs(pressure) * 50)}%`;
  const side = pressure >= 0 ? { left: "50%" } : { right: "50%" };
  return (
    <div className="relative h-1.5 w-full rounded-full bg-[var(--paper-dark)]" aria-hidden>
      <div className="absolute top-0 h-full w-0.5 -translate-x-1/2 rounded-full bg-[var(--ink-faint)]" style={{ left: "50%" }} />
      <div
        className="absolute top-0 h-full rounded-full bg-[var(--ink)]"
        style={{ ...side, width }}
      />
    </div>
  );
}

function Tickers({ title, tickers, lean }: { title: string; tickers: WatchTicker[]; lean: string | null }) {
  return (
    <div>
      <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
        {title}
        {lean && <span className="block text-[var(--ink-light)]">{lean}</span>}
      </p>
      <p className="mt-0.5 font-mono text-[10px] text-[var(--ink)]">
        {tickers.map((t, i) => (
          <span key={t.symbol} title={t.name}>
            {i > 0 && ", "}
            {t.symbol}
          </span>
        ))}
      </p>
    </div>
  );
}

function leans(label: PressureLabel): { exChina: string | null; exposed: string | null } {
  if (label === "TIGHTENING") return { exChina: "signal leans for", exposed: "signal leans against" };
  if (label === "EASING") return { exChina: "signal leans against", exposed: "signal leans for" };
  return { exChina: null, exposed: null };
}

function IndicatorCard({ indicator }: { indicator: SupplyChainIndicator }) {
  const { group, label, pressure, itemCount, tighteningCount, easingCount, headlines } = indicator;
  const lean = leans(label);
  return (
    <div className="rounded-xl bg-[var(--paper-tint)] p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-headline text-base leading-tight text-[var(--ink)]">{group.label}</h3>
          <p className="mt-0.5 font-mono text-[10px] uppercase tracking-wider text-[var(--ink-faint)]">
            {group.components} → {group.endUses}
          </p>
        </div>
        <span className={`shrink-0 text-[11px] capitalize ${LABEL_CLASS[label]}`}>
          {label.toLowerCase()}
        </span>
      </div>

      <div className="mt-2">
        <PressureBar pressure={pressure} />
        <p className="mt-1 font-mono text-[10px] text-[var(--ink-faint)]">
          pressure {pressure >= 0 ? "+" : ""}
          {pressure.toFixed(2)} · {itemCount} items · {tighteningCount} tightening · {easingCount} easing
        </p>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <Tickers title="Ex-China supply" tickers={group.exChinaSupply} lean={lean.exChina} />
        <Tickers title="Exposed buyers" tickers={group.exposed} lean={lean.exposed} />
      </div>

      {headlines.length > 0 && (
        <ul className="mt-3 space-y-1">
          {headlines.map((h) => (
            <li key={h.id} className="font-body-serif text-[11px] leading-snug text-[var(--ink)]">
              <span className="mr-1 font-mono text-[9px] text-[var(--ink-faint)]">{DIRECTION_MARK[h.direction]}</span>
              <a href={h.link} target="_blank" rel="noopener noreferrer" className="hover:underline">
                {h.title}
              </a>
              <span className="ml-1 font-mono text-[10px] text-[var(--ink-faint)]">
                {h.source}
                {h.bias?.fundingModel === "state" && " (state)"} · {ago(h.pubDate)}
                {h.directionBy === "llm" && " · AI-labelled"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** China cards, intro and source notes, without the section heading. Reused by the global panel. */
export function ChinaSupplyChainBody({ snapshot }: { snapshot: SupplyChainSnapshot }) {
  return (
    <>
      <p className="mb-3 font-body-serif text-xs italic text-[var(--ink-light)]">
        Chinese government notices and press on rare earths, chip metals and battery materials, grouped by the
        components they feed. Pressure runs from easing (−1) to tightening (+1), weighted toward official notices
        and recent news. Watchlists show which side of each chain the signal points at. Untested indicator:
        every reading is recorded so it can be scored against prices, and nothing trades on it.
      </p>
      {/* Feeds down → no cards (the caller hides the block entirely). */}
      {snapshot.itemsScanned > 0 && (
        <div className="grid gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
          {snapshot.indicators.map((indicator) => (
            <IndicatorCard key={indicator.group.id} indicator={indicator} />
          ))}
        </div>
      )}
      {snapshot.sourcesEmpty.length > 0 && (
        <p className="mt-2 font-mono text-[10px] text-[var(--ink-faint)]">
          No items this cycle from: {snapshot.sourcesEmpty.join(", ")}
        </p>
      )}
    </>
  );
}

export function chinaSnapshotMeta(snapshot: SupplyChainSnapshot): string {
  return (
    `${snapshot.itemsTagged} tagged of ${snapshot.itemsScanned} headlines · ${snapshot.sourcesOk.length}/` +
    `${snapshot.sourcesOk.length + snapshot.sourcesEmpty.length} sources`
  );
}

export async function SupplyChainPanel() {
  const snapshot = await getSupplyChainSnapshot();
  // Feeds unavailable: hide the panel rather than show an empty box.
  if (snapshot.itemsScanned === 0) return null;
  return (
    <section className="card card-pad mb-6">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="news-label text-[20px] leading-tight text-[var(--ink)]">
          Supply chain — China
        </h2>
        <p className="font-mono text-[10px] text-[var(--ink-faint)]">
          {chinaSnapshotMeta(snapshot)} · {new Date(snapshot.generatedAt).toUTCString().slice(5, 22)} UTC
        </p>
      </div>
      <ChinaSupplyChainBody snapshot={snapshot} />
    </section>
  );
}

export function SupplyChainPanelSkeleton() {
  return (
    <section className="card card-pad mb-6">
      <div className="mb-2">
        <h2 className="news-label text-[20px] leading-tight text-[var(--ink)]">
          Supply chain — China
        </h2>
      </div>
      <p className="font-body-serif text-sm italic text-[var(--ink-faint)]">Reading Chinese supply-chain sources…</p>
    </section>
  );
}
