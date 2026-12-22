/**
 * equity-nav.ts — profit and loss that deposits and withdrawals cannot fake.
 *
 * Equity alone cannot drive a loss limit: a withdrawal looks like a loss and a
 * deposit hides one. The state keeps an index (`nav`, like a fund's unit
 * price) that starts at 1 and moves only by equity change minus external
 * flows. Daily loss and drawdown are measured on that index.
 */

export interface NavState {
  nav: number;
  peakNav: number;
  dayStartNav: number;
  /** UTC day, YYYY-MM-DD. */
  navDay: string;
  lastEquityUsd: number;
  /** Exchange time of lastEquityUsd; flows after it are not counted yet. */
  checkpointMs: number;
}

export interface EquityReading {
  equityUsd: number;
  /** Net external flow since the checkpoint: deposits positive. */
  netFlowUsd: number;
  timeMs: number;
}

export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function startNav(reading: Pick<EquityReading, "equityUsd" | "timeMs">): NavState {
  return {
    nav: 1,
    peakNav: 1,
    dayStartNav: 1,
    navDay: utcDay(reading.timeMs),
    lastEquityUsd: reading.equityUsd,
    checkpointMs: reading.timeMs,
  };
}

export function advanceNav(
  state: NavState,
  reading: EquityReading,
): { next: NavState; returnPct: number; dailyLossPct: number; drawdownPct: number } {
  const pnl = reading.equityUsd - state.lastEquityUsd - reading.netFlowUsd;
  // Money that arrived during the interval was available to lose as well.
  const base = state.lastEquityUsd + Math.max(0, reading.netFlowUsd);
  const returnPct = base > 0 ? Math.max(-1, pnl / base) : 0;
  const nav = state.nav * (1 + returnPct);

  const navDay = utcDay(reading.timeMs);
  // The new day starts from the last reading of the old one, so a loss made
  // across midnight or while the worker was down still counts.
  const dayStartNav = navDay === state.navDay ? state.dayStartNav : state.nav;
  const peakNav = Math.max(state.peakNav, nav);
  const lossFrom = (start: number) => (start > 0 ? Math.max(0, 1 - nav / start) : 1);
  return {
    next: { nav, peakNav, dayStartNav, navDay, lastEquityUsd: reading.equityUsd, checkpointMs: reading.timeMs },
    returnPct,
    dailyLossPct: lossFrom(dayStartNav),
    drawdownPct: lossFrom(peakNav),
  };
}

export interface LedgerUpdate {
  time: number;
  delta: { type: string } & Record<string, unknown>;
}

const amount = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Net USDC that entered (+) or left (−) the account, which is everything we
 * count as equity: perp, builder dexes and spot USDC. Moves between those are
 * neutral. `unknown` lists update types this does not understand.
 */
export function netExternalFlow(updates: LedgerUpdate[], account: string): { netUsd: number; unknown: string[] } {
  const self = account.toLowerCase();
  const unknown = new Set<string>();
  let netUsd = 0;

  const transfer = (delta: LedgerUpdate["delta"], value: number, fee: number) => {
    const from = String(delta.user ?? "").toLowerCase() === self;
    const to = String(delta.destination ?? "").toLowerCase() === self;
    if (from && !to) netUsd -= value + fee;
    else if (to && !from) netUsd += value;
  };

  for (const { delta } of updates) {
    switch (delta.type) {
      case "deposit":
        netUsd += amount(delta.usdc);
        break;
      case "withdraw":
        netUsd -= amount(delta.usdc) + amount(delta.fee);
        break;
      case "internalTransfer":
        transfer(delta, amount(delta.usdc), amount(delta.fee));
        break;
      case "subAccountTransfer":
        transfer(delta, amount(delta.usdc), 0);
        break;
      case "spotTransfer":
      case "send":
        if (String(delta.token).split(":")[0] === "USDC") {
          transfer(delta, amount(delta.amount), delta.feeToken === "USDC" ? amount(delta.fee) : 0);
        }
        break;
      case "vaultCreate":
      case "vaultDeposit":
        netUsd -= amount(delta.usdc) + amount(delta.fee);
        break;
      case "vaultDistribution":
        netUsd += amount(delta.usdc);
        break;
      case "vaultWithdraw":
        netUsd += amount(delta.netWithdrawnUsd);
        break;
      case "rewardsClaim":
        if (delta.token === "USDC") netUsd += amount(delta.amount);
        break;
      case "liquidation": // a real loss
      case "accountClassTransfer": // spot ↔ perp
      case "cStakingTransfer": // HYPE, not part of equity
      case "spotGenesis":
      case "deployGasAuction":
        break;
      default:
        unknown.add(delta.type);
    }
  }
  return { netUsd, unknown: [...unknown] };
}
