import { AccessNotice } from "@/components/coop-admin/AccessNotice";
import { PageHead } from "@/components/coop-admin/Bits";
import { StubTable } from "@/components/coop-admin/StubTable";
import { COOP_BRAND, withCoopBrand } from "@/lib/brand";
import { getAdminAccess } from "@/lib/coop-admin/access";

export const dynamic = "force-dynamic";
export const metadata = { title: withCoopBrand("Shares"), robots: { index: false, follow: false } };

const COLUMNS = ["Member", "Class", "Shares", "Paid up", "Issued", "Withdrawn"] as const;

export default async function SharesPage() {
  const access = await getAdminAccess();
  if (access.status !== "ok") return <AccessNotice access={access} />;
  const sym = COOP_BRAND.tokenSymbol;

  return (
    <>
      <PageHead
        title="Shares"
        dek="Share capital held by each member, as set by the society's registered rules. This page is a stub: share records are not stored here yet."
      />
      <StubTable columns={COLUMNS} empty="No share records yet." />
      <section className="card card-pad mt-4 text-[13px] leading-relaxed text-[var(--ink-light)]">
        <h2 className="news-label text-[17px] text-[var(--ink)]">Shares and {sym} are separate</h2>
        <p className="mt-2">
          A share is a member&apos;s stake in the society under its rules: one member, one vote, however many shares
          they hold. {sym} is a balance on this platform. It is not a share, carries no vote and gives no right to the
          society&apos;s surplus or assets. Nothing on this page should be read as an offer of {sym}, and {sym}{" "}
          balances must never be shown here.
        </p>
      </section>
    </>
  );
}
