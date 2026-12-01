// Shared display helpers for Claim Ledger market pages. Plain text only —
// status is words, never a stamp or a colour code.

import type { MarketStatus } from "@/lib/pm-amm/service";

export const STATUS_LABEL: Record<MarketStatus, string> = {
  open: "Trading open",
  "awaiting-verdict": "Trading closed · awaiting the ledger's verdict",
  "resolved-yes": "Resolved YES",
  "resolved-no": "Resolved NO",
};

export function formatPercent(price: number | null | undefined): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return "—";
  return `${Math.round(price * 100)}%`;
}

export function formatTimeLeft(endIso: string, nowMs: number): string {
  const ms = new Date(endIso).getTime() - nowMs;
  if (ms <= 0) return "closed";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "under a minute";
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours} h ${mins % 60} min`;
  return `${Math.floor(hours / 24)} days`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

export function shortAddress(value: string, keep = 4): string {
  return value.length <= keep * 2 + 1 ? value : `${value.slice(0, keep)}…${value.slice(-keep)}`;
}
