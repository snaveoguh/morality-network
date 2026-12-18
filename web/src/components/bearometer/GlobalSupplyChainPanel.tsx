import { getGlobalSupplySnapshot } from "@/lib/bearometer/global-supply";
import {
  MIN_REGION_READINGS,
  MIN_WINDOW_FILL,
  STRAIN_THRESHOLD,
  isScored,
  type DataReading,
  type GlobalLabel,
  type NewsReading,
  type RegionReading,
} from "@/lib/bearometer/global-supply-score";
import { HALF_LIFE_HOURS } from "@/lib/bearometer/supply-chain-score";
import { SOURCE_KIND_WEIGHT } from "@/lib/bearometer/supply-chain-sources";
import {
  ASSET_LABEL,
  type AssetLink,
  type DataIndicatorDef,
} from "@/lib/bearometer/global-supply-taxonomy";
import { ChinaSupplyChainBody, chinaSnapshotMeta } from "./SupplyChainPanel";

// Server component: supply-chain strain by region, with the China
// critical-minerals cards kept intact inside East Asia. Rendered under
// Suspense on /signals so slow sources never hold up the page.
// One ink colour throughout (brand rule: no red on black, no badges);
// status is plain small text.

const LABEL_TEXT: Record<GlobalLabel, string> = {
  STRAINED: "Strained",
  EASING: "Easing",
  STEADY: "Steady",
  STALE: "Out of date",
  "LOW FILL": "Too few days reported",
  "NO DATA": "No data",
  INSUFFICIENT: "Insufficient data",
};

const DIRECTION_MARK = { disrupting: "▲", easing: "▼", neutral: "·" } as const;

