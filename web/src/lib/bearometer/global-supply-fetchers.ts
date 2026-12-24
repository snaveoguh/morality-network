import "server-only";

import type { DataIndicatorDef } from "./global-supply-taxonomy";
import type { SeriesPoint } from "./global-supply-score";

// ============================================================================
// BEAROMETER — GLOBAL SUPPLY-CHAIN DATA FETCHERS
// Free, keyless public sources only, each checked live on 2026-10-29:
//   Yahoo Finance chart API   daily closes (freight ETFs, futures)
//   IMF PortWatch (ArcGIS)    daily chokepoint transits — statistics queries
//                             only; plain row queries return "Invalid URL",
//                             and about half its server instances refuse
//                             any query, so every call retries.
//   OECD SDMX                 monthly business confidence (PMI stand-in)
//   UN FAO                    monthly Food Price Index CSV
//   US EIA                    weekly SPR stocks (HTML history table)
// Checked and left out: FRED (404 / timeouts from our hosts), GIE AGSI EU gas
// storage (API key required), Drewry WCI (429), DBnomics IMF commodity prices
// (last value June 2025), NY Fed GSCPI (legacy .xls only).
// Every fetcher fails soft to null; one dead source never blanks the panel.
// Results are cached in-process: most series update daily or monthly.
// ============================================================================

const TIMEOUT_MS = 12_000;
const USER_AGENT = "Mozilla/5.0 (compatible; PooterWorld/1.0; +https://pooter.world)";

/** A good value is kept for 30 minutes. */
export const SERIES_TTL_OK_MS = 30 * 60 * 1000;
/** A failed fetch is retried after 90 seconds, so one bad minute is not shown for long. */
export const SERIES_TTL_FAILED_MS = 90 * 1000;

export class FetchError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** From a Retry-After header or an ArcGIS "Retry after N sec" message. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

/** "…quota exceeded… Retry after 60 sec." → 60000. */
export function parseRetryAfterMs(text: string): number | null {
  const match = text.match(/retry after (\d+)\s*s(?:ec|econds?)?/i);
  return match ? Number(match[1]) * 1000 : null;
}

