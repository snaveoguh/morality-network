"use client";

import { useState, useEffect, useCallback } from "react";
import type { NounMarketItem } from "@/lib/nouns-marketplace";
import { NounCard } from "./NounCard";
import { YourNouns } from "./YourNouns";

const SORT_OPTIONS = [
  { value: "id-desc", label: "Newest" },
  { value: "id-asc", label: "Oldest" },
  { value: "price-asc", label: "Price ↑" },
  { value: "price-desc", label: "Price ↓" },
];

export function NounsMarketplace() {
  const [items, setItems] = useState<NounMarketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState("price-asc");

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ sort });
      const res = await fetch(`/api/nouns/listings?${params}`);
      const data = await res.json();
      setItems((data.items || []) as NounMarketItem[]);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [sort]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  return (
    <div>
      {/* ── Masthead ── */}
      <div className="mb-5">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">
          Nouns Marketplace
        </h1>
        <p className="mt-1 text-sm leading-normal text-[var(--ink-light)]">
          Buy and sell Nouns NFTs with 0% marketplace fees.
          Direct peer-to-peer trading via Seaport 1.6 on Ethereum.
        </p>
      </div>

      {/* ── Your Nouns (wallet-connected) ── */}
      <YourNouns />

      {/* ── Listed Nouns ── */}
      <div className="mb-2 px-1">
        <h2 className="news-label text-[22px] leading-tight text-[var(--ink)]">
          Listed for Sale
        </h2>
      </div>

      {/* ── Sort / Count ── */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5 text-[12px]">
        {SORT_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            onClick={() => setSort(opt.value)}
            aria-pressed={sort === opt.value}
            className={`h-8 shrink-0 rounded-full px-3.5 transition-colors ${
              sort === opt.value
                ? "bg-[var(--ink)] text-[var(--paper)]"
                : "ctl text-[var(--ink-light)]"
            }`}
          >
            {opt.label}
          </button>
        ))}

        <span className="ml-auto shrink-0 px-1 text-[var(--ink-faint)]">
          {items.length} listed
        </span>
      </div>

      {/* ── Grid ── */}
      {loading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" role="status" aria-busy="true">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="card">
              <span aria-hidden className="skel block aspect-square w-full" />
              <div className="card-pad">
                <span aria-hidden className="skel block h-3.5 w-3/4 rounded-md" />
                <span aria-hidden className="skel mt-2 block h-3 w-1/2 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="card card-pad py-14 text-center font-body-serif text-sm italic text-[var(--ink-faint)]">
          No Nouns are currently listed for sale.
          <br />
          <span className="text-[8px] font-mono uppercase tracking-wider mt-2 block">
            Connect your wallet and visit a Noun&rsquo;s detail page to list it.
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {items.map((item) => (
            <NounCard key={item.nounId} noun={item} />
          ))}
        </div>
      )}
    </div>
  );
}
