import type { Metadata } from "next";
import type { ReactNode } from "react";

import { ConsoleShell } from "@/components/coop-admin/ConsoleShell";
import { COOP_BRAND, withCoopBrand } from "@/lib/brand";

export const metadata: Metadata = {
  title: withCoopBrand("Overview"),
  description: `${COOP_BRAND.consoleName} for ${COOP_BRAND.societyName}.`,
  robots: { index: false, follow: false },
};

/**
 * Chrome only. Every page checks access itself (getAdminAccess) because a
 * layout's check does not stop its page from rendering and fetching data.
 */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <ConsoleShell>{children}</ConsoleShell>;
}
