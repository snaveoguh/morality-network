import type { CSSProperties, ReactNode } from "react";

import { COOP_BRAND, type CoopBrand } from "@/lib/brand";
import { AdminNav } from "./AdminNav";

/**
 * Chrome for every /admin page. All identity (name, register entry, logo,
 * colours) comes from the CoopBrand passed in, never from literals here.
 */
export function ConsoleShell({ children, brand = COOP_BRAND }: { children: ReactNode; brand?: CoopBrand }) {
  const theme: CSSProperties & Record<`--${string}`, string> = { "--coop-accent": brand.colors.accent };
  if (brand.colors.ink) theme["--ink"] = brand.colors.ink;
  if (brand.colors.paper) theme["--paper"] = brand.colors.paper;

  return (
    <div style={theme} className="min-h-screen bg-[var(--paper)]">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {brand.logoSrc ? (
              // eslint-disable-next-line @next/next/no-img-element -- white-label logos may be any origin
              <img src={brand.logoSrc} alt="" className="h-10 w-10 rounded-xl object-contain" />
            ) : (
              <span
                aria-hidden="true"
                className="numeral flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--ink)] text-[17px] text-[var(--paper)]"
                style={{ boxShadow: "inset 0 -3px 0 var(--coop-accent)" }}
              >
                {brand.monogram}
              </span>
            )}
            <div>
              <p className="news-label text-[20px] leading-tight text-[var(--ink)]">{brand.societyName}</p>
              <p className="text-[12px] text-[var(--ink-faint)]">
                {brand.consoleName} · {brand.registerLabel} no. {brand.registerNumber}
              </p>
            </div>
          </div>
          <AdminNav />
        </header>
        {children}
      </div>
    </div>
  );
}
