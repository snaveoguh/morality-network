"use client";

import { usePathname } from "next/navigation";
import {
  ArchiveIcon,
  CalendarIcon,
  LedgerIcon,
  MailIcon,
  MoreIcon,
} from "@/components/layout/icons";
import { SectionLink } from "@/components/layout/SectionLink";

// Phone + tablet bottom tab bar: Today / Finds / Ledger / Send a lead / More.
// Hidden at ≥1024, where the header carries the same links. Finds and Send a
// lead are sections of the front page. News, Bearometer and the rest are in
// More; search is in the header.

const TABS = [
  { href: "/", label: "Today", Icon: CalendarIcon },
  { href: "/#finds", label: "Finds", Icon: ArchiveIcon },
  { href: "/ledger", label: "Ledger", Icon: LedgerIcon },
  { href: "/#dig", label: "Send a lead", Icon: MailIcon },
  { href: "/more", label: "More", Icon: MoreIcon },
] as const;

export function TabBar() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Main"
      className="glass !bg-[color-mix(in_srgb,var(--surface)_92%,transparent)] fixed inset-x-0 bottom-0 z-50 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <div className="mx-auto grid h-[68px] max-w-3xl grid-cols-5">
        {TABS.map(({ href, label, Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <SectionLink
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`flex flex-col items-center justify-center gap-[5px] text-[11px] font-semibold transition-colors ${
                active ? "text-[var(--ink)]" : "text-[var(--ink-light)] hover:text-[var(--ink)]"
              }`}
            >
              <Icon className="h-[22px] w-[22px]" />
              {label}
            </SectionLink>
          );
        })}
      </div>
    </nav>
  );
}
