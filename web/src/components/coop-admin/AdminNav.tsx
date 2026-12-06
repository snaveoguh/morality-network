"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/members", label: "Members" },
  { href: "/admin/ledger", label: "Ledger" },
  { href: "/admin/claims", label: "Claims" },
  { href: "/admin/register", label: "Register" },
  { href: "/admin/shares", label: "Shares" },
  { href: "/admin/meetings", label: "Meetings" },
] as const;

export function AdminNav() {
  const pathname = usePathname() ?? "/admin";
  return (
    <nav aria-label="Console" className="flex flex-wrap gap-1.5">
      {LINKS.map(({ href, label }) => {
        const active = href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`ctl px-3 py-1.5 text-[13px] ${active ? "bg-[var(--ink)] text-[var(--paper)]" : "text-[var(--ink)]"}`}
            style={active ? { boxShadow: "inset 0 -2px 0 var(--coop-accent)" } : undefined}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
