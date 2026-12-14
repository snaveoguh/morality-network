/**
 * Real Hyperliquid positions from a sample of large, active accounts,
 * aggregated per coin. Pure: raw clearinghouse states in, summaries out.
 * The fetching and storage live in `liq-position-sample-data.ts`.
 *
 * Why: the liquidation map assumes a leverage mix and isolated margin. This
 * checks both against what real accounts hold. The sample is biased toward
 * large, active accounts, which is the right bias for a cascade map (large
 * positions are the fuel) but means it is not the whole book: coverage
 * (sampled notional ÷ open interest) is reported with every figure.
 *
 * Two kinds of leverage are reported, because they differ under cross margin:
 *  - setting: the `leverage.value` a trader chose for the coin. For isolated
 *    positions this is the real leverage; for cross it only sets the initial
 *    margin and says little about when the position liquidates.
 *  - account: total position notional ÷ account value, the leverage that
 *    actually decides a cross account's liquidation.
 *
 * Liquidation prices are Hyperliquid's own (`liquidationPx`). For isolated
 * positions they are exact. For cross they assume every other position in
 * the account stays put, so they are indicative. Null means no price move in
 * this coin alone liquidates the account.
 */

export interface RawPosition {
  coin: string;
  szi: string;
  leverage: { type: "cross" | "isolated"; value: number };
  entryPx: string | null;
  positionValue: string;
  liquidationPx: string | null;
}

export interface RawClearinghouseState {
  marginSummary: { accountValue: string; totalNtlPos: string };
  assetPositions: Array<{ position: RawPosition }>;
}

/** One account on one dex; the same address can appear once per dex. */
export interface SampledAccount {
  address: string;
  state: RawClearinghouseState;
}

/** Notional-weighted distribution over fixed leverage bins. */
export interface LeverageBin {
  /** Inclusive lower edge. */
  from: number;
  /** Exclusive upper edge; Infinity for the last bin. */
  to: number;
  share: number;
}

export interface ObservedLiq {
  price: number;
  usd: number;
  side: "long" | "short";
  margin: "cross" | "isolated";
}

export interface CoinSample {
  coin: string;
  accounts: number;
  positions: number;
  longUsd: number;
  shortUsd: number;
  /** Share of sampled notional on cross margin. */
  crossShare: number;
  /** Notional-weighted leverage settings. */
  settingMix: LeverageBin[];
  /** Notional-weighted account leverage (cross positions only). */
  accountLeverageMix: LeverageBin[];
  /** Notional-weighted median of the above. */
  medianSetting: number | null;
  medianAccountLeverage: number | null;
  /** Each position's exchange liquidation price; null ones are counted apart. */
  liquidations: ObservedLiq[];
  noLiqPriceUsd: number;
}

export interface PositionSample {
  sampledAt: number;
  /** How accounts were picked, for the page. */
  method: string;
  accountsQueried: number;
  accountsWithPositions: number;
  failed: number;
  coins: Record<string, CoinSample>;
}

export const LEVERAGE_BINS: ReadonlyArray<[number, number]> = [
  [0, 2],
  [2, 5],
  [5, 10],
  [10, 20],
  [20, 40],
  [40, Infinity],
];

function binShares(rows: Array<[number, number]>): LeverageBin[] {
  const total = rows.reduce((s, [, usd]) => s + usd, 0);
  return LEVERAGE_BINS.map(([from, to]) => {
    const usd = rows.filter(([lev]) => lev >= from && lev < to).reduce((s, [, u]) => s + u, 0);
    return { from, to, share: total > 0 ? usd / total : 0 };
  });
}

/** Notional-weighted median of (value, weight) pairs. */
export function weightedMedian(rows: Array<[number, number]>): number | null {
  const sorted = rows.filter(([v, w]) => Number.isFinite(v) && w > 0).sort((a, b) => a[0] - b[0]);
  const total = sorted.reduce((s, [, w]) => s + w, 0);
  if (total <= 0) return null;
  let acc = 0;
  for (const [v, w] of sorted) {
    acc += w;
    if (acc >= total / 2) return v;
  }
  return sorted[sorted.length - 1][0];
}

