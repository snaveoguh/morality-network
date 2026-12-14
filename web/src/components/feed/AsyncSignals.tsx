import Link from "next/link";
import { getAggregatedMarketSignals, type AggregatedMarketSignal } from "@/lib/trading/signals";

// ============================================================================
// SIGNALS BAND — the Bearometer on the front page, straight under the lead.
//
// Long-run direction per asset, aggregated from every news report the
// swarm and the newsroom have scored (recency-weighted, penalised when
// reports disagree). One ink colour: the bar grows left for bearish, right
// for bullish from a centre rule. Data, not advice.
//
// phone: order 2, under the lead          ≥1024: 9 cols, row 3 beside the ledger
// ============================================================================

const SHOWN = 8;

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

function SignalsFrame({ meta, children }: { meta: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section
      aria-label="Bearometer"
      className="card card-pad order-2 lg:col-span-9 lg:row-start-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Link href="/signals" className="news-label text-xl leading-tight text-[var(--ink)] hover:underline hover:decoration-1 hover:underline-offset-4">
          Bearometer ›
        </Link>
        <span className="text-xs text-[var(--ink-faint)]">Signals and data, not financial advice</span>
      </div>
      <p className="mb-4 mt-1 text-[13px] text-[var(--ink-faint)]">{meta}</p>
      {children}
    </section>
  );
}

export function SignalsSkeleton() {
  return (
    <SignalsFrame meta={<span className="skel inline-block h-3 w-56 rounded-md" />}>
      <div className="grid gap-x-8 gap-y-2.5 @2xl:grid-cols-2">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="skel h-5 rounded-md" />
        ))}
      </div>
    </SignalsFrame>
  );
}

// ── The meter ──────────────────────────────────────────────────────────────
// One reading for the whole board: the mean score of every scored asset,
// weighted by how many reports back it. −1 = all bearish, +1 = all bullish.
// A semicircle in one ink colour with a needle; no red/green (pooter-brand).

function overallReading(signals: AggregatedMarketSignal[]): number {
  let num = 0;
  let den = 0;
  for (const s of signals) {
    const w = Math.max(1, s.observations);
    num += Math.max(-1, Math.min(1, s.score)) * w;
    den += w;
  }
  return den > 0 ? num / den : 0;
}

function readingLabel(r: number): string {
  const a = Math.abs(r);
  if (a < 0.1) return "Neutral";
  const side = r < 0 ? "bearish" : "bullish";
  return a < 0.35 ? `Leaning ${side}` : side.charAt(0).toUpperCase() + side.slice(1);
}

const CX = 100;
const CY = 100;
const R = 84;

function polar(value: number, radius: number) {
  // value −1 → left (180°), 0 → top (90°), +1 → right (0°)
  const t = Math.PI * (1 - (value + 1) / 2);
  return { x: CX + radius * Math.cos(t), y: CY - radius * Math.sin(t) };
}

function Gauge({ reading }: { reading: number | null }) {
  const needle = reading === null ? null : polar(Math.max(-1, Math.min(1, reading)), R - 16);
  return (
    <svg viewBox="0 0 200 112" className="h-auto w-[180px] shrink-0" role="img" aria-label={
      reading === null ? "Bearometer: no reading yet" : `Bearometer reading: ${readingLabel(reading)}`
    }>
      <path
        d={`M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`}
        fill="none"
        style={{ stroke: "var(--rule)" }}
        strokeWidth={10}
        strokeLinecap="butt"
      />
      {[-1, -0.5, 0, 0.5, 1].map((v) => {
        const a = polar(v, R + 7);
        const b = polar(v, R - 7);
        return (
          <line key={v} x1={a.x} y1={a.y} x2={b.x} y2={b.y} style={{ stroke: "var(--ink-faint)" }} strokeWidth={v === 0 ? 2 : 1} />
        );
      })}
      {needle ? (
        <>
          <line x1={CX} y1={CY} x2={needle.x} y2={needle.y} style={{ stroke: "var(--ink)" }} strokeWidth={3} strokeLinecap="round" />
          <circle cx={CX} cy={CY} r={6} style={{ fill: "var(--ink)" }} />
        </>
      ) : (
        <circle cx={CX} cy={CY} r={6} fill="none" style={{ stroke: "var(--ink-faint)" }} strokeWidth={2} />
      )}
    </svg>
  );
}

