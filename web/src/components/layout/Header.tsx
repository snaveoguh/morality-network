"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BRAND_NAME, TAGLINE } from "@/lib/brand";
import { CloseIcon, MoreIcon, SearchIcon } from "@/components/layout/icons";
import { HeaderTicker } from "@/components/layout/HeaderTicker";
import { HeaderSearch } from "@/components/layout/HeaderSearch";
import { SectionLink } from "@/components/layout/SectionLink";

// ============================================================================
// HEADER
//
//   phone   pw  Digging up what got buried                        [search]
//   ≥1024   pw  Digging up what got buried   Today Finds Ledger Send a lead
//                                                         [search…] [Menu]
//
// The mark is the blackletter "pw" on its own (Hugo, 2026-12-22). Everything
// not in the nav lives in /more (the More tab on phone, "Menu" on desktop).
// On /search and /more the right-hand control becomes Close, which returns
// to the page they were opened from (or the front page on a direct visit).
// The news ticker runs everywhere except the front page, which leads on the
// day's find.
// ============================================================================

const OVERLAY_PATHS = new Set(["/search", "/more"]);

const NAV = [
  { href: "/", label: "Today" },
  { href: "/#finds", label: "Finds" },
  { href: "/ledger", label: "Ledger" },
  { href: "/#dig", label: "Send a lead" },
] as const;

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const overlay = OVERLAY_PATHS.has(pathname);

  // Remember whether we arrived here by navigating inside the site, so Close
  // can go back (keeping scroll position) rather than reloading the front.
  const lastPath = useRef<string | null>(null);
  const cameFrom = useRef<string | null>(null);
  useEffect(() => {
    if (lastPath.current !== pathname) {
      cameFrom.current = lastPath.current;
      lastPath.current = pathname;
    }
  }, [pathname]);
  const close = () => {
    if (cameFrom.current && !OVERLAY_PATHS.has(cameFrom.current)) router.back();
    else router.push("/");
  };

  const closeButton = (
    <button
      type="button"
      onClick={close}
      aria-label="Close"
      className="ctl icon-reveal h-11 justify-center justify-self-end px-3 text-sm font-semibold max-lg:w-11"
    >
      <CloseIcon className="h-[20px] w-[20px] lg:h-4 lg:w-4" />
      <span className="reveal hidden lg:inline">Close</span>
    </button>
  );

  return (
    <>
      <header className="glass sticky top-0 z-50 !shadow-[0_1px_0_var(--glass-edge),0_8px_24px_rgba(16,16,20,0.06)]">
        <div className="mx-auto grid h-[56px] max-w-7xl grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 lg:h-[64px] lg:gap-x-4">
          <SectionLink href="/" aria-label={`${BRAND_NAME} home`} className="flex h-11 min-w-11 items-center text-[var(--ink)]">
            <span aria-hidden className="blackletter pb-1 text-[34px] leading-none lg:text-[38px]">
              pw
            </span>
          </SectionLink>

          <p className="font-news min-w-0 truncate text-base text-[var(--ink-light)] sm:text-[17px] lg:text-lg">
            {TAGLINE}
          </p>

          {overlay ? (
            <div className="flex justify-end">{closeButton}</div>
          ) : (
            <>
              {/* Phone + tablet: icon to the search page */}
              <Link
                href="/search"
                aria-label="Search"
                className="flex h-11 w-11 items-center justify-center justify-self-end text-[var(--ink)] lg:hidden"
              >
                <SearchIcon className="h-[22px] w-[22px]" />
              </Link>

              {/* Desktop: nav, search (a box once there's room) + Menu */}
              <div className="hidden items-center justify-end gap-2.5 lg:flex">
                <nav aria-label="Main" className="mr-2 flex gap-6">
                  {NAV.map(({ href, label }) => (
                    <SectionLink
                      key={href}
                      href={href}
                      aria-current={href === pathname ? "page" : undefined}
                      className="flex min-h-11 items-center whitespace-nowrap text-[15px] font-medium text-[var(--ink)] hover:underline hover:underline-offset-4"
                    >
                      {label}
                    </SectionLink>
                  ))}
                </nav>
                <div className="hidden xl:block">
                  <HeaderSearch />
                </div>
                <Link
                  href="/search"
                  aria-label="Search"
                  className="flex h-11 w-11 items-center justify-center text-[var(--ink)] xl:hidden"
                >
                  <SearchIcon className="h-[20px] w-[20px]" />
                </Link>
                <Link
                  href="/more"
                  aria-label="Menu"
                  className="ctl icon-reveal h-11 px-3.5 text-sm font-semibold"
                >
                  <MoreIcon className="h-[18px] w-[18px]" />
                  <span className="reveal">Menu</span>
                </Link>
              </div>
            </>
          )}
        </div>
        {pathname !== "/" && (
          <div className="mx-auto max-w-7xl px-4">
            <HeaderTicker />
          </div>
        )}
      </header>
    </>
  );
}
