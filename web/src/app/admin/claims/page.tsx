import { AccessNotice } from "@/components/coop-admin/AccessNotice";
import { EmptyState, PageHead, Stat, TABLE_CLASS, TD_CLASS, TH_CLASS, formatDate } from "@/components/coop-admin/Bits";
import { formatMo } from "@/lib/accounts";
import { COOP_BRAND, withCoopBrand } from "@/lib/brand";
import { getAdminAccess } from "@/lib/coop-admin/access";
import { getClaimReadiness } from "@/lib/coop-admin/queries";
import { weiToToken } from "@/lib/coop-admin/rules";

export const dynamic = "force-dynamic";
export const metadata = { title: withCoopBrand("Claims"), robots: { index: false, follow: false } };

export default async function ClaimsPage() {
  const access = await getAdminAccess();
  if (access.status !== "ok") return <AccessNotice access={access} />;

  const { readiness, epochs, epochsAvailable } = await getClaimReadiness();
  const sym = COOP_BRAND.tokenSymbol;
  const n = (v: number) => v.toLocaleString("en-GB");

  return (
    <>
      <PageHead
        title="Claim readiness"
        dek={`A claim pays an account's ${sym} balance to its primary linked wallet. Accounts without one are left out of a snapshot until they link a wallet.`}
      />

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={`Accounts holding ${sym}`} value={n(readiness.funded)} />
        <Stat label="With a primary wallet" value={n(readiness.fundedWithPrimary)} note={`${readiness.readyPct}% could claim today`} />
        <Stat label="Wallet linked, none primary" value={n(readiness.fundedWithWalletNoPrimary)} note="Need to pick a primary wallet" />
        <Stat label="No wallet linked" value={n(readiness.fundedWithoutWallet)} note="Need to link a wallet first" />
      </dl>

      {readiness.funded > 0 && (
        <div className="card card-pad mt-3">
          <p className="text-[12px] text-[var(--ink-faint)]">Funded accounts by wallet status</p>
          <div
            className="mt-2 flex h-3 overflow-hidden rounded-full bg-[var(--skel)]"
            role="img"
            aria-label={`${readiness.fundedWithPrimary} ready, ${readiness.fundedWithWalletNoPrimary} need a primary wallet, ${readiness.fundedWithoutWallet} have no wallet`}
          >
            <span className="bg-[var(--ink)]" style={{ width: `${(readiness.fundedWithPrimary / readiness.funded) * 100}%` }} />
            <span className="bg-[var(--ink-faint)]" style={{ width: `${(readiness.fundedWithWalletNoPrimary / readiness.funded) * 100}%` }} />
          </div>
          <p className="mt-2 text-[12px] text-[var(--ink-faint)]">Dark: ready · mid: wallet but no primary · light: no wallet</p>
        </div>
      )}

      <h2 className="news-label mb-3 mt-8 px-1 text-[22px] text-[var(--ink)]">Epochs</h2>
      {!epochsAvailable ? (
        <EmptyState>The claim tables are not on this database yet (migration 012).</EmptyState>
      ) : epochs.length === 0 ? (
        <EmptyState>No claim epoch has been published yet.</EmptyState>
      ) : (
        <div className="card overflow-x-auto">
          <table className={TABLE_CLASS}>
            <thead>
              <tr>
                <th className={TH_CLASS}>Epoch</th>
                <th className={TH_CLASS}>Snapshot</th>
                <th className={`${TH_CLASS} text-right`}>Leaves</th>
                <th className={`${TH_CLASS} text-right`}>{sym} in snapshot</th>
                <th className={`${TH_CLASS} text-right`}>Claimed</th>
                <th className={`${TH_CLASS} text-right`}>Wallet changed since</th>
                <th className={TH_CLASS}>Root</th>
              </tr>
            </thead>
            <tbody>
              {epochs.map((e) => (
                <tr key={e.epoch} className="even:bg-[var(--paper-tint)]">
                  <td className={`${TD_CLASS} numeral`}>{e.epoch}</td>
                  <td className={`${TD_CLASS} whitespace-nowrap`}>{formatDate(e.createdAt)}</td>
                  <td className={`${TD_CLASS} numeral text-right`}>{n(e.leafCount)}</td>
                  <td className={`${TD_CLASS} numeral text-right`}>{formatMo(weiToToken(e.totalWei))}</td>
                  <td className={`${TD_CLASS} text-right`}>
                    <span className="numeral">{n(e.claimedCount)}</span>
                    <span className="block text-[11px] text-[var(--ink-faint)]">{formatMo(weiToToken(e.claimedWei))} {sym}</span>
                  </td>
                  <td className={`${TD_CLASS} numeral text-right`}>{n(e.staleAddressCount)}</td>
                  <td className={`${TD_CLASS} font-mono text-[11px]`} title={e.root}>
                    {e.root.slice(0, 10)}…{e.root.slice(-6)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details className="card card-pad mt-3 text-[13px] leading-relaxed text-[var(--ink-light)]">
        <summary className="cursor-pointer text-[var(--ink)]">How epochs work</summary>
        <p className="mt-2">
          Each epoch freezes every funded account&apos;s balance against its primary wallet at that moment and publishes one
          Merkle root. When a claim is seen onchain, a matching debit is added to the ledger so nothing is counted twice.
          A new epoch snapshots live balances, so the previous root must be retired in the same batch that publishes the
          new one. &ldquo;Wallet changed since&rdquo; counts unclaimed leaves whose address is no longer the account&apos;s
          primary wallet; those members would need the next epoch.
        </p>
      </details>
    </>
  );
}