/** "xyz:NVDA" stays as is; HL reports builder-dex coins with their prefix. */
export function aggregateSample(
  accounts: SampledAccount[],
  meta: { sampledAt: number; method: string; accountsQueried: number; failed: number },
): PositionSample {
  type Acc = {
    accounts: Set<string>;
    positions: number;
    longUsd: number;
    shortUsd: number;
    crossUsd: number;
    settings: Array<[number, number]>;
    accountLev: Array<[number, number]>;
    liquidations: ObservedLiq[];
    noLiqPriceUsd: number;
  };
  const by = new Map<string, Acc>();
  const withPositions = new Set<string>();

  for (const { address, state } of accounts) {
    const positions = state.assetPositions ?? [];
    if (positions.length === 0) continue;
    withPositions.add(address);
    const accountValue = Number(state.marginSummary?.accountValue);
    const totalNtl = Number(state.marginSummary?.totalNtlPos);
    const accountLev = accountValue > 0 && totalNtl > 0 ? totalNtl / accountValue : null;

    for (const { position: p } of positions) {
      const size = Number(p.szi);
      const usd = Number(p.positionValue);
      if (!(usd > 0) || !Number.isFinite(size) || size === 0) continue;
      const side = size > 0 ? "long" : "short";
      const margin = p.leverage?.type === "isolated" ? "isolated" : "cross";
      const a =
        by.get(p.coin) ??
        ({
          accounts: new Set(),
          positions: 0,
          longUsd: 0,
          shortUsd: 0,
          crossUsd: 0,
          settings: [],
          accountLev: [],
          liquidations: [],
          noLiqPriceUsd: 0,
        } satisfies Acc);
      a.accounts.add(address);
      a.positions += 1;
      if (side === "long") a.longUsd += usd;
      else a.shortUsd += usd;
      if (margin === "cross") {
        a.crossUsd += usd;
        if (accountLev !== null) a.accountLev.push([accountLev, usd]);
      }
      if (Number.isFinite(p.leverage?.value)) a.settings.push([p.leverage.value, usd]);
      const liq = p.liquidationPx === null ? NaN : Number(p.liquidationPx);
      if (liq > 0 && Number.isFinite(liq)) a.liquidations.push({ price: liq, usd, side, margin });
      else a.noLiqPriceUsd += usd;
      by.set(p.coin, a);
    }
  }

  const coins: Record<string, CoinSample> = {};
  for (const [coin, a] of by) {
    const total = a.longUsd + a.shortUsd;
    coins[coin] = {
      coin,
      accounts: a.accounts.size,
      positions: a.positions,
      longUsd: a.longUsd,
      shortUsd: a.shortUsd,
      crossShare: total > 0 ? a.crossUsd / total : 0,
      settingMix: binShares(a.settings),
      accountLeverageMix: binShares(a.accountLev),
      medianSetting: weightedMedian(a.settings),
      medianAccountLeverage: weightedMedian(a.accountLev),
      liquidations: a.liquidations.sort((x, y) => x.price - y.price),
      noLiqPriceUsd: a.noLiqPriceUsd,
    };
  }

  return {
    sampledAt: meta.sampledAt,
    method: meta.method,
    accountsQueried: meta.accountsQueried,
    accountsWithPositions: withPositions.size,
    failed: meta.failed,
    coins,
  };
}

export interface ObservedVsModel {
  coin: string;
  /** Sampled notional ÷ (2 × OI notional): share of the whole book seen. */
  coverage: number;
  crossShare: number;
  medianSetting: number | null;
  medianAccountLeverage: number | null;
  settingMix: LeverageBin[];
  accountLeverageMix: LeverageBin[];
  /** Observed liquidation notional within ±rangePct of price, per side. */
  inRange: { longUsd: number; shortUsd: number };
  /** Same, scaled up by 1 / coverage so it compares with the model's OI-sized map. */
  inRangeScaled: { longUsd: number; shortUsd: number };
  /** Biggest observed liquidation cluster per side within range (bucket-width windows). */
  topClusters: Array<{ side: "long" | "short"; lo: number; hi: number; usd: number }>;
  noLiqPriceShare: number;
  accounts: number;
}