/** Exponential backoff with full jitter: a random wait in [0, min(cap, base × 2^attempt)). */
export function backoffDelayMs(attempt: number, baseMs = 500, capMs = 8000, random: () => number = Math.random): number {
  return Math.floor(random() * Math.min(capMs, baseMs * 2 ** attempt));
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** After an HTTP 429 from a host, no request goes to it until this time. */
const hostCooldownUntil = new Map<string, number>();
const DEFAULT_COOLDOWN_MS = 60_000;

async function fetchText(url: string, attempts = 1): Promise<string> {
  const host = new URL(url).host;
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    const until = hostCooldownUntil.get(host) ?? 0;
    if (Date.now() < until) {
      throw new FetchError(`${host}: rate-limited until ${new Date(until).toISOString()}`, 429);
    }
    if (i > 0) await sleep(backoffDelayMs(i - 1));
    try {
      const res = await fetch(url, {
        // Node's fetch sends "Accept-Language: *", which OECD's SDMX API answers
        // with HTTP 500 every time (checked 2026-12-14); a plain language works.
        headers: { "User-Agent": USER_AGENT, "Accept-Language": "en" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (!res.ok) {
        const header = res.headers.get("retry-after");
        const retryAfter = header && /^\d+$/.test(header) ? Number(header) * 1000 : undefined;
        throw new FetchError(`HTTP ${res.status}`, res.status, retryAfter);
      }
      return await res.text();
    } catch (error) {
      lastError = error;
      // Rate-limited: stop, and leave the host alone for the time it asked.
      if (error instanceof FetchError && error.status === 429) {
        hostCooldownUntil.set(host, Date.now() + (error.retryAfterMs ?? DEFAULT_COOLDOWN_MS));
        break;
      }
    }
  }
  throw lastError;
}

// ── Yahoo Finance ─────────────────────────────────────────────────────────

interface YahooChart {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
  };
}

export async function fetchYahooDaily(symbol: string): Promise<SeriesPoint[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=6mo&interval=1d`;
  const json = JSON.parse(await fetchText(url, 2)) as YahooChart;
  const result = json.chart?.result?.[0];
  const stamps = result?.timestamp ?? [];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  const points: SeriesPoint[] = [];
  stamps.forEach((ts, i) => {
    const close = closes[i];
    if (typeof close === "number" && Number.isFinite(close)) {
      points.push({ date: new Date(ts * 1000).toISOString().slice(0, 10), value: close });
    }
  });
  return points;
}

// ── IMF PortWatch ─────────────────────────────────────────────────────────
// The ArcGIS service shares a per-minute request-unit quota with every other
// PortWatch user and answers 429 "Retry after 60 sec" when it is spent. So:
// back off with jitter between attempts, and after a 429 make no request at
// all until the stated time has passed.

const PORTWATCH_QUERY =
  "https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Chokepoints_Data/FeatureServer/0/query";
export const PORTWATCH_WINDOW_DAYS = 14;
const PORTWATCH_ATTEMPTS = 4;
const PORTWATCH_DEFAULT_COOLDOWN_MS = DEFAULT_COOLDOWN_MS;

interface ArcgisStats {
  error?: { code?: number; message?: string; details?: string[] } | unknown;
  features?: Array<{ attributes: Record<string, string | number | null> }>;
}

export interface PortwatchIo {
  fetchText: (url: string) => Promise<string>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  random: () => number;
}

const defaultPortwatchIo: PortwatchIo = {
  fetchText: (url) => fetchText(url),
  sleep,
  now: () => Date.now(),
  random: Math.random,
};

let portwatchCooldownUntil = 0;

/** Test hook: forget any 429 cool-down. */
export function resetPortwatchCooldown(): void {
  portwatchCooldownUntil = 0;
}

function rateLimitWait(error: unknown): number | null {
  if (error instanceof FetchError && error.status === 429) {
    return error.retryAfterMs ?? PORTWATCH_DEFAULT_COOLDOWN_MS;
  }
  const text = typeof error === "string" ? error : JSON.stringify(error ?? "");
  if (/"code":\s*429|too many requests|quota exceeded/i.test(text)) {
    return parseRetryAfterMs(text) ?? PORTWATCH_DEFAULT_COOLDOWN_MS;
  }
  return null;
}

export async function portwatchStats(
  params: Record<string, string>,
  io: PortwatchIo = defaultPortwatchIo,
): Promise<ArcgisStats> {
  const url = `${PORTWATCH_QUERY}?${new URLSearchParams({ ...params, f: "json" })}`;
  let lastError: unknown = "no features";
  for (let attempt = 0; attempt < PORTWATCH_ATTEMPTS; attempt += 1) {
    if (io.now() < portwatchCooldownUntil) {
      throw new Error(`portwatch: rate-limited until ${new Date(portwatchCooldownUntil).toISOString()}`);
    }
    if (attempt > 0) await io.sleep(backoffDelayMs(attempt - 1, 500, 8000, io.random));
    try {
      // ArcGIS answers errors with HTTP 200 and an { error } body, so check that too.
      const json = JSON.parse(await io.fetchText(url)) as ArcgisStats;
      if (!json.error && json.features) return json;
      lastError = json.error ?? "no features";
    } catch (error) {
      lastError = error;
    }
    const wait = rateLimitWait(lastError);
    if (wait !== null) {
      portwatchCooldownUntil = io.now() + wait;
      throw new Error(`portwatch: rate-limited, retry after ${Math.round(wait / 1000)}s`);
    }
  }
  const message = lastError instanceof Error ? lastError.message : JSON.stringify(lastError);
  throw new Error(`portwatch query failed: ${message}`);
}

function isoDay(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function yearEarlier(ts: number): number {
  const d = new Date(ts);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.getTime();
}

export interface PortwatchWindowStats {
  /** Days in the window with a row for this port. */
  days: number;
  /** Mean of n_total over the days that have a row. */
  avg: number;
}

/** One port, one window: how many days were reported, and their mean. */
export async function portwatchWindow(
  portid: string,
  from: string,
  to: string,
  io: PortwatchIo = defaultPortwatchIo,
): Promise<PortwatchWindowStats | null> {
  if (!/^chokepoint\d+$/.test(portid)) throw new Error(`portwatch: bad portid ${portid}`);
  const json = await portwatchStats(
    {
      where: `portid = '${portid}' AND date >= DATE '${from}' AND date <= DATE '${to}' AND n_total IS NOT NULL`,
      outStatistics: JSON.stringify([
        { statisticType: "count", onStatisticField: "n_total", outStatisticFieldName: "days" },
        { statisticType: "avg", onStatisticField: "n_total", outStatisticFieldName: "avg_total" },
      ]),
    },
    io,
  );
  const attrs = json.features?.[0]?.attributes;
  const days = Number(attrs?.days);
  const avg = Number(attrs?.avg_total);
  if (!Number.isFinite(days) || days === 0 || !Number.isFinite(avg)) return null;
  return { days, avg };
}

/** Latest day in the whole PortWatch table; every port's window ends here. */
export async function fetchPortwatchLatestDate(io: PortwatchIo = defaultPortwatchIo): Promise<number> {
  const latest = await portwatchStats(
    {
      where: "1=1",
      outStatistics: JSON.stringify([
        { statisticType: "max", onStatisticField: "date", outStatisticFieldName: "latest" },
      ]),
    },
    io,
  );
  const end = Date.parse(String(latest.features?.[0]?.attributes.latest ?? ""));
  if (!Number.isFinite(end)) throw new Error("portwatch: no latest date");
  return end;
}

/**
 * One chokepoint: two points — the same 14 days a year earlier, then the
 * latest 14 days — dated by each window's last day. Each point carries its
 * fill (days reported / 14) so the scorer can refuse to compare a full window
 * with a part-empty one.
 */
export async function fetchPortwatchTransit(
  portid: string,
  end: number,
  io: PortwatchIo = defaultPortwatchIo,
): Promise<SeriesPoint[]> {
  const start = end - (PORTWATCH_WINDOW_DAYS - 1) * 86_400_000;
  // Sequential, not parallel: halves the burst against the shared quota.
  const prior = await portwatchWindow(portid, isoDay(yearEarlier(start)), isoDay(yearEarlier(end)), io);
  const recent = await portwatchWindow(portid, isoDay(start), isoDay(end), io);
  if (!prior || !recent) return [];
  return [
    { date: isoDay(yearEarlier(end)), value: prior.avg, fill: prior.days / PORTWATCH_WINDOW_DAYS },
    { date: isoDay(end), value: recent.avg, fill: recent.days / PORTWATCH_WINDOW_DAYS },
  ];
}

// ── OECD business confidence ──────────────────────────────────────────────

/**
 * One area per request: a batched request for all eight areas meant one
 * failure blanked all eight. OECD returns the odd HTTP 500 under load; a
 * retry with backoff usually clears it.
 */
export async function fetchOecdBusinessConfidence(area: string): Promise<SeriesPoint[]> {
  if (!/^[A-Z0-9]{2,5}$/.test(area)) throw new Error(`oecd: bad area ${area}`);
  const start = new Date();
  start.setUTCMonth(start.getUTCMonth() - 18);
  const url =
    `https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_CLI,/${area}.M.BCICP......` +
    `?startPeriod=${start.toISOString().slice(0, 7)}&dimensionAtObservation=AllDimensions&format=csvfile`;
  // Two attempts, not three: eight areas × three tries trips OECD's rate limit.
  return parseOecdCsv(await fetchText(url, 2)).get(area) ?? [];
}

export function parseOecdCsv(csv: string): Map<string, SeriesPoint[]> {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  const cols = header.split(",");
  const area = cols.indexOf("REF_AREA");
  const period = cols.indexOf("TIME_PERIOD");
  const value = cols.indexOf("OBS_VALUE");
  const out = new Map<string, SeriesPoint[]>();
  if (area < 0 || period < 0 || value < 0) return out;
  for (const row of rows) {
    const cells = row.split(",");
    const v = Number(cells[value]);
    if (!Number.isFinite(v)) continue;
    const list = out.get(cells[area]) ?? [];
    list.push({ date: cells[period], value: v });
    out.set(cells[area], list);
  }
  for (const list of out.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

// ── FAO Food Price Index ──────────────────────────────────────────────────

const FAO_CSV =
  "https://www.fao.org/media/docs/worldfoodsituationlibraries/wfs-library/food_price_indices_data.csv?download=true";

export function parseFaoCsv(csv: string): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  for (const line of csv.split(/\r?\n/)) {
    const [date, index] = line.split(",");
    if (!/^\d{4}-\d{2}$/.test(date ?? "")) continue;
    const value = Number(index);
    if (Number.isFinite(value) && index !== "") points.push({ date, value });
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchFaoFoodPriceIndex(): Promise<SeriesPoint[]> {
  return parseFaoCsv(await fetchText(FAO_CSV, 2));
}

// ── EIA Strategic Petroleum Reserve ───────────────────────────────────────

const EIA_SPR =
  "https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=WCSSTUS1&f=W";

/**
 * The EIA history page is a table: one row per month ("2026-Oct"), five
 * week-ending cells ("10/23", class B5) and five value cells (class B3, in
 * thousand barrels). Converted to million barrels.
 */
export function parseEiaSprHtml(html: string): SeriesPoint[] {
  const points: SeriesPoint[] = [];
  const rowPattern = /<td class='B6'>&nbsp;&nbsp;(\d{4})-\w{3}([\s\S]*?)<\/tr>/g;
  for (const [, year, rest] of html.matchAll(rowPattern)) {
    const dates = [...rest.matchAll(/<td class='B5'>([^<]*)<\/td>/g)].map((m) => m[1].replace(/&nbsp;/g, "").trim());
    const values = [...rest.matchAll(/<td class='B3'>([^<]*)<\/td>/g)].map((m) =>
      Number(m[1].replace(/&nbsp;|,/g, "").trim()),
    );
    dates.forEach((md, i) => {
      const value = values[i];
      if (!/^\d{2}\/\d{2}$/.test(md) || !Number.isFinite(value) || value === 0) return;
      points.push({ date: `${year}-${md.slice(0, 2)}-${md.slice(3, 5)}`, value: value / 1000 });
    });
  }
  return points.sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchEiaSpr(): Promise<SeriesPoint[]> {
  return parseEiaSprHtml(await fetchText(EIA_SPR, 2));
}

// ── All series ────────────────────────────────────────────────────────────
// Each series is fetched and cached on its own. A failure never blanks a
// series that has worked before: the last good points are kept, with the time
// they were fetched, and the panel says how old they are.

export interface SeriesStatus {
  /** Fetched fine this cycle (or still inside its success TTL). */
  ok: boolean;
  /** When the points shown were fetched (ISO); null if never fetched. */
  fetchedAt: string | null;
  /** Why the latest attempt failed, if it did. */
  error: string | null;
}

export interface AllSeriesResult {
  series: Record<string, SeriesPoint[] | null>;
  status: Record<string, SeriesStatus>;
  /** Series ids whose latest fetch failed. */
  failed: string[];
}

interface SeriesCacheEntry {
  points: SeriesPoint[] | null;
  fetchedAt: number | null;
  expires: number;
  error: string | null;
}

const seriesCache = new Map<string, SeriesCacheEntry>();

/** Test hook. */
export function resetSeriesCache(): void {
  seriesCache.clear();
}

/** How to fetch one series; swapped out in tests. */
export type SeriesFetcher = (def: DataIndicatorDef, ctx: { portwatchEnd: () => Promise<number> }) => Promise<SeriesPoint[]>;

export const fetchSeries: SeriesFetcher = async (def, ctx) => {
  const src = def.source;
  switch (src.kind) {
    case "yahoo":
      return fetchYahooDaily(src.symbol);
    case "portwatch":
      return fetchPortwatchTransit(src.portid, await ctx.portwatchEnd());
    case "oecd-bci":
      return fetchOecdBusinessConfidence(src.area);
    case "fao-ffpi":
      return fetchFaoFoodPriceIndex();
    case "eia-spr":
      return fetchEiaSpr();
  }
};

/** Runs tasks with at most `limit` in flight. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export async function fetchAllSeries(
  defs: DataIndicatorDef[],
  opts: { now?: () => number; fetcher?: SeriesFetcher } = {},
): Promise<AllSeriesResult> {
  const now = opts.now ?? (() => Date.now());
  const fetcher = opts.fetcher ?? fetchSeries;

  // One latest-date lookup shared by every PortWatch series this cycle.
  let endPromise: Promise<number> | null = null;
  const ctx = { portwatchEnd: () => (endPromise ??= fetchPortwatchLatestDate()) };

  const due = defs.filter((def) => {
    const entry = seriesCache.get(def.id);
    return !entry || now() >= entry.expires;
  });

  // PortWatch and OECD go one at a time (shared quota, rate limits); the
  // rest run a few at a time.
  const gentle = (def: DataIndicatorDef) => def.source.kind === "portwatch" || def.source.kind === "oecd-bci";
  const refresh = async (def: DataIndicatorDef) => {
    const previous = seriesCache.get(def.id);
    try {
      const points = await fetcher(def, ctx);
      if (points.length === 0) throw new Error("no data returned");
      seriesCache.set(def.id, { points, fetchedAt: now(), expires: now() + SERIES_TTL_OK_MS, error: null });
    } catch (error) {
      console.warn(`[bearometer] ${def.id} fetch failed: ${errorText(error)}`);
      seriesCache.set(def.id, {
        points: previous?.points ?? null,
        fetchedAt: previous?.fetchedAt ?? null,
        expires: now() + SERIES_TTL_FAILED_MS,
        error: errorText(error),
      });
    }
  };
  await Promise.all([
    mapLimit(due.filter(gentle), 1, refresh),
    mapLimit(
      due.filter((d) => !gentle(d)),
      4,
      refresh,
    ),
  ]);

  const series: Record<string, SeriesPoint[] | null> = {};
  const status: Record<string, SeriesStatus> = {};
  const failed: string[] = [];
  for (const def of defs) {
    const entry = seriesCache.get(def.id);
    series[def.id] = entry?.points ?? null;
    status[def.id] = {
      ok: !entry?.error,
      fetchedAt: entry?.fetchedAt != null ? new Date(entry.fetchedAt).toISOString() : null,
      error: entry?.error ?? null,
    };
    if (entry?.error) failed.push(def.id);
  }
  return { series, status, failed };
}
