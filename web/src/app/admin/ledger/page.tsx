import Link from "next/link";

import { AccessNotice } from "@/components/coop-admin/AccessNotice";
import { AdjustmentForm } from "@/components/coop-admin/AdjustmentForm";
import {
  EmptyState,
  PageHead,
  Pager,
  TABLE_CLASS,
  TD_CLASS,
  TH_CLASS,
  formatDateTime,
} from "@/components/coop-admin/Bits";
import { formatMo } from "@/lib/accounts";
import { COOP_BRAND, withCoopBrand } from "@/lib/brand";
import { getAdminAccess } from "@/lib/coop-admin/access";
import { PAGE_SIZE, getReasonTotals, listMovements } from "@/lib/coop-admin/queries";
import { canWrite, pageFrom } from "@/lib/coop-admin/rules";

export const dynamic = "force-dynamic";
export const metadata = { title: withCoopBrand("Ledger"), robots: { index: false, follow: false } };

type Search = Promise<Record<string, string | string[] | undefined>>;

function one(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim().slice(0, 80) ?? "";
}

/** Signed amount with ▲/▼ in one ink — no red/green meaning. */
function Delta({ value }: { value: string }) {
  const negative = value.trim().startsWith("-");
  return (
    <span className="numeral whitespace-nowrap">
      <span aria-hidden="true" className="mr-1 text-[10px]">{negative ? "▼" : "▲"}</span>
      <span className="sr-only">{negative ? "debit" : "credit"} </span>
      {formatMo(value.replace(/^-/, ""))}
    </span>
  );
}

export default async function LedgerPage({ searchParams }: { searchParams: Search }) {
  const access = await getAdminAccess();
  if (access.status !== "ok") return <AccessNotice access={access} />;

  const params = await searchParams;
  const rawAccount = one(params.account);
  const accountId = /^\d{1,19}$/.test(rawAccount) ? rawAccount : null;
  const rawReason = one(params.reason);
  const reason = /^[a-z0-9_:-]{1,64}$/i.test(rawReason) ? rawReason : null;
  const page = pageFrom(params.page);

  const [{ rows, total }, reasons] = await Promise.all([
    listMovements({ accountId, reason, page }),
    getReasonTotals(),
  ]);
  const sym = COOP_BRAND.tokenSymbol;

  const hrefFor = (p: number, r: string | null = reason) => {
    const qs = new URLSearchParams();
    if (accountId) qs.set("account", accountId);
    if (r) qs.set("reason", r);
    if (p > 1) qs.set("page", String(p));
    const str = qs.toString();
    return `/admin/ledger${str ? `?${str}` : ""}`;
  };

  return (
    <>
      <PageHead
        title="Ledger"
        dek={`Every ${sym} balance movement, newest first. The ledger is append-only: balances are the sum of these rows, and nothing here can be edited or deleted.`}
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0">
          <form className="mb-3 flex flex-wrap gap-2" action="/admin/ledger">
            <input
              name="account"
              defaultValue={accountId ?? ""}
              inputMode="numeric"
              placeholder="Filter by account ID"
              className="min-w-0 flex-1 rounded-full bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--ink)] shadow-[var(--shadow-1)] focus:shadow-[var(--shadow-2)] focus:outline-none"
            />
            {reason && <input type="hidden" name="reason" value={reason} />}
            <button className="ctl px-4 py-2 text-[13px]">Filter</button>
            {(accountId || reason) && (
              <Link href="/admin/ledger" className="ctl px-4 py-2 text-[13px]">
                Clear
              </Link>
            )}
          </form>

          {rows.length === 0 ? (
            <EmptyState>No movements match this filter.</EmptyState>
          ) : (
            <div className="card overflow-x-auto">
              <table className={TABLE_CLASS}>
                <thead>
                  <tr>
                    <th className={TH_CLASS}>When</th>
                    <th className={TH_CLASS}>Account</th>
                    <th className={`${TH_CLASS} text-right`}>{sym}</th>
                    <th className={TH_CLASS}>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m) => (
                    <tr key={m.id} className="even:bg-[var(--paper-tint)]">
                      <td className={`${TD_CLASS} whitespace-nowrap text-[12px] text-[var(--ink-faint)]`}>
                        {formatDateTime(m.createdAt)}
                        <span className="block">#{m.id}</span>
                      </td>
                      <td className={TD_CLASS}>
                        <Link href={`/admin/ledger?account=${m.accountId}`} className="hover:underline">
                          <span className="numeral">{m.accountId}</span>
                        </Link>
                        <span className="block break-all text-[12px] text-[var(--ink-faint)]">{m.email}</span>
                      </td>
                      <td className={`${TD_CLASS} text-right`}>
                        <Delta value={m.delta} />
                      </td>
                      <td className={TD_CLASS}>
                        <span className="font-mono text-[12px]">{m.reason}</span>
                        {m.adjustment && (
                          <span className="mt-1 block text-[12px] leading-snug text-[var(--ink-light)]">
                            “{m.adjustment.note}” by {m.adjustment.adminEmail}
                          </span>
                        )}
                        {m.ref && !m.adjustment && (
                          <span className="block break-all text-[11px] text-[var(--ink-faint)]">{m.ref}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 px-1 text-[12px] text-[var(--ink-faint)]">
            <span className="numeral text-[13px] text-[var(--ink)]">{total.toLocaleString("en-GB")}</span> movements
            {accountId ? ` for account ${accountId}` : ""}
            {reason ? ` with reason ${reason}` : ""}
          </p>
          <Pager page={page} total={total} pageSize={PAGE_SIZE} hrefFor={(p) => hrefFor(p)} />
        </div>

        <aside className="space-y-4">
          {canWrite(access.role) && access.via === "session" && (
            <AdjustmentForm defaultAccountId={accountId ?? undefined} tokenSymbol={sym} />
          )}
          {reasons.length > 0 && (
            <section className="card card-pad">
              <h2 className="news-label text-[17px] text-[var(--ink)]">By reason</h2>
              <ul className="mt-2 space-y-1.5 text-[13px]">
                {reasons.map((r) => (
                  <li key={r.reason} className="flex items-baseline justify-between gap-3">
                    <Link
                      href={hrefFor(1, r.reason === reason ? null : r.reason)}
                      className={`font-mono text-[12px] hover:underline ${r.reason === reason ? "underline" : ""}`}
                    >
                      {r.reason}
                    </Link>
                    <span className="text-[12px] text-[var(--ink-faint)]">
                      {r.entries.toLocaleString("en-GB")} · net <Delta value={r.net} />
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </>
  );
}