/**
 * Put a coin's sample beside the model: same price range and bucket step,
 * so clusters line up. Returns null when the sample holds nothing for the coin.
 */
export function compareWithModel(
  sample: CoinSample | undefined,
  model: { price: number; oiUsd: number; bucketSize: number },
  rangePct = 0.12,
): ObservedVsModel | null {
  if (!sample || sample.longUsd + sample.shortUsd <= 0) return null;
  const { price, oiUsd, bucketSize } = model;
  const lo = price * (1 - rangePct);
  const hi = price * (1 + rangePct);
  const total = sample.longUsd + sample.shortUsd;
  const coverage = oiUsd > 0 ? total / (2 * oiUsd) : 0;

  const inRange = { longUsd: 0, shortUsd: 0 };
  const buckets = new Map<string, number>();
  for (const l of sample.liquidations) {
    if (l.price < lo || l.price > hi) continue;
    // Longs liquidate below price, shorts above; anything else is a stale
    // or hedged reading and is left out of the clusters.
    if (l.side === "long" && l.price >= price) continue;
    if (l.side === "short" && l.price <= price) continue;
    if (l.side === "long") inRange.longUsd += l.usd;
    else inRange.shortUsd += l.usd;
    const key = `${l.side}:${Math.floor(l.price / bucketSize)}`;
    buckets.set(key, (buckets.get(key) ?? 0) + l.usd);
  }

  const topClusters: ObservedVsModel["topClusters"] = [];
  for (const side of ["short", "long"] as const) {
    let best: { index: number; usd: number } | null = null;
    for (const key of buckets.keys()) {
      const [s, i] = key.split(":");
      if (s !== side) continue;
      const index = Number(i);
      // Two adjacent buckets, like findClusters; check the window starting
      // one below too, so a cluster straddling an edge is not split.
      for (const start of [index - 1, index]) {
        const pair = (buckets.get(`${side}:${start}`) ?? 0) + (buckets.get(`${side}:${start + 1}`) ?? 0);
        if (!best || pair > best.usd) best = { index: start, usd: pair };
      }
    }
    if (best) {
      topClusters.push({
        side,
        lo: Number((best.index * bucketSize).toPrecision(12)),
        hi: Number(((best.index + 2) * bucketSize).toPrecision(12)),
        usd: best.usd,
      });
    }
  }

  const scale = coverage > 0 ? 1 / coverage : 0;
  return {
    coin: sample.coin,
    coverage,
    crossShare: sample.crossShare,
    medianSetting: sample.medianSetting,
    medianAccountLeverage: sample.medianAccountLeverage,
    settingMix: sample.settingMix,
    accountLeverageMix: sample.accountLeverageMix,
    inRange,
    inRangeScaled: { longUsd: inRange.longUsd * scale, shortUsd: inRange.shortUsd * scale },
    topClusters,
    noLiqPriceShare: total > 0 ? sample.noLiqPriceUsd / total : 0,
    accounts: sample.accounts,
  };
}

/** Pick accounts from the public leaderboard: most active by weekly volume. */
export function pickAccounts(
  rows: Array<{ ethAddress: string; windowPerformances: Array<[string, { vlm: string }]> }>,
  count: number,
): string[] {
  const vlm = (r: (typeof rows)[number]) =>
    Number(r.windowPerformances.find(([w]) => w === "week")?.[1]?.vlm ?? 0);
  return [...rows]
    .filter((r) => /^0x[0-9a-fA-F]{40}$/.test(r.ethAddress))
    .sort((a, b) => vlm(b) - vlm(a))
    .slice(0, count)
    .map((r) => r.ethAddress.toLowerCase());
}
