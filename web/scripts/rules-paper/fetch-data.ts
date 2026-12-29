/**
 * Download public Hyperliquid candles and funding for the trading-rules paper
 * test. Public info API only: no keys, no account, no orders.
 *
 *   npx jiti scripts/rules-paper/fetch-data.ts <data dir outside git>
 *
 * Hyperliquid serves only the latest 5,000 candles per interval, which is what
 * limits the test: 1m ≈ 3.5 days, 5m ≈ 17 days, 15m ≈ 52 days, 1h ≈ 208 days,
 * 4h ≈ 833 days. Files that already exist are kept, so a re-run resumes.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EXTRA_MARKETS, WATCH_MARKETS } from "./markets";

const API = "https://api.hyperliquid.xyz/info";
const INTERVALS: Array<[string, number]> = [
  ["4h", 14_400_000],
  ["1h", 3_600_000],
  ["15m", 900_000],
  ["5m", 300_000],
  ["1m", 60_000],
];
/** request weight per minute we allow ourselves (the public limit is 1,200) */
const WEIGHT_PER_MINUTE = 1_100;

const dir = process.argv[2];
if (!dir) throw new Error("usage: fetch-data.ts <data dir>");
mkdirSync(dir, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post<T>(body: object, weight: number): Promise<T> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(API, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    if (res?.ok) {
      const json = (await res.json()) as T;
      await sleep((weight / WEIGHT_PER_MINUTE) * 60_000);
      return json;
    }
    await sleep(10_000 * (attempt + 1));
  }
  throw new Error(`failed: ${JSON.stringify(body)}`);
}

const fileFor = (coin: string, kind: string) => join(dir, `${coin.replace(":", "_")}-${kind}.json`);

async function main() {
  // one fixed end time, so a resumed download still ends every series together
  const endFile = join(dir, "end.json");
  if (!existsSync(endFile)) writeFileSync(endFile, JSON.stringify(Date.now()));
  const end = JSON.parse(readFileSync(endFile, "utf8")) as number;

  const coins = [...WATCH_MARKETS, ...EXTRA_MARKETS];
  for (const [interval, ms] of INTERVALS) {
    for (const coin of coins) {
      const file = fileFor(coin, interval);
      if (existsSync(file)) continue;
      const raw = await post<Array<{ t: number; o: string; h: string; l: string; c: string; v: string }>>(
        { type: "candleSnapshot", req: { coin, interval, startTime: 0, endTime: end } },
        105,
      );
      // closed bars only: drop the one still forming at `end`
      const rows = raw
        .filter((k) => k.t + ms <= end)
        .map((k) => [k.t, Number(k.o), Number(k.h), Number(k.l), Number(k.c), Number(k.v)]);
      writeFileSync(file, JSON.stringify(rows));
      console.log(`${coin} ${interval}: ${rows.length}`);
    }
  }

  for (const coin of coins) {
    const file = fileFor(coin, "funding");
    if (existsSync(file)) continue;
    // markets off the watch list are only used in the replay on 1h bars or finer
    const longest = WATCH_MARKETS.includes(coin) ? "4h" : "1h";
    const bars = JSON.parse(readFileSync(fileFor(coin, longest), "utf8")) as number[][];
    let start = bars[0]?.[0] ?? end;
    const rows: Array<[number, number]> = [];
    while (start < end) {
      const page = await post<Array<{ time: number; fundingRate: string }>>(
        { type: "fundingHistory", coin, startTime: start, endTime: end },
        45,
      );
      if (page.length === 0) break;
      for (const p of page) rows.push([p.time, Number(p.fundingRate)]);
      start = page[page.length - 1].time + 1;
      if (page.length < 500) break;
    }
    writeFileSync(file, JSON.stringify(rows));
    console.log(`${coin} funding: ${rows.length}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
