import { FINDS, type Find } from "@/data/finds";

const LONDON_ISO = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" });

/** The lead find is the newest `leadOn` that has arrived in London; the rest
 *  keep their order. Future finds stay hidden until their day. */
export function pickFinds(now: Date, finds: Find[] = FINDS): { lead: Find | null; rest: Find[] } {
  const today = LONDON_ISO.format(now);
  const live = finds.filter((f) => !f.leadOn || f.leadOn <= today);
  const dated = live
    .filter((f) => f.leadOn)
    .sort((a, b) => (a.leadOn! < b.leadOn! ? 1 : -1));
  const lead = dated[0] ?? live[0] ?? null;
  const rest = [...dated, ...live.filter((f) => !f.leadOn)].filter((f) => f !== lead);
  return { lead, rest };
}

/** "Today’s find, Tuesday 22 December" on the day; "Latest find, …" after it,
 *  so an old lead never claims to be today's. */
export function leadLabel(find: Find, now: Date): string {
  if (!find.leadOn) return "Latest find";
  const date = new Date(`${find.leadOn}T12:00:00Z`)
    .toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
    .replace(",", "");
  return `${find.leadOn === LONDON_ISO.format(now) ? "Today’s find" : "Latest find"}, ${date}`;
}
