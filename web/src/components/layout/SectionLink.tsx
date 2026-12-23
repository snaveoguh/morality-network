"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Props = Omit<React.ComponentProps<"a">, "href"> & { href: string };

/** A nav link that may point at the front page or a section of it ("/#finds").
 *  Already on the front page it is a plain anchor: next/link ignores a second
 *  click on the same hash, and going back to "/" would jump to the old one. */
export function SectionLink({ href, ...props }: Props) {
  const onFront = usePathname() === "/";
  if (onFront && href === "/") return <a href="#top" {...props} />;
  if (onFront && href.startsWith("/#")) return <a href={href.slice(1)} {...props} />;
  return <Link href={href} {...props} />;
}
