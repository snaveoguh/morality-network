import Link from "next/link";

import { AccessNotice } from "@/components/coop-admin/AccessNotice";
import { PageHead, Stat } from "@/components/coop-admin/Bits";
import { formatMo } from "@/lib/accounts";
import { COOP_BRAND } from "@/lib/brand";
import { getAdminAccess } from "@/lib/coop-admin/access";
import { getClaimReadiness, getConsoleStats } from "@/lib/coop-admin/queries";

export const dynamic = "force-dynamic";

const SECTIONS = [
  { href: "/admin/members", title: "Members", body: "Every account: email, balance, linked wallets, join date." },
  { href: "/admin/ledger", title: "Ledger", body: "Every balance movement, and the adjustment form with its audit trail." },
  { href: "/admin/claims", title: "Claims", body: "Claim epochs, and how many funded accounts could receive a claim today." },
  { href: "/admin/register", title: "Register of members", body: "The statutory register of the society's members and officers." },
  { href: "/admin/shares", title: "Shares", body: "Share capital held by each member." },
  { href: "/admin/meetings", title: "Meetings", body: "AGMs, general meetings and the resolutions passed at them." },
];

export default async function AdminOverviewPage() {
  const access = await getAdminAccess();
  if (access.status !== "ok") return <AccessNotice access={access} />;

  const [stats, claims] = await Promise.all([getConsoleStats(), getClaimReadiness()]);
  const latest = claims.epochs[0];
  const sym = COOP_BRAND.tokenSymbol;

  return (
    <>
      <PageHead
        title="Overview"
        dek={
          <>
            Signed in as {access.email} ({access.role === "admin" ? "admin" : "read only"}).
          </>
        }
      />
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Accounts" value={stats.members.toLocaleString("en-GB")} note={`${stats.joinedLast30d} joined in the last 30 days`} />
        <Stat label={`Accounts holding ${sym}`} value={stats.funded.toLocaleString("en-GB")} />
        <Stat label={`${sym} on the ledger`} value={formatMo(stats.totalBalance)} />
        <Stat
          label="Funded accounts ready to claim"
          value={`${claims.readiness.readyPct}%`}
          note={`${claims.readiness.fundedWithPrimary} of ${claims.readiness.funded} have a primary wallet`}
        />
      </dl>
      <p className="mt-3 px-1 text-[12px] text-[var(--ink-faint)]">
        {stats.withWallet.toLocaleString("en-GB")} accounts have linked a wallet · {stats.adjustments} admin adjustments recorded
        {latest ? ` · latest claim epoch ${latest.epoch}` : ""}
      </p>

      <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {SECTIONS.map((s) => (
          <Link key={s.href} href={s.href} className="card card-pad lift group">
            <span className="news-label text-[18px] text-[var(--ink)] group-hover:underline group-hover:underline-offset-2">
              {s.title}
            </span>
            <p className="mt-1.5 text-[13px] leading-snug text-[var(--ink-light)]">{s.body}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
