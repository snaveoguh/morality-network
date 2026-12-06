import Link from "next/link";

import { AccessNotice } from "@/components/coop-admin/AccessNotice";
import {
  EmptyState,
  PageHead,
  Pager,
  TABLE_CLASS,
  TD_CLASS,
  TH_CLASS,
  formatDate,
  shortAddress,
} from "@/components/coop-admin/Bits";
import { formatMo } from "@/lib/accounts";
import { COOP_BRAND, withCoopBrand } from "@/lib/brand";
import { getAdminAccess } from "@/lib/coop-admin/access";
import { PAGE_SIZE, listMembers, type MemberSort } from "@/lib/coop-admin/queries";
import { pageFrom } from "@/lib/coop-admin/rules";

export const dynamic = "force-dynamic";
export const metadata = { title: withCoopBrand("Members"), robots: { index: false, follow: false } };

type Search = Promise<Record<string, string | string[] | undefined>>;

function one(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.slice(0, 200) ?? "";
}

export default async function MembersPage({ searchParams }: { searchParams: Search }) {
  const access = await getAdminAccess();
  if (access.status !== "ok") return <AccessNotice access={access} />;

  const params = await searchParams;
  const q = one(params.q);
  const sort: MemberSort = one(params.sort) === "balance" ? "balance" : "joined";
  const page = pageFrom(params.page);
  const { rows, total } = await listMembers({ q, sort, page });
  const sym = COOP_BRAND.tokenSymbol;

  const hrefFor = (p: number, s: MemberSort = sort) => {
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (s !== "joined") qs.set("sort", s);
    if (p > 1) qs.set("page", String(p));
    const str = qs.toString();
    return `/admin/members${str ? `?${str}` : ""}`;
  };

  return (
    <>
      <PageHead
        title="Members"
        dek={`Platform accounts with their ${sym} balance and linked wallets. Read only. A platform account is not the same as membership of the society; see the register for that.`}
      />

      <form className="mb-3 flex flex-wrap gap-2" action="/admin/members">
        <input
          name="q"
          defaultValue={q}
          placeholder="Search email, name or account ID"
          className="min-w-0 flex-1 rounded-full bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] focus:shadow-[var(--shadow-2)] focus:outline-none"
        />
        {sort !== "joined" && <input type="hidden" name="sort" value={sort} />}
        <button className="ctl px-4 py-2 text-[13px]">Search</button>
      </form>
      <p className="mb-3 flex flex-wrap items-center gap-2 px-1 text-[12px] text-[var(--ink-faint)]">
        <span className="numeral text-[13px] text-[var(--ink)]">{total.toLocaleString("en-GB")}</span> accounts · sort by
        <Link href={hrefFor(1, "joined")} aria-current={sort === "joined" ? "true" : undefined} className={sort === "joined" ? "text-[var(--ink)] underline" : "hover:underline"}>
          newest
        </Link>
        <Link href={hrefFor(1, "balance")} aria-current={sort === "balance" ? "true" : undefined} className={sort === "balance" ? "text-[var(--ink)] underline" : "hover:underline"}>
          balance
        </Link>
      </p>

      {rows.length === 0 ? (
        <EmptyState>No accounts match{q ? ` “${q}”` : ""}.</EmptyState>
      ) : (
        <div className="card overflow-x-auto">
          <table className={TABLE_CLASS}>
            <thead>
              <tr>
                <th className={TH_CLASS}>ID</th>
                <th className={TH_CLASS}>Email</th>
                <th className={`${TH_CLASS} text-right`}>{sym}</th>
                <th className={TH_CLASS}>Wallets</th>
                <th className={TH_CLASS}>Joined</th>
                <th className={TH_CLASS}>Last sign-in</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id} className="even:bg-[var(--paper-tint)]">
                  <td className={`${TD_CLASS} numeral text-[var(--ink-faint)]`}>{m.id}</td>
                  <td className={TD_CLASS}>
                    <span className="break-all">{m.email}</span>
                    {m.displayName && <span className="block text-[12px] text-[var(--ink-faint)]">{m.displayName}</span>}
                  </td>
                  <td className={`${TD_CLASS} numeral text-right`}>
                    <Link href={`/admin/ledger?account=${m.id}`} className="hover:underline">
                      {formatMo(m.balance)}
                    </Link>
                  </td>
                  <td className={TD_CLASS}>
                    {m.wallets.length === 0 ? (
                      <span className="text-[var(--ink-faint)]">None</span>
                    ) : (
                      <ul className="space-y-0.5">
                        {m.wallets.map((w) => (
                          <li key={w.address} title={w.address} className="font-mono text-[12px]">
                            {shortAddress(w.address)}
                            <span className="ml-1.5 font-sans text-[11px] text-[var(--ink-faint)]">
                              {w.isPrimary ? "primary" : "other"} · {w.origin}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className={`${TD_CLASS} whitespace-nowrap`}>{formatDate(m.joinedAt)}</td>
                  <td className={`${TD_CLASS} whitespace-nowrap text-[var(--ink-faint)]`}>
                    {m.lastLoginAt ? formatDate(m.lastLoginAt) : "Never"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} total={total} pageSize={PAGE_SIZE} hrefFor={(p) => hrefFor(p)} />
    </>
  );
}
