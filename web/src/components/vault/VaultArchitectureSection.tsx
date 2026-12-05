/** Contract architecture breakdown + security model */

const CONTRACTS = [
  {
    name: "BaseCapitalVault",
    chain: "Base",
    role: "Core vault — accepts deposits, issues ERC-20 shares, manages capital sleeves",
    sleeve: "All",
    color: "var(--accent-red)",
  },
  {
    name: "MorphoReserveAllocator",
    chain: "Base",
    role: "Deposits idle WETH into Morpho ERC-4626 vault for yield on reserves",
    sleeve: "Reserve",
    color: "#1d4ed8",
  },
  {
    name: "BridgeRouter",
    chain: "Base",
    role: "Coordinates outbound/inbound cross-chain routes with state machine lifecycle",
    sleeve: "Bridge",
    color: "#b45309",
  },
  {
    name: "ExecutorAssetConverter",
    chain: "Base",
    role: "Converts WETH to bridge-compatible asset (and back) at admin-set rates",
    sleeve: "Bridge",
    color: "#b45309",
  },
  {
    name: "ExecutorBridgeAdapter",
    chain: "Base",
    role: "Wraps the actual cross-chain bridge transfer via executor EOA",
    sleeve: "Bridge",
    color: "#b45309",
  },
  {
    name: "ArbTransitEscrow",
    chain: "Arbitrum",
    role: "Holds assets in transit on Arbitrum between bridge arrival and strategy deployment",
    sleeve: "Bridge/Strategy",
    color: "#b45309",
  },
  {
    name: "HLStrategyManager",
    chain: "Arbitrum",
    role: "Releases assets from escrow to hot wallet for HyperLiquid perps trading",
    sleeve: "Strategy",
    color: "#b91c1c",
  },
  {
    name: "NavReporter",
    chain: "Base",
    role: "Pushes daily NAV updates to vault — reconciles strategy equity with share price",
    sleeve: "Accounting",
    color: "var(--ink)",
  },
  {
    name: "WithdrawalQueue",
    chain: "Base",
    role: "Manages queued withdrawal requests when liquid assets are insufficient",
    sleeve: "Withdrawals",
    color: "var(--ink)",
  },
  {
    name: "MoralityAgentVault",
    chain: "Base",
    role: "Simpler ETH-native vault (legacy) — direct balance-based accounting",
    sleeve: "Legacy",
    color: "var(--ink-faint)",
  },
];

const ROLES = [
  {
    role: "Owner",
    trust: "Full admin",
    description: "Can change all role addresses, set parameters, pause/unpause. Should be behind a timelock + multisig.",
  },
  {
    role: "Allocator",
    trust: "High",
    description: "Can move capital between vault sleeves (liquid, reserve, bridge, strategy). Pure bookkeeping — no direct token transfers.",
  },
  {
    role: "NAV Reporter",
    trust: "High",
    description: "Updates share price via daily NAV settlement. Bounded by maxNavDeltaBps (10% default) per report.",
  },
  {
    role: "Bridge Executor",
    trust: "High",
    description: "Controls all bridge route state transitions. No cross-chain proof verification — fully trusted oracle.",
  },
  {
    role: "Operator",
    trust: "Medium",
    description: "Initiates bridge routes and strategy deployments. Cannot directly move funds without executor.",
  },
  {
    role: "Strategy Hot Wallet",
    trust: "Critical",
    description: "EOA that holds funds on HyperLiquid. No smart contract enforcement for return. Must maintain ERC-20 approval.",
  },
];

const AUDIT_SUMMARY = {
  total: 52,
  critical: { found: 4, fixed: 4 },
  high: { found: 12, fixed: 12 },
  medium: { found: 18, fixed: 18 },
  low: { found: 14, fixed: 10 },
  info: { found: 4, fixed: 0 },
  criticalFixes: [
    "Cancelled withdrawals now have a cancel mechanism — shares are no longer permanently locked",
    "NAV reporter delta checks applied to all four accounting buckets, including first report",
    "All role setters now reject address(0) to prevent permanent disabling of functionality",
    "Tipping vault pattern redesigned — SOL now held in per-entity PDA with correct bookkeeping",
  ],
  highFixes: [
    "Reentrancy guards added to all vault contracts and tipping/prediction market",
    "rescueETH functions now track escrowed amounts, only rescue excess",
    "Pause checks added to all state-mutating instructions (ratings, comments, votes, AI scores)",
    "AI oracle cooldown (5 min) prevents score manipulation spam",
    "12 Anchor events added for full indexer parity with Solidity contracts",
  ],
  remainingRisks: [
    "Single-operator custody model — timelocks + multisig recommended before mainnet",
    "Cross-chain state is entirely off-chain — bridge executor is trusted oracle",
    "Strategy hot wallet has no forced-return mechanism — requires operational trust",
  ],
};

const SOLANA_PROGRAMS = [
  {
    name: "morality (Anchor)",
    chain: "Solana",
    status: "Devnet",
    modules: ["Registry", "Ratings", "Leaderboard", "Comments", "Tipping", "Voting"],
    description: "Single program with 6 instruction modules — entity registration, reputation scoring, AI oracle integration, SOL tipping with per-entity vault PDAs, and onchain governance.",
  },
];

