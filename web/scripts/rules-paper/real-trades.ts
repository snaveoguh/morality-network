/**
 * Rebuild the bot's round trips (flat → open → flat, per market) from the
 * fills.json and funding.json that PR 38's fetch.py saves. The files stay
 * outside git and nothing here prints a fill, an address or a balance.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Side } from "./engine";

interface Fill {
  coin: string; px: string; sz: string; side: "A" | "B"; time: number; startPosition: string;
  closedPnl: string; fee: string; tid: number; cloid?: string;
}

export interface RoundTrip {
  market: string;
  side: Side;
  openT: number;
  closeT: number;
  entryPrice: number;
  exitPrice: number;
  /** value of everything bought to open, at the average entry */
  notional: number;
  gross: number;
  fees: number;
  funding: number;
  net: number;
  /** the opening order carried the bot's order tag */
  tagged: boolean;
  entryFills: number;
}

export function loadRoundTrips(dir: string): { trips: RoundTrip[]; stillOpen: number } {
  const raw = JSON.parse(readFileSync(join(dir, "fills.json"), "utf8")) as Fill[];
  const funding = JSON.parse(readFileSync(join(dir, "funding.json"), "utf8")) as Array<{ time: number; delta: { coin: string; usdc: string } }>;

  const byCoin = new Map<string, Fill[]>();
  for (const f of raw.sort((a, b) => a.time - b.time || a.tid - b.tid)) byCoin.set(f.coin, [...(byCoin.get(f.coin) ?? []), f]);

  const trips: RoundTrip[] = [];
  let stillOpen = 0;
  for (const [coin, list] of byCoin) {
    // fills in the same millisecond: follow startPosition, as analyze.py does
    const fills: Fill[] = [];
    let at = 0;
    while (list.length) {
      const same = list.filter((f) => f.time === list[0].time);
      const f = same.reduce((a, b) => (Math.abs(Number(b.startPosition) - at) < Math.abs(Number(a.startPosition) - at) ? b : a));
      list.splice(list.indexOf(f), 1);
      fills.push(f);
      at = Number(f.startPosition) + (f.side === "B" ? 1 : -1) * Number(f.sz);
    }

    let cur: (RoundTrip & { inQty: number; outQty: number; outVal: number }) | null = null;
    for (const f of fills) {
      const dir = f.side === "B" ? 1 : -1;
      const start = Number(f.startPosition);
      const px = Number(f.px);
      let left = Number(f.sz);
      let fee = Number(f.fee);
      if (cur && Math.abs(start) > 1e-9 && Math.sign(start) !== dir) {
        const q = Math.min(left, Math.abs(start));
        const part = fee * (q / left);
        cur.outQty += q;
        cur.outVal += q * px;
        cur.gross += Number(f.closedPnl);
        cur.fees += part;
        fee -= part;
        left -= q;
        if (Math.abs(start) - q < 1e-9) {
          cur.closeT = f.time;
          trips.push(cur);
          cur = null;
        }
      }
      if (left > 1e-12) {
        cur ??= {
          market: coin, side: dir > 0 ? "long" : "short", openT: f.time, closeT: 0, entryPrice: 0, exitPrice: 0,
          notional: 0, gross: 0, fees: 0, funding: 0, net: 0, tagged: Boolean(f.cloid), entryFills: 0, inQty: 0, outQty: 0, outVal: 0,
        };
        cur.inQty += left;
        cur.notional += left * px;
        cur.fees += fee;
        cur.entryFills += 1;
      }
    }
    if (cur) stillOpen += 1;
    for (const x of trips.filter((y) => y.market === coin) as Array<RoundTrip & { inQty: number; outQty: number; outVal: number }>) {
      x.entryPrice = x.notional / x.inQty;
      x.exitPrice = x.outVal / x.outQty;
      x.funding = funding.filter((u) => u.delta.coin === coin && u.time >= x.openT && u.time <= x.closeT)
        .reduce((a, u) => a + Number(u.delta.usdc), 0);
      x.net = x.gross - x.fees + x.funding;
    }
  }
  return { trips: trips.sort((a, b) => a.openT - b.openT), stillOpen };
}
