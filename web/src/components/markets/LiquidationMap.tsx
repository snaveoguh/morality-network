"use client";

import { Fragment, useState } from "react";
import {
  formatPrice,
  formatUsdCompact,
  LEVERAGE_MIXES,
  VARIANT_LABEL,
  type ClusterSensitivity,
  type LeverageWeight,
  type VariantKey,
} from "@/lib/liquidation-map";
import type { LiquidationMapEntry, LiquidationMapSnapshot } from "@/lib/liquidation-map-data";
import { weightedMedian } from "@/lib/liq-position-sample";
import type { PriceLevel } from "@/lib/price-levels";

// One ink, theme-aware. Shorts are hatched, longs solid: no colour coding.
const INK = "var(--ink)";
const HATCH = `repeating-linear-gradient(135deg, ${INK} 0 2px, transparent 2px 5px)`;

const GROUPS = [
  { key: "crypto", label: "Crypto" },
  { key: "stocks", label: "Stocks & indices" },
] as const;

function formatFunding(hourly: number): string {
  const pct = hourly * 100;
  const sign = pct < 0 ? "−" : "";
  return `${sign}${Math.abs(pct).toFixed(4)}%`;
}

function formatUtc(ts: number): string {
  const d = new Date(ts);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

function mixText(mix: readonly LeverageWeight[]): string {
  return mix.map((m) => `${m.leverage}x ${Math.round(m.weight * 100)}%`).join(", ");
}

/** "$38–71m": a range in one unit, or "$54m" when both ends round the same. */
function usdRange([lo, hi]: [number, number]): string {
  const a = formatUsdCompact(lo);
  const b = formatUsdCompact(hi);
  if (a === b) return a;
  const unit = (x: string) => x.match(/[a-z]+$/)?.[0] ?? "";
  return unit(a) === unit(b) ? `${a.replace(/[a-z]+$/, "")}–${b.slice(1)}` : `${a}–${b}`;
}

/** Central estimate as the bar; the thin outline spans min–max across the four assumptions. */
function Bar({
  usd,
  max,
  hatched,
  range,
}: {
  usd: number;
  max: number;
  hatched: boolean;
  range: [number, number];
}) {
  const pct = (v: number) => (max > 0 ? (v / max) * 100 : 0);
  const [lo, hi] = range;
  return (
    <span className="relative h-full w-full">
      {hi > 0 && hi > lo && (
        <span
          aria-hidden
          className="absolute inset-y-[-2px] rounded-full border border-[var(--ink-faint)]"
          style={{ left: `${pct(lo)}%`, width: `max(${pct(hi) - pct(lo)}%, 4px)` }}
        />
      )}
      {usd > 0 && (
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{
            width: `${pct(usd)}%`,
            minWidth: 6,
            background: hatched ? HATCH : INK,
            boxShadow: hatched ? `inset 0 0 0 1.5px ${INK}` : undefined,
          }}
        />
      )}
    </span>
  );
}

function pct(x: number): string {
  return x > 0 && x < 0.01 ? "<1%" : `${Math.round(x * 100)}%`;
}

function lev(x: number | null): string {
  return x === null ? "—" : `${x < 10 ? x.toFixed(1).replace(/\.0$/, "") : Math.round(x)}×`;
}

