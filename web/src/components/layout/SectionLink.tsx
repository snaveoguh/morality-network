"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Props = Omit<React.ComponentProps<typeof Link>, "href" | "onClick"> & { href: string };

/** A link to the front page or a section of it ("/#finds"). Already on the
 *  front page, it scrolls there itself: next/link ignores a second click on
 *  the same hash, and a plain anchor adds history entries Next doesn't know,
 *  which leaves Back stuck. Next does track window.history.pushState. */
export function SectionLink({ href, ...props }: Props) {
  const onFront = usePathname() === "/";

  const onClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const newTab = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
    if (!onFront || newTab || (href !== "/" && !href.startsWith("/#"))) return;
    e.preventDefault();
    if (window.location.pathname + window.location.hash !== href) {
      window.history.pushState(null, "", href);
    }
    const section = href === "/" ? null : document.getElementById(href.slice(2));
    if (section) {
      section.scrollIntoView();
      section.focus({ preventScroll: true }); // so Tab carries on from here
    } else {
      window.scrollTo(0, 0);
    }
  };

  return <Link href={href} onClick={onClick} {...props} />;
}
