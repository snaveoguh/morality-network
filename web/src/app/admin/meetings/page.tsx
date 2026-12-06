import { AccessNotice } from "@/components/coop-admin/AccessNotice";
import { PageHead } from "@/components/coop-admin/Bits";
import { StubTable } from "@/components/coop-admin/StubTable";
import { COOP_BRAND, withCoopBrand } from "@/lib/brand";
import { getAdminAccess } from "@/lib/coop-admin/access";

export const dynamic = "force-dynamic";
export const metadata = { title: withCoopBrand("Meetings and resolutions"), robots: { index: false, follow: false } };

const MEETING_COLUMNS = ["Date", "Type", "Notice sent", "Quorum met", "Minutes"] as const;
const RESOLUTION_COLUMNS = ["Number", "Meeting", "Resolution", "Kind", "For", "Against", "Abstain", "Result"] as const;

const CHECKLIST = [
  "Notice of the AGM sent to every member, with the period the rules require",
  "Accounts for the year approved and laid before the meeting",
  "Board elections held as the rules set out",
  "Auditor appointed, or the members' resolution to disapply audit passed, if the rules and law allow",
  "Minutes signed and filed",
  "Annual return and accounts sent to the regulator on time",
] as const;

export default async function MeetingsPage() {
  const access = await getAdminAccess();
  if (access.status !== "ok") return <AccessNotice access={access} />;

  return (
    <>
      <PageHead
        title="Meetings and resolutions"
        dek={`General meetings of ${COOP_BRAND.societyName} and the resolutions passed at them. This page is a stub: meetings and votes are not recorded here yet.`}
      />
      <section className="space-y-3">
        <h2 className="news-label px-1 text-[20px] text-[var(--ink)]">Meetings</h2>
        <StubTable columns={MEETING_COLUMNS} empty="No meetings recorded yet." />
        <h2 className="news-label px-1 pt-4 text-[20px] text-[var(--ink)]">Resolutions</h2>
        <StubTable columns={RESOLUTION_COLUMNS} empty="No resolutions recorded yet." />
      </section>
      <section className="card card-pad mt-4">
        <h2 className="news-label text-[17px] text-[var(--ink)]">AGM checklist</h2>
        <p className="mt-1 text-[12px] text-[var(--ink-faint)]">
          General points only. The society&apos;s own rules set the notice period, quorum and voting.
        </p>
        <ul className="mt-3 space-y-1.5 text-[13px] text-[var(--ink-light)]">
          {CHECKLIST.map((item) => (
            <li key={item} className="flex gap-2">
              <span aria-hidden="true">☐</span>
              {item}
            </li>
          ))}
        </ul>
        {COOP_BRAND.registerUrl && (
          <a
            href={COOP_BRAND.registerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ctl mt-4 inline-block px-3 py-1.5 text-[13px]"
          >
            {COOP_BRAND.registerLabel} entry ↗
          </a>
        )}
      </section>
    </>
  );
}
