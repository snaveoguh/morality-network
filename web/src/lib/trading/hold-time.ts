/** Text for the "Opened" and "Held" columns. Unknown is a dash, never a guess. */

export function formatOpenedUtc(openedAt: number | null | undefined): string {
  if (!openedAt || !Number.isFinite(openedAt)) return "—";
  const date = new Date(openedAt);
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `${day}, ${date.toISOString().slice(11, 16)} UTC`;
}

export function formatHeld(openedAt: number | null | undefined, now: number): string {
  if (!openedAt || !Number.isFinite(openedAt) || now < openedAt) return "—";
  const minutes = Math.floor((now - openedAt) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return minutes > 0 ? `${minutes}m` : "<1m";
}