function ago(pubDate: string): string {
  const hours = Math.max(0, (Date.now() - Date.parse(pubDate)) / 3_600_000);
  if (!Number.isFinite(hours)) return "";
  if (hours < 1) return "<1h";
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

/** "38 min" / "3h" / "2d" since an ISO time. */
function age(iso: string): string {
  const minutes = Math.max(0, (Date.now() - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 90) return `${Math.max(1, Math.round(minutes))} min`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h`;
  return `${Math.round(minutes / 1440)}d`;
}

function signed(n: number, digits = 2): string {
  return `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(digits)}`;
}

function formatValue(n: number): string {
  const abs = Math.abs(n);
  return n.toLocaleString("en-GB", { maximumFractionDigits: abs >= 1000 ? 0 : abs >= 10 ? 1 : 2 });
}

function formatAsOf(date: string): string {
  const monthly = /^\d{4}-\d{2}$/.test(date);
  const d = new Date(monthly ? `${date}-01T00:00:00Z` : `${date}T00:00:00Z`);
  if (!Number.isFinite(d.getTime())) return date;
  return d.toLocaleDateString("en-GB", monthly ? { month: "short", year: "numeric", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" });
}

function changeText(def: DataIndicatorDef, reading: DataReading): string | null {
  if (reading.change === null) return null;
  if (def.changeWords) {
    const words = reading.change >= 0 ? def.changeWords.up : def.changeWords.down;
    return `${signed(reading.change * 100, 0)}%, ${words}`;
  }
  if (def.compare.kind === "level-vs") {
    const pts = Math.abs(reading.change).toFixed(1);
    return `${pts} ${reading.change >= 0 ? "above" : "below"} the ${def.compare.versus}`;
  }
  return `${signed(reading.change * 100, 0)}% vs ${def.compare.versus}`;
}

/** Pressure bar from a centre rule; one ink, grows right for strain, left for easing. */
function PressureBar({ pressure, muted = false }: { pressure: number; muted?: boolean }) {
  const width = `${Math.min(50, Math.abs(pressure) * 50)}%`;
  const side = pressure >= 0 ? { left: "50%" } : { right: "50%" };
  return (
    <span className="relative block h-2 w-full" aria-hidden>
      <span className="absolute inset-0 rounded-full bg-[var(--paper-dark)]" />
      <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-[var(--ink-faint)]" />
      <span
        className={`absolute inset-y-0 rounded-full ${muted ? "bg-[var(--skel)]" : "bg-[var(--ink)]"}`}
        style={{ ...side, width }}
      />
    </span>
  );
}

function Status({ label, pressure }: { label: GlobalLabel; pressure: number }) {
  const scored = isScored({ label });
  return (
    <span className="shrink-0 font-mono text-[10px] text-[var(--ink-light)]">
      {LABEL_TEXT[label]}
      {scored && ` ${signed(pressure)}`}
    </span>
  );
}

function Assets({ links }: { links: AssetLink[] }) {
  const order = ["documented", "plausible", "speculative"] as const;
  const groups = order
    .map((strength) => ({ strength, links: links.filter((l) => l.strength === strength) }))
    .filter((g) => g.links.length > 0);
  return (
    <p className="mt-1 text-[11px] leading-snug text-[var(--ink-faint)]">
      <span className="text-[var(--ink-light)]">When strained, has tended to move: </span>
      {groups.map((g, i) => (
        <span key={g.strength}>
          {i > 0 && "; "}
          {g.links.map((l) => `${ASSET_LABEL[l.asset]} ${l.whenStrained === "up" ? "↑" : "↓"}`).join(", ")}{" "}
          ({g.strength})
        </span>
      ))}
    </p>
  );
}

function DataRow({ reading }: { reading: DataReading }) {
  const { def } = reading;
  const change = changeText(def, reading);
  return (
    <li className="mb-3 rounded-xl bg-[var(--paper-tint)] px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-[13px] font-bold leading-tight text-[var(--ink)]">{def.label}</h4>
        <Status label={reading.label} pressure={reading.pressure} />
      </div>
      <div className="mt-1.5">
        <PressureBar pressure={reading.pressure} muted={!isScored(reading)} />
      </div>
      {reading.servedFromCacheAt && (
        <p className="mt-1 font-mono text-[10px] text-[var(--ink)]">
          Source failed this cycle · showing the last good reading, fetched {age(reading.servedFromCacheAt)} ago
        </p>
      )}
      <p className="mt-1 font-mono text-[10px] text-[var(--ink-light)]">
        {reading.latest === null ? (
          "Source did not return data this cycle"
        ) : (
          <>
            {formatValue(reading.latest)} {def.unit}
            {change && ` · ${change}`}
            {reading.asOf && ` · ${formatAsOf(reading.asOf)}`}
          </>
        )}
      </p>
      {reading.fill && (
        <p className="mt-0.5 font-mono text-[10px] text-[var(--ink-faint)]">
          Days reported: {fillDays(reading.fill[1])} latest · {fillDays(reading.fill[0])} a year earlier
          {reading.label === "LOW FILL" &&
            ` · not scored (needs ${Math.ceil(MIN_WINDOW_FILL * 14)}/14 on both sides)`}
        </p>
      )}
      {def.note && (
        <p className="mt-1 text-[11px] leading-snug text-[var(--ink-light)]">{def.note}</p>
      )}
      <p className="mt-1 font-body-serif text-[12px] leading-snug text-[var(--ink)]">{def.why}</p>
      {/* Read-across only makes sense for a current, scored reading. */}
      {isScored(reading) && !reading.servedFromCacheAt && <Assets links={def.assets} />}
      <p className="mt-0.5 text-[10px] text-[var(--ink-faint)]">
        <a href={def.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">
          {def.sourceName}
        </a>
        {" · "}
        {def.measures}
      </p>
    </li>
  );
}

function fillDays(fill: number): string {
  return `${Math.round(fill * 14)}/14`;
}

function NewsRow({ reading }: { reading: NewsReading }) {
  const { def } = reading;
  return (
    <li className="mb-3 rounded-xl bg-[var(--paper-tint)] px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-[13px] font-bold leading-tight text-[var(--ink)]">News: {def.label}</h4>
        <Status label={reading.label} pressure={reading.pressure} />
      </div>
      <div className="mt-1.5">
        <PressureBar pressure={reading.pressure} muted={reading.label === "NO DATA"} />
      </div>
      <p className="mt-1 font-mono text-[10px] text-[var(--ink-light)]">
        {reading.itemCount} headlines, 7 days · {reading.disruptingCount} disrupting · {reading.easingCount} easing
      </p>
      <p className="mt-1 font-body-serif text-[12px] leading-snug text-[var(--ink)]">{def.why}</p>
      {isScored(reading) && <Assets links={def.assets} />}
      {reading.headlines.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {reading.headlines.map((h) => (
            <li key={h.id} className="font-body-serif text-[12px] leading-snug text-[var(--ink)]">
              <span className="mr-1 font-mono text-[9px] text-[var(--ink-faint)]">{DIRECTION_MARK[h.direction]}</span>
              <a href={h.link} target="_blank" rel="noopener noreferrer" className="hover:underline">
                {h.title}
              </a>
              <span className="ml-1 text-[10px] text-[var(--ink-faint)]">
                {h.source}
                {h.bias?.fundingModel === "state" && " (state)"} · {ago(h.pubDate)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const SOURCE_KIND_TEXT: Record<keyof typeof SOURCE_KIND_WEIGHT, string> = {
  government: "Government",
  "state-media": "State media",
  independent: "Independent press",
  aggregator: "Aggregator (Google News)",
};

/** How every number above is made, with the constants the code actually uses. */
function Methodology() {
  const t = STRAIN_THRESHOLD.toFixed(2);
  return (
    <details className="mt-4 rounded-xl bg-[var(--paper-tint)] px-3 py-2.5">
      <summary className="cursor-pointer text-[12px] font-bold text-[var(--ink)]">How the regional index is scored</summary>
      <div className="mt-2 space-y-2 text-[12px] leading-snug text-[var(--ink-light)]">
        <p>
          <span className="text-[var(--ink)]">Data series.</span>{" "}
          <span className="font-mono text-[11px]">pressure = tanh(polarity × change / scale)</span>. The change is
          against the baseline shown on each row (3-month average, a year earlier, or a fixed reference). Polarity is +1
          when a rise means strain (prices, freight, Cape traffic) and −1 when a rise means relief (transits, stocks,
          factory confidence). The scale is set per series to its usual swing.
        </p>
        <p>
          <span className="text-[var(--ink)]">News.</span>{" "}
          <span className="font-mono text-[11px]">pressure = tanh(Σ sign × sourceWeight × recencyDecay / 2)</span>.
          Each headline is tagged disrupting (+1), easing (−1) or neutral (0) by keyword rules; no AI is involved.
          (The China critical-minerals cards are the one exception: an AI classifier rules on headlines their
          keywords leave neutral.)
          Recency decay halves every {HALF_LIFE_HOURS} hours. Source weights:{" "}
          {(Object.keys(SOURCE_KIND_WEIGHT) as Array<keyof typeof SOURCE_KIND_WEIGHT>)
            .map((k) => `${SOURCE_KIND_TEXT[k]} ${SOURCE_KIND_WEIGHT[k]}`)
            .join(", ")}
          .
        </p>
        <p>
          <span className="text-[var(--ink)]">tanh saturates.</span> It flattens towards ±1, so a handful of fresh
          headlines pointing the same way can approach ±1 on their own. A reading near ±1 means &ldquo;one-sided&rdquo;,
          not &ldquo;extreme&rdquo;.
        </p>
        <p>
          <span className="text-[var(--ink)]">Regions.</span> The label is the plain mean of the region&rsquo;s scored
          data series. News is shown beside it and never moves it. A region is scored only with at least{" "}
          {MIN_REGION_READINGS} scored readings, one of them data; otherwise it says insufficient data. Coverage is shown
          as readings scored / readings listed. Out-of-date series, and PortWatch windows with fewer than{" "}
          {Math.ceil(MIN_WINDOW_FILL * 14)} of 14 days reported on either side, are shown but not scored.
        </p>
        <p>
          <span className="text-[var(--ink)]">Labels.</span> Strained at {t} or above, easing at −{t} or below, steady
          in between.{" "}
          <span className="text-[var(--ink)]">
            These cut-offs are unvalidated: they have not been calibrated against forward returns, and the series are
            not yet z-scored against their own history.
          </span>{" "}
          Treat the labels as a description of the inputs, not a signal.
        </p>
      </div>
    </details>
  );
}

function RegionOverviewRow({ region }: { region: RegionReading }) {
  return (
    <a
      href={`#supply-${region.region.id}`}
      className="group -mx-2 grid grid-cols-[minmax(0,1fr)_72px_96px] items-center gap-3 rounded-lg px-2 py-1 text-[13px] text-[var(--ink)] transition-colors hover:bg-[var(--paper-tint)] @2xl:grid-cols-[220px_minmax(0,1fr)_110px]"
    >
      <span className="truncate">
        <span className="group-hover:underline group-hover:underline-offset-4">{region.region.label}</span>
        <span className="ml-1.5 font-mono text-[10px] text-[var(--ink-faint)]">
          {region.scoredCount}/{region.totalCount}
        </span>
      </span>
      <PressureBar pressure={region.pressure} muted={!isScored(region)} />
      <span className="text-right">
        <Status label={region.label} pressure={region.pressure} />
      </span>
    </a>
  );
}

