"use client";

import { useState, useEffect, useCallback } from "react";
import type { PepeFeedItem } from "@/lib/pepe";
import { PepeCard } from "./PepeCard";

const SORT_OPTIONS = [
  { value: "price-asc", label: "Price ↑" },
  { value: "price-desc", label: "Price ↓" },
  { value: "rarest", label: "Rarest" },
  { value: "series", label: "Series" },
];

const STATUS_OPTIONS = [
  { value: "all", label: "All" },
  { value: "listed", label: "Listed" },
  { value: "unlisted", label: "Unlisted" },
];

export function PepeMarketplace() {
  const [listings, setListings] = useState<PepeFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [series, setSeries] = useState("all");
  const [sort, setSort] = useState("price-asc");
  const [status, setStatus] = useState("all");

  const fetchListings = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        limit: "60",
        sort,
        status,
        ...(series !== "all" ? { series } : {}),
      });
      const res = await fetch(`/api/pepe/listings?${params}`);
      const data = await res.json();
      setListings(data.listings || []);
    } catch {
      setListings([]);
    } finally {
      setLoading(false);
    }
  }, [series, sort, status]);

  useEffect(() => {
    fetchListings();
  }, [fetchListings]);

  return (
    <div>
      {/* ── Masthead ── */}
      <div className="mb-5">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          Rare Pepe Exchange
        </h1>
        <p className="mt-1 text-sm leading-normal text-[var(--ink-light)]">
          1,774 certified cards from the original Counterparty collection (2016&ndash;2018).
          Trade via Emblem Vault on Ethereum.
        </p>
      </div>

      {/* ── Filters ── */}
      <div className="mb-4 space-y-2 text-[12px]">
        {/* Series */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
          <span className="mr-1 shrink-0 text-[var(--ink-faint)]">Series</span>
          <button
            onClick={() => setSeries("all")}
            aria-pressed={series === "all"}
            className={`h-8 shrink-0 rounded-full px-3 transition-colors ${
              series === "all"
                ? "bg-[var(--ink)] text-[var(--paper)]"
                : "ctl text-[var(--ink-light)]"
            }`}
          >
            All
          </button>
          {Array.from({ length: 36 }, (_, i) => i + 1).map((s) => (
            <button
              key={s}
              onClick={() => setSeries(String(s))}
              aria-pressed={series === String(s)}
              className={`h-8 shrink-0 rounded-full min-w-8 px-2.5 transition-colors ${
              series === String(s)
                ? "bg-[var(--ink)] text-[var(--paper)]"
                : "ctl text-[var(--ink-light)]"
            }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Status */}
          {STATUS_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setStatus(opt.value)}
              aria-pressed={status === opt.value}
              className={`h-8 shrink-0 rounded-full px-3 transition-colors ${
              status === opt.value
                ? "bg-[var(--ink)] text-[var(--paper)]"
                : "ctl text-[var(--ink-light)]"
            }`}
            >
              {opt.label}
            </button>
          ))}

          <span className="mx-1.5 shrink-0" aria-hidden />

          {/* Sort */}
          {SORT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setSort(opt.value)}
              aria-pressed={sort === opt.value}
              className={`h-8 shrink-0 rounded-full px-3 transition-colors ${
              sort === opt.value
                ? "bg-[var(--ink)] text-[var(--paper)]"
                : "ctl text-[var(--ink-light)]"
            }`}
            >
              {opt.label}
            </button>
          ))}

          <span className="ml-auto shrink-0 px-1 text-[var(--ink-faint)]">
            {listings.length} items
          </span>
        </div>
      </div>

      {/* ── Grid ── */}
      {loading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" role="status" aria-busy="true">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="card">
              <span aria-hidden className="skel block aspect-square w-full" />
              <div className="card-pad">
                <span aria-hidden className="skel block h-3 w-1/2 rounded-md" />
                <span aria-hidden className="skel mt-2 block h-3.5 w-3/4 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      ) : listings.length === 0 ? (
        <div className="card card-pad py-14 text-center font-body-serif text-sm italic text-[var(--ink-faint)]">
          No Pepes match the current filters.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {listings.map((pepe) => (
            <PepeCard key={`${pepe.asset}-${pepe.emblemTokenId || ""}`} pepe={pepe} />
          ))}
        </div>
      )}
    </div>
  );
}