function Meter({ signals }: { signals: AggregatedMarketSignal[] }) {
  const has = signals.length > 0;
  const reading = has ? overallReading(signals) : null;
  const bearish = signals.filter((s) => s.direction === "bearish").length;
  const bullish = signals.length - bearish;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3">
      <div className="flex flex-col items-center">
        <Gauge reading={reading} />
        <div className="flex w-[180px] justify-between text-[11px] text-[var(--ink-faint)]">
          <span>Bearish</span>
          <span>Bullish</span>
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <p className="news-head text-[26px] leading-tight text-[var(--ink)]">
          {reading === null ? "No reading yet" : `${readingLabel(reading)}*`}
        </p>
        <p className="mt-1 text-[13px] text-[var(--ink-light)]">
          {has
            ? `${bearish} ${bearish === 1 ? "asset" : "assets"} bearish, ${bullish} bullish, across the news we score.`
            : "The meter moves once the news we crawl has been scored for buy and sell signals."}
        </p>
        {has && (
          <p className="mt-2 text-[11px] text-[var(--ink-faint)]">
            *A reading of news coverage, not financial advice.
          </p>
        )}
      </div>
    </div>
  );
}

function SignalRow({ s }: { s: AggregatedMarketSignal }) {
  const strength = Math.max(0.04, Math.min(1, Math.abs(s.score)));
  const bull = s.direction === "bullish";
  return (
    <Link
      href={`/signals#${encodeURIComponent(s.symbol)}`}
      className="group -mx-2 grid grid-cols-[64px_1fr_92px] items-center gap-3 rounded-lg px-2 py-0.5 text-[13px] text-[var(--ink)] transition-colors hover:bg-[var(--paper-tint)]"
    >
      <span className="truncate font-bold group-hover:underline group-hover:underline-offset-4">{s.symbol}</span>
      <span className="relative h-4 rounded-full bg-[var(--paper-dark)]" aria-hidden>
        <span className="absolute inset-y-0 left-1/2 w-px bg-[var(--rule)]" />
        <span
          className={`absolute inset-y-0.5 bg-[var(--ink)] ${bull ? "rounded-r-full" : "rounded-l-full"}`}
          style={bull ? { left: "50%", width: `${strength * 50}%` } : { right: "50%", width: `${strength * 50}%` }}
        />
      </span>
      <span className="text-right text-[var(--ink-light)]">
        {bull ? "Bullish" : "Bearish"} &middot; {s.observations}
      </span>
    </Link>
  );
}

export async function AsyncSignals() {
  const signals = await withTimeout(
    getAggregatedMarketSignals({ limit: 60, minAbsScore: 0.1 }).catch(() => [] as AggregatedMarketSignal[]),
    6000,
    [] as AggregatedMarketSignal[],
  );

  if (signals.length === 0) {
    return (
      <SignalsFrame meta="Long-run buy and sell signals, read from the news we crawl.">
        <Meter signals={[]} />
        <Link
          href="/signals"
          className="ctl inline-flex min-h-11 items-center px-4 text-[13px] font-semibold"
        >
          Open the Bearometer ›
        </Link>
      </SignalsFrame>
    );
  }

  const top = [...signals].sort((a, b) => Math.abs(b.score) - Math.abs(a.score)).slice(0, SHOWN);
  const reports = signals.reduce((sum, s) => sum + s.observations, 0);

  return (
    <SignalsFrame
      meta={`Strongest of ${signals.length} assets, from ${reports.toLocaleString("en-GB")} scored news reports, weighted by recency and agreement. Number = reports.`}
    >
      <Meter signals={signals} />
      <div className="grid gap-x-8 gap-y-2 @2xl:grid-cols-2">
        {top.map((s) => (
          <SignalRow key={s.symbol} s={s} />
        ))}
      </div>
      <div className="mt-3 flex justify-between text-[11px] text-[var(--ink-faint)] @2xl:hidden">
        <span>← bearish</span>
        <span>bullish →</span>
      </div>
      <Link
        href="/signals"
        className="ctl mt-4 inline-flex min-h-11 items-center px-4 text-[13px] font-semibold"
      >
        All signals and China supply-chain pressure ›
      </Link>
    </SignalsFrame>
  );
}