/** Real positions from the account sample, beside the model's assumptions. */
function ObservedCard({
  entry,
  sample,
  fetchedAt,
}: {
  entry: LiquidationMapEntry;
  sample: NonNullable<LiquidationMapSnapshot["sample"]>;
  /** The map's own fetch time, so the age is measured without a clock in render. */
  fetchedAt: number;
}) {
  const o = entry.observed;
  const step = entry.map.bucketSize;
  const modelMedian = weightedMedian(entry.map.mix.map((m) => [m.leverage, m.weight]));
  const modelInRange =
    entry.map.oiUsd * 2 - entry.map.beyondRange.longUsd - entry.map.beyondRange.shortUsd;
  const hoursOld = Math.round((fetchedAt - sample.sampledAt) / 3_600_000);
  return (
    <div className="card card-pad">
      <h3 className="text-[13px] font-semibold text-[var(--ink)]">What real positions show</h3>
      {!o ? (
        <p className="mt-2 text-[12px] leading-snug text-[var(--ink-light)]">
          None of the {sample.accountsWithPositions} sampled accounts holds {entry.label}.
        </p>
      ) : (
        <div className="mt-2 flex flex-col gap-2 text-[12px] leading-snug text-[var(--ink-light)]">
          <p>
            <strong>Sample:</strong> {o.accounts} accounts holding about {pct(o.coverage)} of{" "}
            {entry.label} open interest.
          </p>
          <p>
            <strong>{pct(o.crossShare)} on cross margin.</strong> The map treats every position as
            isolated.
          </p>
          <p>
            <strong>Leverage:</strong> median setting {lev(o.medianSetting)}, median account leverage{" "}
            {lev(o.medianAccountLeverage)}. Account leverage (total positions ÷ account value) is what
            decides when a cross position liquidates. The map&rsquo;s central mix has a median of{" "}
            {lev(modelMedian)}.
          </p>
          <p>
            <strong>Liquidation prices within ±12%:</strong> {formatUsdCompact(o.inRange.longUsd)} of
            longs and {formatUsdCompact(o.inRange.shortUsd)} of shorts in the sample. If the rest of the
            book looked like the sample, that would be about{" "}
            {formatUsdCompact(o.inRangeScaled.longUsd + o.inRangeScaled.shortUsd)} in all, against{" "}
            {formatUsdCompact(modelInRange)} in the map.
            {o.topClusters.length > 0 &&
              ` Biggest sampled clusters: ${o.topClusters
                .map((c) => `${c.side === "short" ? "shorts" : "longs"} ${formatPrice(c.lo, step)}–${formatPrice(c.hi, step)}`)
                .join(", ")}.`}
          </p>
          <p>
            {pct(o.noLiqPriceShare)} of sampled notional has no liquidation price: no move in{" "}
            {entry.label} alone would liquidate those accounts.
          </p>
        </div>
      )}
      <p className="mt-2 text-[12px] leading-snug text-[var(--ink-faint)]">
        Hyperliquid&rsquo;s own figures for {sample.method.charAt(0).toLowerCase() + sample.method.slice(1)},
        sampled {hoursOld <= 0 ? "within the hour before" : `${hoursOld}h before`} the map. Biased toward large, active
        accounts. Cross liquidation prices assume the rest of each account stays put.
      </p>
    </div>
  );
}

function SensitivityNote({ s, step }: { s: ClusterSensitivity; step: number }) {
  const who = s.side === "long" ? "longs" : "shorts";
  const span = `${formatPrice(s.central.lo, step)}–${formatPrice(s.central.hi, step)}`;
  if (s.narrow) {
    return (
      <p>
        <strong>Narrow for {who}.</strong> All four assumptions put the biggest cluster at {span}, sized{" "}
        {usdRange(s.usdRange)}. A narrow range around guessed inputs is a finding in itself: the
        leverage and margin-tier guesses don&rsquo;t decide this cluster. The entry-price assumption
        does, and this check holds it fixed.
      </p>
    );
  }
  const moved = (Object.keys(s.topByVariant) as VariantKey[]).map((k) => {
    const t = s.topByVariant[k];
    const same = t && t.lo === s.central.lo && t.hi === s.central.hi;
    return `${VARIANT_LABEL[k]}: ${!t ? "none" : same ? "same place" : `${formatPrice(t.lo, step)}–${formatPrice(t.hi, step)}`}`;
  });
  return (
    <p>
      <strong>{s.sameLocation ? "Size depends on the guess" : "Location depends on the guess"} for {who}.</strong>{" "}
      The {span} window holds {usdRange(s.usdRange)} across the four assumptions.
      {!s.sameLocation && ` Biggest cluster instead with the ${moved.join("; ")}.`}
    </p>
  );
}

