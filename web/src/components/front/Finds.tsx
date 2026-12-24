import type { Find, Receipt } from "@/data/finds";
import { leadLabel } from "@/lib/finds";
import { FindArt } from "./FindArt";

function Receipts({ items }: { items: Receipt[] }) {
  return (
    <details className="mt-auto">
      <summary className="flex min-h-11 cursor-pointer items-center text-[15px] font-semibold underline underline-offset-4">
        See the receipts
      </summary>
      <ul className="flex flex-col pb-2">
        {items.map(({ label, url }) => (
          <li key={url}>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="block py-1.5 text-sm leading-normal underline underline-offset-[3px]"
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** A button to the thing itself, when it is still online. */
function VisitLink({ visit }: { visit?: Receipt }) {
  if (!visit) return null;
  return (
    <a
      href={visit.url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-12 items-center self-start rounded-xl bg-[var(--ink)] px-[22px] text-base font-semibold text-[var(--paper)]"
    >
      {visit.label}
    </a>
  );
}

/** The day's find: black panel in both themes, art beside the words (above
 *  them on phone). */
export function LeadFind({ find, now }: { find: Find; now: Date }) {
  return (
    <article data-theme="dark" className="flex flex-wrap items-stretch overflow-hidden rounded-2xl bg-[#0d0d0d] text-[#f2ede2] [[data-theme=dark]_&]:bg-[#161618]">
      {/* The turbine stands on the panel's bottom edge; the rest sit mid-panel. */}
      <div
        className={`flex min-w-0 flex-[1_1_340px] justify-center px-6 pt-8 ${
          find.art === "jet-turbine" ? "items-end" : "items-center lg:pb-8"
        }`}
      >
        <FindArt art={find.art} />
      </div>
      <div className="flex min-w-0 flex-[1.15_1_340px] flex-col justify-center gap-5 px-[clamp(22px,4vw,56px)] py-[clamp(24px,4.4vw,60px)]">
        <p className="text-[15px] text-[#c9c3b4]">{leadLabel(find, now)}</p>
        <h1 className="font-news text-balance text-[clamp(36px,4.7vw,60px)] font-medium leading-[1.03] tracking-[-0.01em]">
          {find.title}
        </h1>
        <p className="font-news text-pretty text-[clamp(19px,1.7vw,22px)] leading-[1.45] text-[#e0dacd]">{find.body}</p>
        <VisitLink visit={find.visit} />
        <div>
          <Receipts items={find.receipts} />
        </div>
      </div>
    </article>
  );
}

export function FindCard({ find }: { find: Find }) {
  return (
    <article className="flex min-w-0 flex-col gap-3.5 rounded-2xl bg-[var(--surface)] p-[clamp(24px,2.6vw,36px)]">
      <p className="text-sm text-[var(--ink-faint)]">{find.when}</p>
      <div className="[&>svg]:h-[162px] [&>svg]:w-auto">
        <FindArt art={find.art} />
      </div>
      <h3 className="font-news text-balance text-[clamp(26px,2.5vw,32px)] font-medium leading-[1.12]">{find.title}</h3>
      <p className="text-pretty text-base leading-[1.55] text-[var(--ink-light)]">{find.body}</p>
      <VisitLink visit={find.visit} />
      <Receipts items={find.receipts} />
    </article>
  );
}
