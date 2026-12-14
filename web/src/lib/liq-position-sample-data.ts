import "server-only";

import {
  aggregateSample,
  pickAccounts,
  type PositionSample,
  type RawClearinghouseState,
  type SampledAccount,
} from "@/lib/liq-position-sample";

/**
 * Samples real positions from Hyperliquid's most active accounts and keeps
 * the aggregate in Redis. Run by /api/cron/liq-sample (every 2 hours), never
 * on a page request: one run makes ~400 info calls, paced well under
 * Hyperliquid's per-IP limit because the trading bot shares this IP.
 *
 * Sources (public, no key): the stats leaderboard for account selection,
 * `clearinghouseState` per account on the main dex and on `xyz` (stocks).
 */

const HL_INFO = "https://api.hyperliquid.xyz/info";
const LEADERBOARD = "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard";
const DEXES = [undefined, "xyz"] as const;

export const SAMPLE_ACCOUNTS = 200;
/** clearinghouseState weighs 2 of Hyperliquid's 1,200/min; 4 calls/s ≈ 480/min. */
const CALLS_PER_SECOND = 4;
const WORKERS = 2;

const REDIS_KEY = "pooter:liq-sample:latest";
const REDIS_TTL_S = 12 * 3600;
const READ_CACHE_MS = 5 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function clearinghouseState(user: string, dex?: string): Promise<RawClearinghouseState> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(HL_INFO, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "clearinghouseState", user, ...(dex ? { dex } : {}) }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (res.ok) return (await res.json()) as RawClearinghouseState;
    // Back off on rate limits and server errors; give up after three tries.
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await sleep(2_000 * 2 ** attempt + Math.random() * 500);
      continue;
    }
    throw new Error(`clearinghouseState ${res.status}`);
  }
}

/** One sampling run. Throws only if the leaderboard itself is unreachable. */
export async function runPositionSample(count = SAMPLE_ACCOUNTS): Promise<PositionSample> {
  const res = await fetch(LEADERBOARD, { signal: AbortSignal.timeout(30_000), cache: "no-store" });
  if (!res.ok) throw new Error(`leaderboard ${res.status}`);
  const { leaderboardRows } = (await res.json()) as {
    leaderboardRows: Parameters<typeof pickAccounts>[0];
  };
  const addresses = pickAccounts(leaderboardRows, count);

  const jobs = addresses.flatMap((address) => DEXES.map((dex) => ({ address, dex })));
  // One entry per (account, dex): builder dexes hold separate collateral,
  // so an xyz position's account leverage uses the xyz account value.
  const accounts: SampledAccount[] = [];
  let failed = 0;
  let next = 0;
  const gapMs = (1000 * WORKERS) / CALLS_PER_SECOND;

  await Promise.all(
    Array.from({ length: WORKERS }, async () => {
      while (next < jobs.length) {
        const { address, dex } = jobs[next++];
        const started = Date.now();
        try {
          accounts.push({ address, state: await clearinghouseState(address, dex) });
        } catch {
          failed += 1;
        }
        await sleep(Math.max(0, gapMs - (Date.now() - started)));
      }
    }),
  );

  return aggregateSample(accounts, {
    sampledAt: Date.now(),
    method: `The ${count} accounts with the most trading volume in the past week on Hyperliquid's public leaderboard`,
    accountsQueried: addresses.length,
    failed,
  });
}

function redisConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

/** Round floats so the stored JSON stays small (thousands of positions). */
function compact(sample: PositionSample): PositionSample {
  const r = (x: number) => Number(x.toPrecision(6));
  const coins: PositionSample["coins"] = {};
  for (const [k, c] of Object.entries(sample.coins)) {
    coins[k] = {
      ...c,
      longUsd: Math.round(c.longUsd),
      shortUsd: Math.round(c.shortUsd),
      noLiqPriceUsd: Math.round(c.noLiqPriceUsd),
      liquidations: c.liquidations.map((l) => ({ ...l, price: r(l.price), usd: Math.round(l.usd) })),
    };
  }
  return { ...sample, coins };
}

export async function storePositionSample(sample: PositionSample): Promise<boolean> {
  const redis = redisConfig();
  if (!redis) return false;
  const res = await fetch(`${redis.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${redis.token}`, "content-type": "application/json" },
    body: JSON.stringify([["SET", REDIS_KEY, JSON.stringify(compact(sample)), "EX", String(REDIS_TTL_S)]]),
    cache: "no-store",
  });
  return res.ok;
}

let readCache: { at: number; sample: PositionSample | null } | null = null;

/** Latest stored sample, or null. Never throws. */
export async function getLatestPositionSample(): Promise<PositionSample | null> {
  if (readCache && Date.now() - readCache.at < READ_CACHE_MS) return readCache.sample;
  const redis = redisConfig();
  if (!redis) return null;
  try {
    const res = await fetch(`${redis.url}/get/${REDIS_KEY}`, {
      headers: { Authorization: `Bearer ${redis.token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { result?: string | null };
    const sample = body.result ? (JSON.parse(body.result) as PositionSample) : null;
    readCache = { at: Date.now(), sample };
    return sample;
  } catch {
    return null;
  }
}