/** Small grey tile: label over a Swiss bold figure. */
function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl bg-[var(--paper-tint)] p-4">
      <p className="text-[12px] text-[var(--ink-faint)]">{label}</p>
      <p className="numeral mt-1 text-[24px] text-[var(--ink)] @xl:text-[28px]">{value}</p>
      {note && <p className="mt-1 text-[12px] text-[var(--ink-light)]">{note}</p>}
    </div>
  );
}

function LevelMarker({ level }: { level: PriceLevel }) {
  return (
    <div className="my-0.5 grid grid-cols-[72px_1fr] items-center gap-3 @xl:grid-cols-[88px_1fr]">
      <span className="numeral text-right text-[12px] text-[var(--ink)]">{formatPrice(level.price)}</span>
      <span className="rounded-full bg-[var(--paper-tint)] px-3 py-1 text-[11px] font-medium text-[var(--ink)]">
        {level.kind === "support" ? "Support" : "Resistance"} · turned {level.touches === 1 ? "once" : `${level.touches}×`} in 7 days
      </span>
    </div>
  );
}

function Chart({ entry }: { entry: LiquidationMapEntry }) {
  const { map } = entry;
  const step = map.bucketSize;
  const shorts = map.buckets.filter((b) => b.hi > map.price);
  const longs = map.buckets.filter((b) => b.lo <= map.price);
  const rangeAt = new Map(map.buckets.map((b, i) => [b.lo, entry.ranges[i]]));
  const max = Math.max(
    0,
    ...map.buckets.map((b) => Math.max(b.longUsd, b.shortUsd)),
    ...entry.ranges.map((r) => Math.max(r.longMax, r.shortMax)),
  );

  const levelsIn = (lo: number, hi: number, kind: PriceLevel["kind"]) =>
    entry.levels.filter((l) => l.kind === kind && l.price >= lo && l.price < hi);

  const row = (lo: number, usd: number, hatched: boolean, key: string) => {
    const r = rangeAt.get(lo);
    const range: [number, number] = !r ? [usd, usd] : hatched ? [r.shortMin, r.shortMax] : [r.longMin, r.longMax];
    return (
    <div key={key} className="grid h-4 grid-cols-[72px_1fr_44px] items-center gap-3 @xl:grid-cols-[88px_1fr_52px]">
      <span className="numeral text-right text-[11px] font-semibold text-[var(--ink-light)] @xl:text-[12px]">
        {formatPrice(lo, step)}
      </span>
      <span className="flex h-2.5 items-stretch">
        <Bar usd={usd} max={max} hatched={hatched} range={range} />
      </span>
      <span className="numeral text-[11px] text-[var(--ink)] @xl:text-[12px]">
        {usd >= max * 0.02 && usd > 0 ? formatUsdCompact(usd) : ""}
      </span>
    </div>
    );
  };

  return (
    <figure aria-label={`Estimated ${entry.label} liquidations by price level`} className="flex flex-col gap-[3px]">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--ink-light)]">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-5 rounded-full" style={{ background: HATCH, boxShadow: `inset 0 0 0 1.5px ${INK}` }} />
          Shorts: liquidated if price rises
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-5 rounded-full" style={{ background: INK }} />
          Longs: liquidated if price falls
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-5 rounded-full border border-[var(--ink-faint)]" />
          Range across four assumptions
        </span>
        <span className="text-[var(--ink-faint)]">{formatPrice(step, step)} bands</span>
      </figcaption>
      {shorts.map((b) => (
        <Fragment key={`s${b.lo}`}>
          {levelsIn(b.lo, b.hi, "resistance").map((l) => (
            <LevelMarker key={`r${l.price}`} level={l} />
          ))}
          {row(b.lo, b.shortUsd, true, `s${b.lo}`)}
        </Fragment>
      ))}
      <div className="my-2 grid grid-cols-[72px_1fr] items-center gap-3 @xl:grid-cols-[88px_1fr]">
        <span />
        <span className="inline-flex w-fit items-baseline gap-2 rounded-full bg-[var(--ink)] px-3.5 py-1.5 text-[var(--paper)]">
          <span className="text-[11px] font-medium opacity-80">Price now</span>
          <span className="numeral text-[15px]">{formatPrice(map.price)}</span>
        </span>
      </div>
      {longs.map((b) => (
        <Fragment key={`l${b.lo}`}>
          {levelsIn(b.lo, b.hi, "support").map((l) => (
            <LevelMarker key={`p${l.price}`} level={l} />
          ))}
          {row(b.lo, b.longUsd, false, `l${b.lo}`)}
        </Fragment>
      ))}
    </figure>
  );
}