export function VaultArchitectureSection() {
  return (
    <div className="space-y-4">
      {/* Capital Sleeves */}
      <section className="card card-pad">
        <h2 className="news-label mb-3 text-[22px] leading-tight text-[var(--ink)]">
          Capital Allocation Sleeves
        </h2>
        <p className="mb-4 font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
          The vault divides its total managed assets into four sleeves, each serving a distinct purpose.
          The allocator role manages the balance between sleeves based on market conditions and strategy needs.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Liquid", color: "text-[var(--ink)]", desc: "Immediately available for withdrawals. WETH held in vault contract." },
            { label: "Reserve", color: "text-[var(--ink)]", desc: "Earning yield in Morpho ERC-4626 vault. Redeemable for withdrawals." },
            { label: "Bridge", color: "text-[var(--ink)]", desc: "In transit between Base and Arbitrum. Tracked by BridgeRouter state machine." },
            { label: "Strategy", color: "text-[var(--ink)]", desc: "Deployed to HyperLiquid via hot wallet. Illiquid until strategy returns." },
          ].map((s) => (
            <div key={s.label} className="rounded-xl bg-[var(--paper-tint)] p-4">
              <div className={`mb-2 font-headline text-sm uppercase tracking-widest ${s.color}`}>
                {s.label}
              </div>
              <p className="font-body-serif text-xs leading-relaxed text-[var(--ink-light)]">
                {s.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Smart Contracts Table */}
      <section className="card card-pad">
        <h2 className="news-label mb-3 text-[22px] leading-tight text-[var(--ink)]">
          Smart Contracts
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th className="py-2 pr-4 font-mono text-[9px] uppercase tracking-widest text-[var(--ink-faint)]">Contract</th>
                <th className="py-2 pr-4 font-mono text-[9px] uppercase tracking-widest text-[var(--ink-faint)]">Chain</th>
                <th className="py-2 pr-4 font-mono text-[9px] uppercase tracking-widest text-[var(--ink-faint)]">Sleeve</th>
                <th className="py-2 font-mono text-[9px] uppercase tracking-widest text-[var(--ink-faint)]">Role</th>
              </tr>
            </thead>
            <tbody>
              {CONTRACTS.map((c) => (
                <tr key={c.name} className="transition-colors hover:bg-[var(--paper-tint)]">
                  <td className="py-2.5 pr-4">
                    <span className="font-mono text-xs font-bold text-[var(--ink)]">
                      {c.name}
                    </span>
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[10px] text-[var(--ink-faint)]">
                    {c.chain}
                  </td>
                  <td className="py-2.5 pr-4 font-mono text-[10px] text-[var(--ink-faint)]">
                    {c.sleeve}
                  </td>
                  <td className="py-2.5 font-body-serif text-xs text-[var(--ink-light)]">
                    {c.role}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Trust Model */}
      <section className="card card-pad">
        <h2 className="news-label mb-3 text-[22px] leading-tight text-[var(--ink)]">
          Trust Model &amp; Privileged Roles
        </h2>
        <p className="mb-4 font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
          The vault system relies on a hierarchy of privileged roles. Each role has specific powers
          bounded by onchain constraints. The contracts are custodial infrastructure &mdash; actual fund
          safety depends on the integrity of these key holders.
        </p>
        <div className="space-y-3">
          {ROLES.map((r) => (
            <div key={r.role} className="flex flex-wrap items-start gap-x-4 gap-y-1 @xl:flex-nowrap">
              <div className="flex w-32 shrink-0 items-center gap-2">
                <span className="font-mono text-xs font-bold text-[var(--ink)]">{r.role}</span>
              </div>
              <div className="shrink-0">
                <span
                  className={`inline-block font-mono text-[9px] uppercase tracking-wider ${
                    r.trust === "Critical" || r.trust === "Full admin"
                      ? "font-bold text-[var(--ink)]"
                      : r.trust === "High"
                        ? "text-[var(--ink)]"
                        : "text-[var(--ink-faint)]"
                  }`}
                >
                  {r.trust}
                </span>
              </div>
              <p className="font-body-serif text-xs leading-relaxed text-[var(--ink-light)]">
                {r.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Solana Programs */}
      <section className="card card-pad">
        <h2 className="news-label mb-3 text-[22px] leading-tight text-[var(--ink)]">
          Solana Programs
        </h2>
        <p className="mb-4 font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
          A dual-chain architecture mirrors core reputation and tipping functionality on Solana via Anchor.
          The Solana program underwent the same security audit process as the EVM contracts.
        </p>
        {SOLANA_PROGRAMS.map((p) => (
          <div key={p.name} className="rounded-xl bg-[var(--paper-tint)] p-4">
            <div className="mb-1 flex items-center gap-3">
              <span className="font-mono text-xs font-bold text-[var(--ink)]">{p.name}</span>
              <span className="font-mono text-[9px] uppercase tracking-wider text-[var(--ink-faint)]">
                {p.chain} &middot; {p.status}
              </span>
            </div>
            <p className="mb-3 font-body-serif text-xs leading-relaxed text-[var(--ink-light)]">
              {p.description}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {p.modules.map((m) => (
                <span key={m} className="rounded-full bg-[var(--surface)] px-2 py-0.5 font-mono text-[8px] uppercase tracking-wider text-[var(--ink-faint)]">
                  {m}
                </span>
              ))}
            </div>
          </div>
        ))}
      </section>

      {/* Audit Summary */}
      <section className="card card-pad">
        <h2 className="news-label mb-3 text-[22px] leading-tight text-[var(--ink)]">
          Security Audit &amp; Hardening
        </h2>
        <p className="mb-4 font-body-serif text-sm leading-relaxed text-[var(--ink-light)]">
          All EVM contracts and Solana programs underwent automated security analysis
          (22 March 2026; not a professional audit).{" "}
          {AUDIT_SUMMARY.total} findings were identified across both chains. All critical and high
          severity issues have been patched. Read the{" "}
          <a
            href="https://github.com/snaveoguh/morality-network/blob/main/contracts/SECURITY_AUDIT.md"
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            full report
          </a>
          .
        </p>

        <div className="mb-6 grid grid-cols-5 gap-2 text-center">
          {[
            { label: "Critical", found: AUDIT_SUMMARY.critical.found, fixed: AUDIT_SUMMARY.critical.fixed, color: "bg-[var(--ink)] text-[var(--paper)]" },
            { label: "High", found: AUDIT_SUMMARY.high.found, fixed: AUDIT_SUMMARY.high.fixed, color: "bg-[var(--ink)] text-[var(--paper)]" },
            { label: "Medium", found: AUDIT_SUMMARY.medium.found, fixed: AUDIT_SUMMARY.medium.fixed, color: "bg-[var(--paper-dark)] text-[var(--ink)]" },
            { label: "Low", found: AUDIT_SUMMARY.low.found, fixed: AUDIT_SUMMARY.low.fixed, color: "bg-[var(--paper-dark)] text-[var(--ink)]" },
            { label: "Info", found: AUDIT_SUMMARY.info.found, fixed: AUDIT_SUMMARY.info.fixed, color: "bg-[var(--paper-tint)] text-[var(--ink)]" },
          ].map((s) => (
            <div key={s.label} className={`${s.color} rounded-xl py-3`}>
              <div className="font-headline text-lg">{s.fixed}/{s.found}</div>
              <div className="font-mono text-[8px] uppercase tracking-widest">{s.label} fixed</div>
            </div>
          ))}
        </div>

        {/* Critical fixes */}
        <div className="mb-4 rounded-xl bg-[var(--paper-tint)] p-4">
          <div className="mb-2 font-mono text-[9px] uppercase tracking-widest text-[var(--ink)]">
            Critical Fixes Applied
          </div>
          <ul className="space-y-2">
            {AUDIT_SUMMARY.criticalFixes.map((fix, i) => (
              <li key={i} className="flex items-start gap-2 font-body-serif text-xs leading-relaxed text-[var(--ink-light)]">
                <span className="mt-0.5 font-mono text-[10px] text-[var(--ink)]">&#10003;</span>
                {fix}
              </li>
            ))}
          </ul>
        </div>

        {/* High fixes */}
        <div className="mb-4 p-4 bg-[var(--paper-tint)] rounded-xl">
          <div className="mb-2 font-mono text-[9px] uppercase tracking-widest text-[var(--ink-faint)]">
            High Severity Fixes
          </div>
          <ul className="space-y-2">
            {AUDIT_SUMMARY.highFixes.map((fix, i) => (
              <li key={i} className="flex items-start gap-2 font-body-serif text-xs leading-relaxed text-[var(--ink-light)]">
                <span className="mt-0.5 font-mono text-[10px] text-[var(--ink)]">&#10003;</span>
                {fix}
              </li>
            ))}
          </ul>
        </div>

        {/* Remaining risks */}
        <div className="p-4 bg-[var(--paper-tint)] rounded-xl">
          <div className="mb-2 font-mono text-[9px] uppercase tracking-widest text-[var(--ink-faint)]">
            Remaining Architectural Risks (Pre-Mainnet)
          </div>
          <ul className="space-y-2">
            {AUDIT_SUMMARY.remainingRisks.map((risk, i) => (
              <li key={i} className="flex items-start gap-2 font-body-serif text-xs leading-relaxed text-[var(--ink-light)]">
                <span className="mt-0.5 font-mono text-[10px] text-[var(--ink)]">&#9679;</span>
                {risk}
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-4 p-4 bg-[var(--paper-tint)] rounded-xl">
          <p className="font-body-serif text-xs italic leading-relaxed text-[var(--ink-faint)]">
            This was an automated static analysis, not a formal audit by a professional security firm.
            All critical and high findings have been patched. Before deploying contracts that manage real
            user funds, engage a reputable auditor (Trail of Bits, OpenZeppelin, Spearbit, etc.) for a
            manual review.
          </p>
        </div>
      </section>
    </div>
  );
}
