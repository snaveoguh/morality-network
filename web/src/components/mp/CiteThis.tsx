"use client";

// "Cite this" for one MP Record stat: shows the citation string
// (MP_RECORD_SPEC §7) and copies it.

import { useState } from "react";

export function CiteThis({ citation, permalink }: { citation: string; permalink: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!citation) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(citation);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="ctl px-3 py-1 text-[12px] text-[var(--ink-light)]"
      >
        Cite this
      </button>
      {open && (
        <div className="mt-2 rounded-xl bg-[var(--paper-tint)] p-3">
          <p className="select-all break-words text-sm leading-relaxed text-[var(--ink)]">{citation}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
            <button type="button" onClick={copy} className="rounded-full bg-[var(--ink)] px-3 py-1 font-medium text-[var(--paper)] transition-shadow hover:shadow-[var(--shadow-2)]">
              {copied ? "Copied" : "Copy"}
            </button>
            <a href={permalink} className="ctl px-3 py-1 text-[var(--ink-light)]">
              Permalink
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
