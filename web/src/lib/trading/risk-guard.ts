/**
 * risk-guard.ts — the account kill switch.
 *
 * A halt blocks new entries only: exits, stops and close-all keep working. It
 * is stored in Postgres and lasts until an operator resumes. If the state or
 * the account cannot be read, entries are blocked for that cycle, because a
 * limit that cannot be checked is not a limit.
 */

import type { Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sendTraderAlert, type AlertSink } from "./alerts";
import { advanceNav, netExternalFlow, startNav, type EquityReading, type NavState } from "./equity-nav";
import { guardsOf } from "./guards";
import { createHlPort, type HlPort } from "./hl-port";
import { resolveHyperliquidAccountAddress } from "./hyperliquid";
import { postgresRiskStore, type HaltKind, type RiskState, type RiskStore } from "./risk-store";
import type { TraderExecutionConfig } from "./types";

/**
 * A larger gain within one cycle is usually a deposit the ledger does not list
 * yet. Taking it as profit would raise the peak and later read as a drawdown,
 * so it must still be unexplained on the next reading before it counts.
 */
const SUSPICIOUS_GAIN = 0.02;
const CONFIRM_DELAY_MS = 3_000;
const FIRST_FILL_LOOKBACK_MS = 24 * 60 * 60_000;

export type EntryGate = { allowed: true } | { allowed: false; reason: string };

export interface RiskGuardDeps {
  port: HlPort;
  store: RiskStore;
  alert: AlertSink;
  sleep?: (ms: number) => Promise<void>;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

export function traderAccountAddress(config: TraderExecutionConfig): Address {
  return resolveHyperliquidAccountAddress(config, privateKeyToAccount(config.privateKey).address as Address);
}

export function riskAccountKey(config: TraderExecutionConfig): string {
  return `${config.hyperliquid.isTestnet ? "testnet" : "mainnet"}:${traderAccountAddress(config).toLowerCase()}`;
}

function navOf(state: RiskState | null): NavState | null {
  if (!state || state.rebaseline) return null;
  const { nav, peakNav, dayStartNav, navDay, lastEquityUsd, checkpointMs } = state;
  if (nav === null || peakNav === null || dayStartNav === null || navDay === null) return null;
  if (lastEquityUsd === null || checkpointMs === null) return null;
  return { nav, peakNav, dayStartNav, navDay, lastEquityUsd, checkpointMs };
}

export class RiskGuard {
  readonly key: string;
  private readonly account: string;

  constructor(private readonly config: TraderExecutionConfig, private readonly deps: RiskGuardDeps) {
    this.key = riskAccountKey(config);
    this.account = traderAccountAddress(config);
  }

  /** Once per cycle: measure the account, halt on a breach, report whether entries are allowed. */
  async check(): Promise<EntryGate> {
    try {
      return await this.measure();
    } catch (error) {
      await this.deps.alert({
        kind: "halt",
        severity: "warning",
        title: "Loss limits could not be checked; no new entries",
        detail: message(error),
        dedupeKey: "risk-check-failed",
      });
      return { allowed: false, reason: `risk check failed: ${message(error)}` };
    }
  }

  /** Right before an order: has anyone halted trading since the cycle began? */
  async entryGate(): Promise<EntryGate> {
    try {
      const state = await this.deps.store.load(this.key);
      if (!state || state.nav === null) return { allowed: false, reason: "no equity baseline recorded yet" };
      return state.halted ? { allowed: false, reason: `halted (${state.haltKind})` } : { allowed: true };
    } catch (error) {
      return { allowed: false, reason: `halt state unreadable: ${message(error)}` };
    }
  }

  async loadBreaker(): Promise<{ pauseUntil: number | null; servedAt: number | null }> {
    const state = await this.deps.store.load(this.key);
    return { pauseUntil: state?.breakerPauseUntilMs ?? null, servedAt: state?.breakerServedAtMs ?? null };
  }

  async saveBreaker(pauseUntil: number | null, servedAt: number | null): Promise<void> {
    await this.deps.store.patch(this.key, { breakerPauseUntilMs: pauseUntil, breakerServedAtMs: servedAt });
  }

