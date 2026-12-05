"use client";

import { Fragment, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CoinRow, CoinsPayload } from "@/lib/coins";

type SortKey =
  | "rank"
  | "name"
  | "price"
  | "h1"
  | "h24"
  | "d7"
  | "volume"
  | "mcap";

const REFRESH_MS = 120_000;
const WATCH_KEY = "pooter:coin-watchlist";
const WATCH_EVENT = "pooter:coin-watchlist-change";

function subscribeWatch(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(WATCH_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(WATCH_EVENT, cb);
  };
}

function readWatch(): string {
  try {
    return localStorage.getItem(WATCH_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

/* ---------- formatting ---------- */

function usd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n >= 1) return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  if (n >= 0.01) return "$" + n.toFixed(4);
  return "$" + n.toPrecision(3);
}

function compact(n: number | null | undefined, prefix = "$"): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${prefix}${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${prefix}${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${prefix}${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${prefix}${(n / 1e3).toFixed(1)}K`;
  return `${prefix}${n.toFixed(0)}`;
}

/** Change shown with an arrow, one ink colour (brand: no red/green). */
function Pct({ v, faint }: { v: number | null | undefined; faint?: boolean }) {
  if (v == null || !Number.isFinite(v)) return <span className="text-[var(--ink-faint)]">—</span>;
  const up = v >= 0;
  return (
    <span className={faint ? "text-[var(--ink-light)]" : "text-[var(--ink)]"}>
      <span aria-hidden className="mr-0.5 text-[10px]">{up ? "▲" : "▼"}</span>
      <span className="sr-only">{up ? "up" : "down"} </span>
      {Math.abs(v).toFixed(2)}%
    </span>
  );
}

/* ---------- sparkline ---------- */

function Sparkline({
  data,
  width = 120,
  height = 36,
  stroke = "currentColor",
  fill = false,
  fluid = false,
}: {
  data: number[] | undefined;
  width?: number;
  height?: number;
  stroke?: string;
  fill?: boolean;
  fluid?: boolean;
}) {
  if (!data || data.length < 2) return <span className="text-[var(--ink-faint)]">—</span>;
  // Downsample to keep the DOM light (168 hourly points → ~56).
  const step = Math.max(1, Math.floor(data.length / 56));
  const pts = data.filter((_, i) => i % step === 0);
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const coords = pts.map((p, i) => {
    const x = (i / (pts.length - 1)) * width;
    const y = height - 2 - ((p - min) / span) * (height - 4);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M${coords.join(" L")}`;
  return (
    <svg width={fluid ? "100%" : width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio={fluid ? "none" : undefined} aria-hidden className="block">
      {fill && <path d={`${line} L${width},${height} L0,${height} Z`} fill={stroke} opacity={0.12} />}
      <path d={line} fill="none" stroke={stroke} strokeWidth={1.4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/* ---------- detail panel ---------- */

function CoinDetail({ c }: { c: CoinRow }) {
  const prices = c.sparkline_in_7d?.price;
  const lo7 = prices?.length ? Math.min(...prices) : null;
  const hi7 = prices?.length ? Math.max(...prices) : null;
  const stats: [string, string][] = [
    ["Market cap", compact(c.market_cap)],
    ["24h volume", compact(c.total_volume)],
    ["24h range", `${usd(c.low_24h)} – ${usd(c.high_24h)}`],
    ["7d range", `${usd(lo7)} – ${usd(hi7)}`],
    ["Circulating supply", compact(c.circulating_supply, "") + " " + c.symbol.toUpperCase()],
    ["Max supply", c.max_supply ? compact(c.max_supply, "") : "No cap"],
    ["All-time high", usd(c.ath)],
    [
      "From ATH",
      c.ath_change_percentage == null ? "—" : `${c.ath_change_percentage.toFixed(1)}%`,
    ],
  ];
  return (
    <div className="grid gap-4 py-4 @3xl:grid-cols-[1.4fr_1fr]">
      <div className="rounded-[var(--radius-card)] bg-[var(--surface)] p-4 text-[var(--ink)] shadow-[var(--shadow-1)]">
        <p className="news-label text-[17px] leading-snug">
          {c.name} {(c.price_change_percentage_7d_in_currency ?? 0) >= 0 ? "rose" : "fell"}{" "}
          {Math.abs(c.price_change_percentage_7d_in_currency ?? 0).toFixed(1)}% over seven days
        </p>
        <div className="mt-3 w-full overflow-hidden">
          <Sparkline data={prices} width={560} height={140} stroke="currentColor" fill fluid />
        </div>
        <p className="mt-2 text-[12px] text-[var(--ink-faint)]">
          Source: CoinGecko, hourly prices in USD · updates live
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
        {stats.map(([k, v]) => (
          <div key={k}>
            <dt className="text-[12px] text-[var(--ink-faint)]">{k}</dt>
            <dd className="font-mono text-[13px] text-[var(--ink)]">{v}</dd>
          </div>
        ))}
        <div className="col-span-2">
          <a
            href={`https://www.coingecko.com/en/coins/${c.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[13px] text-[var(--ink-light)] underline underline-offset-2 hover:text-[var(--ink)]"
          >
            Full history on CoinGecko ↗
          </a>
        </div>
      </dl>
    </div>
  );
}

function Th({
  k,
  sort,
  onSort,
  children,
  className = "",
}: {
  k: SortKey;
  sort: { key: SortKey; dir: 1 | -1 };
  onSort: (k: SortKey) => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <th
      scope="col"
      aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
      className={`px-2 py-2 font-medium ${className}`}
    >
      <button type="button" onClick={() => onSort(k)} className="whitespace-nowrap hover:text-[var(--ink)]">
        {children}
        {sort.key === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
}

/* ---------- main ---------- */

export function CoinTracker({ initial }: { initial: CoinsPayload }) {
  const [data, setData] = useState<CoinsPayload>(initial);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "rank", dir: 1 });
  const [open, setOpen] = useState<string | null>(null);
  const watchRaw = useSyncExternalStore(subscribeWatch, readWatch, () => "[]");
  const watch = useMemo<string[]>(() => {
    try {
      return JSON.parse(watchRaw);
    } catch {
      return [];
    }
  }, [watchRaw]);
  const [onlyWatch, setOnlyWatch] = useState(false);


  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch("/api/coins");
        if (!res.ok) return;
        const next = (await res.json()) as CoinsPayload;
        if (alive && next.coins.length) setData(next);
      } catch {
        /* keep last good data */
      }
    };
    if (!initial.coins.length) tick();
    const id = setInterval(tick, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [initial.coins.length]);

  const toggleWatch = (id: string) => {
    const next = watch.includes(id) ? watch.filter((x) => x !== id) : [...watch, id];
    try {
      localStorage.setItem(WATCH_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new Event(WATCH_EVENT));
  };

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = data.coins.filter(
      (c) => !q || c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q),
    );
    if (onlyWatch) list = list.filter((c) => watch.includes(c.id));
    const val = (c: CoinRow): number | string => {
      switch (sort.key) {
        case "rank": return c.market_cap_rank ?? 9999;
        case "name": return c.name.toLowerCase();
        case "price": return c.current_price ?? -Infinity;
        case "h1": return c.price_change_percentage_1h_in_currency ?? -Infinity;
        case "h24": return c.price_change_percentage_24h_in_currency ?? -Infinity;
        case "d7": return c.price_change_percentage_7d_in_currency ?? -Infinity;
        case "volume": return c.total_volume ?? -Infinity;
        case "mcap": return c.market_cap ?? -Infinity;
      }
    };
    return [...list].sort((a, b) => {
      const av = val(a);
      const bv = val(b);
      return (av < bv ? -1 : av > bv ? 1 : 0) * sort.dir;
    });
  }, [data.coins, query, sort, onlyWatch, watch]);

  const movers = useMemo(() => {
    const withChange = data.coins.filter((c) => c.price_change_percentage_24h_in_currency != null);
    const by = [...withChange].sort(
      (a, b) => b.price_change_percentage_24h_in_currency! - a.price_change_percentage_24h_in_currency!,
    );
    return { up: by.slice(0, 3), down: by.slice(-3).reverse() };
  }, [data.coins]);

  const clickSort = (key: SortKey) =>
    setSort((s) =>
      s.key === key
        ? { key, dir: (s.dir * -1) as 1 | -1 }
        : { key, dir: key === "rank" || key === "name" ? 1 : -1 },
    );


  const g = data.global;
  const updated = new Date(data.updatedAt);

  return (
    <div>
      {/* Global stats */}
      <section aria-label="Market overview" className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Total market cap", compact(g?.total_market_cap_usd), g?.market_cap_change_24h],
          ["24h volume", compact(g?.total_volume_usd), null],
          ["Bitcoin share", g?.btc_dominance != null ? `${g.btc_dominance.toFixed(1)}%` : "—", null],
          ["Ether share", g?.eth_dominance != null ? `${g.eth_dominance.toFixed(1)}%` : "—", null],
        ].map(([label, value, change]) => (
          <div key={label as string} className="card lift card-pad">
            <p className="text-[12px] text-[var(--ink-faint)]">{label as string}</p>
            <p className="mt-0.5 font-mono text-[18px] text-[var(--ink)] @[16rem]:text-[22px]">{value as string}</p>
            {change != null && (
              <p className="text-[12px]">
                <Pct v={change as number} faint /> <span className="text-[var(--ink-faint)]">24h</span>
              </p>
            )}
          </div>
        ))}
      </section>

      {/* Movers */}
      {data.coins.length > 0 && (
        <section aria-label="Biggest moves in 24 hours" className="mb-4 grid gap-3 sm:grid-cols-2">
          {([
            ["Biggest rises, 24h", movers.up],
            ["Biggest falls, 24h", movers.down],
          ] as const).map(([title, list]) => (
            <div key={title} className="card lift card-pad">
              <h2 className="news-label text-[17px] text-[var(--ink)]">{title}</h2>
              <ul className="mt-1">
                {list.map((c) => (
                  <li key={c.id} className="flex items-center justify-between py-1.5 text-sm">
                    <span className="flex items-center gap-2 text-[var(--ink)]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={c.image} alt="" width={18} height={18} className="rounded-full" loading="lazy" />
                      {c.name}
                      <span className="text-[12px] uppercase text-[var(--ink-faint)]">{c.symbol}</span>
                    </span>
                    <Pct v={c.price_change_percentage_24h_in_currency} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {/* Controls */}
      <div className="mb-3 flex items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search coins (e.g. bitcoin, SOL)"
          aria-label="Search coins"
          className="h-11 min-w-0 flex-1 rounded-full bg-[var(--surface)] px-4 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] transition-shadow placeholder:text-[var(--ink-faint)] focus:shadow-[var(--shadow-2)] focus:outline-none"
        />
        <button
          type="button"
          onClick={() => setOnlyWatch((v) => !v)}
          aria-pressed={onlyWatch}
          aria-label="Show watchlist only"
          className={`icon-reveal h-11 rounded-full px-4 text-sm transition-shadow ${
            onlyWatch
              ? "bg-[var(--ink)] text-[var(--paper)] shadow-[var(--shadow-2)]"
              : "bg-[var(--surface)] text-[var(--ink)] shadow-[var(--shadow-1)] hover:shadow-[var(--shadow-2)]"
          }`}
        >
          <span aria-hidden>{onlyWatch ? "★" : "☆"}</span>
          {watch.length > 0 && <span className="ml-1 font-mono text-[12px]">{watch.length}</span>}
          <span className="reveal">Watchlist</span>
        </button>
      </div>

      {/* Table */}
      {data.coins.length === 0 ? (
        <p className="py-10 text-center text-sm text-[var(--ink-light)]">
          CoinGecko is not responding right now. The page will retry every two minutes.
        </p>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-sm">
            <thead className="text-left text-[12px] text-[var(--ink-faint)]">
              <tr>
                <th scope="col" className="w-8 px-1 py-2"><span className="sr-only">Watch</span></th>
                <Th sort={sort} onSort={clickSort} k="rank" className="w-10">#</Th>
                <Th sort={sort} onSort={clickSort} k="name">Coin</Th>
                <Th sort={sort} onSort={clickSort} k="price" className="text-right">Price</Th>
                <Th sort={sort} onSort={clickSort} k="h1" className="hidden text-right @2xl:table-cell">1h</Th>
                <Th sort={sort} onSort={clickSort} k="h24" className="text-right">24h</Th>
                <Th sort={sort} onSort={clickSort} k="d7" className="text-right">7d</Th>
                <Th sort={sort} onSort={clickSort} k="volume" className="hidden text-right @4xl:table-cell">24h volume</Th>
                <Th sort={sort} onSort={clickSort} k="mcap" className="text-right">Market cap</Th>
                <th scope="col" className="hidden px-2 py-2 text-right font-medium @xl:table-cell">Last 7 days</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const isOpen = open === c.id;
                const watched = watch.includes(c.id);
                return (
                  <Fragment key={c.id}>
                    <tr
                      onClick={() => setOpen(isOpen ? null : c.id)}
                      className={`cursor-pointer transition-colors hover:bg-[var(--paper-tint)] ${isOpen ? "bg-[var(--paper-tint)]" : ""}`}
                    >
                      <td className="px-1 py-2.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleWatch(c.id);
                          }}
                          aria-label={watched ? `Remove ${c.name} from watchlist` : `Add ${c.name} to watchlist`}
                          aria-pressed={watched}
                          className={watched ? "text-[var(--ink)]" : "text-[var(--ink-faint)] hover:text-[var(--ink-light)]"}
                        >
                          {watched ? "★" : "☆"}
                        </button>
                      </td>
                      <td className="px-2 py-2.5 font-mono text-[12px] text-[var(--ink-faint)]">{c.market_cap_rank ?? "—"}</td>
                      <td className="px-2 py-2.5">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpen(isOpen ? null : c.id);
                          }}
                          className="flex items-center gap-2 text-left"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={c.image} alt="" width={22} height={22} className="rounded-full" loading="lazy" />
                          <span className="font-medium text-[var(--ink)]">{c.name}</span>
                          <span className="text-[12px] uppercase text-[var(--ink-faint)]">{c.symbol}</span>
                        </button>
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono text-[13px] text-[var(--ink)]">{usd(c.current_price)}</td>
                      <td className="hidden px-2 py-2.5 text-right font-mono text-[13px] @2xl:table-cell"><Pct v={c.price_change_percentage_1h_in_currency} faint /></td>
                      <td className="px-2 py-2.5 text-right font-mono text-[13px]"><Pct v={c.price_change_percentage_24h_in_currency} /></td>
                      <td className="px-2 py-2.5 text-right font-mono text-[13px]"><Pct v={c.price_change_percentage_7d_in_currency} faint /></td>
                      <td className="hidden px-2 py-2.5 text-right font-mono text-[13px] text-[var(--ink-light)] @4xl:table-cell">{compact(c.total_volume)}</td>
                      <td className="px-2 py-2.5 text-right font-mono text-[13px] text-[var(--ink-light)]">{compact(c.market_cap)}</td>
                      <td className="hidden px-2 py-2.5 text-[var(--ink-light)] @xl:table-cell">
                        <div className="flex justify-end"><Sparkline data={c.sparkline_in_7d?.price} /></div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-[var(--paper-tint)]">
                        <td colSpan={10} className="px-3">
                          <CoinDetail c={c} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-[var(--ink-light)]">
                    {onlyWatch ? "No coins on your watchlist yet. Tap ☆ to add one." : "No coins match that search."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-4 text-[12px] text-[var(--ink-faint)]">
        Source: CoinGecko · last updated{" "}
        {updated.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · refreshes every two minutes · not financial advice
      </p>
    </div>
  );
}
