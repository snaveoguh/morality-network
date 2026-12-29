import type { Metadata } from "next";
import { OperatorTradingView } from "@/components/operator/OperatorTradingView";
import { withBrand } from "@/lib/brand";

// Not linked from public navigation. The page itself carries no figures: the
// APIs it reads check the operator session on the server.
export const metadata: Metadata = {
  title: withBrand("Trading account"),
  robots: { index: false, follow: false },
};

export default function OperatorTradingPage() {
  return (
    <main className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <header className="mb-1">
        <h1 className="news-label text-[28px] leading-tight text-[var(--ink)] sm:text-[34px]">Trading account</h1>
        <p className="mt-1 text-sm text-[var(--ink-light)]">
          The trading bot&apos;s balance, positions and results. Operator only, view only.
        </p>
      </header>
      <OperatorTradingView />
    </main>
  );
}