  /** Store new fills and alert on any liquidation among them. */
  async syncFills(): Promise<number> {
    const latest = await this.deps.store.latestFillMs(this.key);
    const fills = await this.deps.port.fillsSince(latest ?? Date.now() - FIRST_FILL_LOOKBACK_MS);
    const fresh = await this.deps.store.insertFills(this.key, fills);
    for (const symbol of new Set(fresh.filter((fill) => fill.liquidated).map((fill) => fill.symbol))) {
      await this.deps.alert({
        kind: "liquidation",
        severity: "critical",
        title: `${symbol} was liquidated`,
        detail: "Trading continues unless a loss limit was reached. Check leverage and stops before the next entry.",
      });
    }
    return fresh.length;
  }

  private async readEquity(checkpointMs: number | null): Promise<EquityReading> {
    const [account, spotUsdc] = await Promise.all([this.deps.port.readAccount(), this.deps.port.spotUsdc()]);
    if (account.failedDexes.length > 0) {
      // Leaving out a dex's collateral would look like a loss.
      throw new Error(`equity incomplete, unreadable: ${account.failedDexes.join(", ")}`);
    }
    let equityUsd = spotUsdc;
    for (const ledger of account.ledgers.values()) equityUsd += ledger.accountValueUsd;
    if (checkpointMs === null) return { equityUsd, netFlowUsd: 0, timeMs: account.time };

    const updates = await this.deps.port.ledgerUpdates(checkpointMs + 1, account.time);
    const { netUsd, unknown } = netExternalFlow(updates, this.account);
    if (unknown.length > 0) {
      await this.deps.alert({
        kind: "halt",
        severity: "warning",
        title: `Unknown account transfer type: ${unknown.join(", ")}`,
        detail: "It was counted as profit or loss. Add it to netExternalFlow.",
      });
    }
    return { equityUsd, netFlowUsd: netUsd, timeMs: account.time };
  }

  private async measure(): Promise<EntryGate> {
    const { store, alert } = this.deps;
    const guards = guardsOf(this.config);
    const state = await store.load(this.key);
    const previous = navOf(state);
    const gate: EntryGate = state?.halted
      ? { allowed: false, reason: `halted (${state.haltKind}): ${state.haltReason ?? ""}` }
      : { allowed: true };

    if (!previous) {
      const reading = await this.readEquity(null);
      if (!(reading.equityUsd > 0)) throw new Error("account has no equity to measure");
      await store.patch(this.key, { ...startNav(reading), rebaseline: false, pendingGain: false });
      return gate;
    }

    const evaluate = async () => advanceNav(previous, await this.readEquity(previous.checkpointMs));
    const breachOf = (result: ReturnType<typeof advanceNav>): { kind: HaltKind; reason: string } | null => {
      if (result.dailyLossPct >= guards.dailyLossLimitPct) {
        return { kind: "daily-loss", reason: `down ${percent(result.dailyLossPct)} today, limit ${percent(guards.dailyLossLimitPct)}` };
      }
      if (result.drawdownPct >= guards.maxDrawdownPct) {
        return { kind: "drawdown", reason: `down ${percent(result.drawdownPct)} from the peak, limit ${percent(guards.maxDrawdownPct)}` };
      }
      return null;
    };

    let result = await evaluate();
    if (result.returnPct > SUSPICIOUS_GAIN && !state!.pendingGain) {
      await store.patch(this.key, { pendingGain: true });
      return gate;
    }
    let breach = breachOf(result);
    if (breach && !state!.halted) {
      // A withdrawal can leave equity a moment before the ledger lists it.
      await (this.deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(CONFIRM_DELAY_MS);
      result = await evaluate();
      breach = breachOf(result);
    }

    if (breach && !state!.halted) {
      // Halt first: if the second write fails, the halt is what must survive.
      await store.patch(this.key, {
        halted: true,
        haltKind: breach.kind,
        haltReason: breach.reason,
        haltedAt: new Date(),
      });
    }
    await store.patch(this.key, { ...result.next, pendingGain: false });

    if (breach && !state!.halted) {
      await alert({
        kind: "halt",
        severity: "critical",
        title: `Trading halted: ${breach.reason}`,
        detail: "No new entries until an operator resumes. Open positions keep their stops and exits.",
      });
      return { allowed: false, reason: `halted (${breach.kind}): ${breach.reason}` };
    }
    return gate;
  }
}

export function createRiskGuard(config: TraderExecutionConfig, deps: Partial<RiskGuardDeps> = {}): RiskGuard {
  return new RiskGuard(config, {
    port: deps.port ?? createHlPort(config),
    store: deps.store ?? postgresRiskStore,
    alert: deps.alert ?? sendTraderAlert,
    sleep: deps.sleep,
  });
}