export async function GlobalSupplyChainPanel() {
  const snapshot = await getGlobalSupplySnapshot();
  const { regions, china } = snapshot;
  const dataLabel = new Map(regions.flatMap((r) => r.data.map((d) => [d.def.id, d.def.label] as const)));
  const failed = [...snapshot.dataSourcesFailed.map((id) => dataLabel.get(id) ?? id), ...snapshot.newsSourcesEmpty];
  const chinaLive = china.itemsScanned > 0;

  // Nothing came back from any source: hide the panel rather than show an
  // empty box. The signals below still fill the page.
  if (regions.every((r) => r.scoredCount === 0) && !chinaLive) return null;

  return (
    <section className="mb-6 space-y-3" aria-label="Global supply chain">
      <div className="card card-pad">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="news-label text-[20px] leading-tight text-[var(--ink)]">
            Supply chain — global
          </h2>
          <p className="font-mono text-[10px] text-[var(--ink-faint)]">
            {new Date(snapshot.generatedAt).toUTCString().slice(5, 22)} UTC
          </p>
        </div>
        <p className="mt-0.5 text-[11px] text-[var(--ink-faint)]">
          Signals and data, not financial advice
        </p>
        <p className="mt-2 max-w-3xl font-body-serif text-[13px] italic leading-relaxed text-[var(--ink-light)]">
          Shipping through the main sea chokepoints, freight and commodity prices, factory surveys and a weekly news
          sweep for each region. Each reading runs from easing (−1) to strained (+1) against its own normal level. A
          region&rsquo;s label is the plain average of its data series; news is shown beside it, not in it. Headlines
          are scored by keyword rules, not by AI. The assets listed are where such strain has tended to show up, not a
          forecast. Untested: the labels have not been checked against prices yet, and nothing trades on them.
        </p>

        <div className="mt-4 space-y-1">
          {regions.map((region) => (
            <RegionOverviewRow key={region.region.id} region={region} />
          ))}
        </div>
        <Methodology />
        {failed.length > 0 && (
          <p className="mt-3 font-mono text-[10px] text-[var(--ink-faint)]">Fetch failed this cycle (last good value kept where there is one): {failed.join(", ")}</p>
        )}
      </div>

      <div className="grid gap-3">
        {regions.map((region) => (
          <section key={region.region.id} id={`supply-${region.region.id}`} className="card card-pad scroll-mt-20">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 className="news-label text-[20px] leading-tight text-[var(--ink)]">{region.region.label}</h3>
              <Status label={region.label} pressure={region.pressure} />
            </div>
            <p className="mt-1 text-[11px] text-[var(--ink-faint)]">
              {region.region.covers} · coverage {region.scoredCount}/{region.totalCount} readings scored
              {region.label === "INSUFFICIENT" &&
                ` (needs ${MIN_REGION_READINGS}, at least one a data series)`}
            </p>
            <p className="mt-0.5 font-mono text-[10px] text-[var(--ink-light)]">
              Data: {LABEL_TEXT[region.label]}
              {isScored(region) && ` ${signed(region.pressure)} (mean of ${region.dataScoredCount} series)`}
              {" · "}News, not in the label: {LABEL_TEXT[region.newsLabel]}
              {isScored({ label: region.newsLabel }) && ` ${signed(region.newsPressure)}`}
            </p>
            {region.region.note && (
              <p className="mt-1 max-w-3xl text-[11px] leading-snug text-[var(--ink-light)]">{region.region.note}</p>
            )}
            <ul className="mt-3 @2xl:columns-2 @2xl:gap-3 [&>li]:break-inside-avoid">
              {region.data.map((reading) => (
                <DataRow key={reading.def.id} reading={reading} />
              ))}
              {region.news.map((reading) => (
                <NewsRow key={reading.def.id} reading={reading} />
              ))}
            </ul>

            {region.region.id === "east-asia" && chinaLive && (
              <div className="mt-3">
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="news-label text-[17px] leading-tight text-[var(--ink)]">China — critical minerals</h4>
                  <p className="font-mono text-[10px] text-[var(--ink-faint)]">
                    {chinaSnapshotMeta(china)}
                  </p>
                </div>
                <ChinaSupplyChainBody snapshot={china} />
              </div>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}

export function GlobalSupplyChainPanelSkeleton() {
  return (
    <section className="card card-pad mb-6" role="status" aria-busy="true">
      <h2 className="news-label text-[20px] leading-tight text-[var(--ink)]">
        Supply chain — global
      </h2>
      <p className="mt-1 font-body-serif text-sm italic text-[var(--ink-faint)]">Reading shipping, price and news sources…</p>
      <div className="mt-4 space-y-2.5" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <span className="skel block h-3 w-28 rounded-md" />
            <span className="skel block h-2 flex-1 rounded-full" />
            <span className="skel block h-3 w-16 rounded-md" />
          </div>
        ))}
      </div>
    </section>
  );
}
