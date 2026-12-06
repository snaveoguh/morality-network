import { AccessNotice } from "@/components/coop-admin/AccessNotice";
import { PageHead } from "@/components/coop-admin/Bits";
import { StubTable } from "@/components/coop-admin/StubTable";
import { COOP_BRAND, withCoopBrand } from "@/lib/brand";
import { getAdminAccess } from "@/lib/coop-admin/access";

export const dynamic = "force-dynamic";
export const metadata = { title: withCoopBrand("Register of members"), robots: { index: false, follow: false } };

const MEMBER_COLUMNS = ["Name", "Address", "Class", "Shares held", "Admitted", "Ceased"] as const;
const OFFICER_COLUMNS = ["Name", "Office", "Appointed", "Left office"] as const;

export default async function RegisterPage() {
  const access = await getAdminAccess();
  if (access.status !== "ok") return <AccessNotice access={access} />;

  return (
    <>
      <PageHead
        title="Register of members"
        dek={`${COOP_BRAND.societyName} must keep a register of its members and officers under the ${COOP_BRAND.legalForm}. This page is a stub: the register is not stored here yet.`}
      />
      <section className="space-y-3">
        <h2 className="news-label px-1 text-[20px] text-[var(--ink)]">Members</h2>
        <StubTable columns={MEMBER_COLUMNS} empty="No entries yet. Keep the register in its current place until this is built." />
        <h2 className="news-label px-1 pt-4 text-[20px] text-[var(--ink)]">Officers</h2>
        <StubTable columns={OFFICER_COLUMNS} empty="No entries yet." />
      </section>
      <details className="card card-pad mt-4 text-[13px] leading-relaxed text-[var(--ink-light)]">
        <summary className="cursor-pointer text-[var(--ink)]">Why this is separate from the members list</summary>
        <p className="mt-2">
          The Members page lists platform accounts: anyone who has signed in. Membership of the society is a legal status,
          admitted under the society&apos;s rules, and needs details the platform does not hold (name, address, shares).
          Holding {COOP_BRAND.tokenSymbol} does not make anyone a member, and membership does not depend on it.
        </p>
      </details>
    </>
  );
}