export function LiquidationMap({ snapshot }: { snapshot: LiquidationMapSnapshot | null }) {
  const entries = snapshot?.entries ?? [];
  const [coin, setCoin] = useState(entries[0]?.map.coin ?? "");
  const entry = entries.find((e) => e.map.coin === coin) ?? entries[0];

  // Off or erroring: hide the panel (pooter-brand, "Hide what is off").
  if (!entry || !snapshot) return null;

  const above = entry.clusters.filter((c) => c.side === "short");
  const below = entry.clusters.filter((c) => c.side === "long");
  const step = entry.map.bucketSize;

  return (
    <section aria-labelledby="liq-map-title" className="space-y-4">
      {/* Head card: pick a market, then the figures that matter */}
      <div className="card card-pad">
        <h2 id="liq-map-title" className="news-label text-[24px] leading-tight text-[var(--ink)]">
          Liquidation map
        </h2>
        <p className="mt-1 text-sm text-[var(--ink-light)]">
          Where leveraged positions on Hyperliquid would be forced to close, by price level. Estimated, not
          a record of real positions.
        </p>

        <div className="mt-4 flex flex-col gap-3">
          {GROUPS.map((g) => {
            const items = entries.filter((e) => e.group === g.key);
            if (!items.length) return null;
            return (
              <div key={g.key} className="min-w-0">
                <p className="mb-1.5 text-[12px] text-[var(--ink-faint)]">{g.label}</p>
                <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 @2xl:flex-wrap @2xl:overflow-visible">
                  {items.map((e) => {
                    const active = e.map.coin === entry.map.coin;
                    return (
                      <button
                        key={e.map.coin}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCoin(e.map.coin)}
                        className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
                          active ? "bg-[var(--ink)] text-[var(--paper)]" : "ctl text-[var(--ink)]"
                        }`}
                      >
                        {e.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-5">
          <p className="text-[12px] text-[var(--ink-faint)]">{entry.label} price</p>
          <p className="numeral mt-1 text-[48px] tracking-[-0.05em] text-[var(--ink)] @xl:text-[72px]">
            {formatPrice(entry.map.price)}
          </p>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 @3xl:grid-cols-4">
          <Figure label="Open interest" value={formatUsdCompact(entry.map.oiUsd)} note="each side" />
          <Figure label="Funding" value={formatFunding(entry.funding)} note="per hour" />
          <Figure label="Max leverage" value={`${entry.maxLeverage}×`} />
          <Figure
            label="Outside ±12%"
            value={formatUsdCompact(entry.map.beyondRange.shortUsd + entry.map.beyondRange.longUsd)}
            note={`${formatUsdCompact(entry.map.beyondRange.shortUsd)} shorts above · ${formatUsdCompact(entry.map.beyondRange.longUsd)} longs below`}
          />
        </div>
      </div>

      {/* Chart + what it says, side by side when there is room */}
      <div className="@container grid gap-4 @4xl:grid-cols-12">
        <div className="card card-pad min-w-0 @4xl:col-span-8">
          <Chart entry={entry} />
        </div>

        <div className="flex min-w-0 flex-col gap-4 @4xl:col-span-4">
          {entry.clusters.length > 0 && (
            <div className="card card-pad">
              <h3 className="text-[13px] font-semibold text-[var(--ink)]">Biggest clusters</h3>
              <div className="mt-3 flex flex-col gap-2.5">
                {[...above, ...below].map((c) => {
                  const sens = entry.sensitivity.find(
                    (x) => x.side === c.side && x.central.lo === c.lo && x.central.hi === c.hi,
                  );
                  return (
                  <div key={`${c.side}${c.lo}`} className="rounded-2xl bg-[var(--paper-tint)] p-4">
                    <p className="numeral text-[26px] text-[var(--ink)]">
                      {sens ? usdRange(sens.usdRange) : `≈${formatUsdCompact(c.usd)}`}
                    </p>
                    <p className="mt-1 text-[12px] leading-snug text-[var(--ink-light)]">
                      {c.side === "short" ? "▲ Shorts" : "▼ Longs"} between{" "}
                      <span className="numeral text-[13px] text-[var(--ink)]">{formatPrice(c.lo, step)}</span> and{" "}
                      <span className="numeral text-[13px] text-[var(--ink)]">{formatPrice(c.hi, step)}</span>
                      {sens ? ` · central ≈${formatUsdCompact(c.usd)}` : ""}
                    </p>
                  </div>
                  );
                })}
              </div>
              <p className="mt-3 text-[12px] leading-snug text-[var(--ink-faint)]">
                Read these as ordinal (more here than there), not as dollar amounts.
              </p>
            </div>
          )}

          {entry.sensitivity.length > 0 && (
            <div className="card card-pad">
              <h3 className="text-[13px] font-semibold text-[var(--ink)]">Mix sensitivity</h3>
              <div className="mt-2 flex flex-col gap-2 text-[12px] leading-snug text-[var(--ink-light)]">
                {entry.sensitivity.map((s) => (
                  <SensitivityNote key={s.side} s={s} step={step} />
                ))}
                <p className="text-[var(--ink-faint)]">
                  How much the map depends on the leverage and margin-tier guesses. Not a confidence
                  interval: it says nothing about whether any of the guesses is right.
                </p>
              </div>
            </div>
          )}

          {snapshot.sample && <ObservedCard entry={entry} sample={snapshot.sample} fetchedAt={snapshot.fetchedAt} />}

          {entry.levels.length > 0 && (
            <div className="card card-pad">
              <h3 className="text-[13px] font-semibold text-[var(--ink)]">Support and resistance</h3>
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                {entry.levels.map((l) => (
                  <div key={`${l.kind}${l.price}`} className="rounded-2xl bg-[var(--paper-tint)] p-4">
                    <p className="text-[12px] text-[var(--ink-faint)]">{l.kind === "support" ? "Support" : "Resistance"}</p>
                    <p className="numeral mt-1 text-[22px] text-[var(--ink)]">{formatPrice(l.price)}</p>
                    <p className="mt-1 text-[12px] text-[var(--ink-light)]">
                      turned {l.touches === 1 ? "once" : `${l.touches} times`} in 7 days
                    </p>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[12px] leading-snug text-[var(--ink-faint)]">
                {(["support", "resistance"] as const)
                  .filter((k) => !entry.levels.some((l) => l.kind === k))
                  .map((k) =>
                    k === "support"
                      ? "No turn below the price in the last 7 days. "
                      : "No turn above the price in the last 7 days. ",
                  )}
                Where the price turned before, not a forecast.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Method and source, folded away */}
      <div className="card card-pad">
        <details className="text-[13px] leading-snug">
          <summary className="cursor-pointer font-semibold text-[var(--ink)]">How this is estimated</summary>
          <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-[var(--ink-light)]">
            <li>
              Exchanges do not publish positions or liquidation prices. Every figure here is a model,
              not a record of real positions.
            </li>
            <li>
              Size: Hyperliquid open interest times mark price. Every perp contract has one long and
              one short, so both sides are the same size.
            </li>
            <li>
              Entry prices: open positions are assumed to have been opened over the last 7 days, in
              proportion to each hour&rsquo;s dollar volume, at that hour&rsquo;s average of high, low
              and close.
            </li>
            <li>
              Leverage mix (assumed, the same for every asset): {mixText(LEVERAGE_MIXES.central)}.
              Leverage above the asset&rsquo;s maximum on Hyperliquid counts at the maximum (
              {mixText(entry.map.mix)} for {entry.label}). The outlines and the &ldquo;Mix
              sensitivity&rdquo; card rerun the map with a lower mix ({mixText(entry.variantMixes.mixLow)}), a
              higher mix ({mixText(entry.variantMixes.mixHigh)}), and the central mix at the
              largest-position margin tiers. All are capped at {entry.label}&rsquo;s maximum.
            </li>
            <li>
              Liquidation price uses isolated margin. Maintenance margin is half the initial margin of
              the position&rsquo;s margin tier: {(entry.map.maintenanceMarginRate * 100).toFixed(2)}% in{" "}
              {entry.label}&rsquo;s first tier
              {entry.marginTiers.length > 1
                ? `, ${entry.marginTiers
                    .slice(1)
                    .map((t) => `${(100 / (2 * t.maxLeverage)).toFixed(2)}% above ${formatUsdCompact(t.lowerBound)}`)
                    .join(", ")}`
                : ""}
              . We can&rsquo;t see position sizes, so the central map uses the first tier and the tier
              scenario uses the highest tier each leverage allows. Funding paid since each entry hour
              is included, from Hyperliquid&rsquo;s hourly history (
              {(entry.map.fundingOverLookback * 100).toFixed(3)}% over 7 days for {entry.label}). Fees,
              cross margin, partial liquidation, auto-deleveraging and the HLP backstop are ignored.
            </li>
            <li>
              Positions whose liquidation price has already been reached since entry are treated as
              closed, and the rest are scaled up to today&rsquo;s open interest. High-leverage
              positions get removed first, so the surviving book is less levered than the assumed
              mix (longs now: {mixText(entry.map.effectiveMix.long)}). Those removed positions are the
              ones that would feed the next cascade, so this step makes the map look safer than the
              real book. Because of the rescale, the total always equals open interest. The total
              can&rsquo;t be wrong; only where it sits can.
            </li>
            <li>
              Both sides use the same entry prices and leverage. So the difference between longs and
              shorts comes from the price path (which positions it already liquidated) and from
              funding. It is not a measure of how traders are actually positioned. After a fall, the
              map will tend to show shorts above and longs below whatever traders actually hold.
            </li>
            <li>
              Margin tiers and funding mostly pull liquidations closer; removing liquidated positions
              pushes them further away. Which way the map is wrong overall is unknown, which is why
              it shows a range.
            </li>
            <li>
              Support and resistance: an hour whose high (or low) is the highest (or lowest) of the
              6 hours either side counts as a turn. Turns within 0.6% of price of each other are
              merged into one level. Levels below the price are support, above are resistance. The
              two with the most turns on each side are shown.
            </li>
            <li>
              Stocks and indices are HIP-3 perps on the trade.xyz market on Hyperliquid. They show
              positions on Hyperliquid only, not in the underlying stock market.
            </li>
          </ul>
        </details>
        <p className="mt-3 text-[11px] text-[var(--ink-faint)]">
          Source: Hyperliquid public API (open interest, mark price, margin tables, hourly funding, 1h
          candles), fetched{" "}
          {formatUtc(snapshot.fetchedAt)} · updates every 5 minutes. Signals and data, not financial advice.
        </p>
      </div>
    </section>
  );
}
