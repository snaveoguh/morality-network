// The play-money notice shown on every Claim Ledger market page.

export function DevnetNotice() {
  return (
    <div className="border-2 border-[var(--ink)] px-4 py-3">
      <p className="font-mono text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--ink)]">
        Devnet &middot; play money
      </p>
      <p className="mt-1 font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
        These markets run on Solana&rsquo;s test network with mock USDC from a
        free faucet. The tokens have no value and nothing here can be cashed
        out. No real money is involved.
      </p>
    </div>
  );
}
