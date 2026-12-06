import Link from "next/link";
import type { ReactNode } from "react";

/** Page heading for console pages: title, one-line dek, optional actions. */
export function PageHead({ title, dek, children }: { title: string; dek?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3 px-1">
      <div>
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[32px]">{title}</h1>
        {dek && <p className="mt-1 max-w-2xl text-[14px] leading-relaxed text-[var(--ink-light)]">{dek}</p>}
      </div>
      {children}
    </div>
  );
}

export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="card card-pad">
      <dt className="text-[12px] text-[var(--ink-faint)]">{label}</dt>
      <dd className="numeral mt-2 text-[30px] text-[var(--ink)]">{value}</dd>
      {note && <p className="mt-1.5 text-[12px] text-[var(--ink-faint)]">{note}</p>}
    </div>
  );
}

/** Prev / next links that keep the current query string. */
export function Pager({
  page,
  total,
  pageSize,
  hrefFor,
}: {
  page: number;
  total: number;
  pageSize: number;
  hrefFor: (page: number) => string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between px-1 text-[13px]">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} className="ctl px-3 py-1.5 text-[var(--ink)]">
          ← Newer
        </Link>
      ) : (
        <span />
      )}
      <span className="text-[var(--ink-faint)]">
        Page <span className="numeral">{page}</span> of <span className="numeral">{pages}</span>
      </span>
      {page < pages ? (
        <Link href={hrefFor(page + 1)} className="ctl px-3 py-1.5 text-[var(--ink)]">
          Older →
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="card card-pad text-[14px] text-[var(--ink-light)]">{children}</p>;
}

export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }) + " UTC";
}

export const TABLE_CLASS = "w-full text-left text-[13px]";
export const TH_CLASS = "px-3 py-2.5 text-[12px] font-normal text-[var(--ink-faint)]";
export const TD_CLASS = "px-3 py-2.5 align-top text-[var(--ink)]";
