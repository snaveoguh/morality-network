#!/usr/bin/env python3
"""
Read-only performance analysis of the pooter.world Hyperliquid perps trader.

Public data only: Hyperliquid's info API (no auth) and pooter.world's public
/api/trading/metrics-v2 telemetry. No keys, no orders, no writes anywhere but
the output directory.

Hyperliquid fills are the PnL authority (closedPnl, fee). The site's closed
rows are used only to attach signal_source / exit_reason to round trips.

Accounts:
  - archived trader account 0x3850…764d (traded 2026-07-20 .. 2026-10-22)
  - live account: whatever master account the trade-only agent key
    0xAbf6…f4aa signs for (GRAPEVINE node 93), resolved via `userRole`.

Usage:
  python3 web/scripts/analysis/trader-performance.py [--out DIR] [--cache DIR] [--offline]

  --cache DIR   where raw API responses are stored (default: <out>/raw)
  --offline     reuse cached raw responses instead of fetching
Writes <out>/summary.json, <out>/tables.md, <out>/cum_pnl.svg, <out>/by_symbol.svg
"""
import argparse
import bisect
import datetime as dt
import json
import os
import statistics
import time
import urllib.request
from collections import Counter, defaultdict

HL = "https://api.hyperliquid.xyz/info"
SITE = "https://pooter.world/api/trading/metrics-v2"
ARCHIVED = "0x38501DEB0984E651fE5275359904C76e6F7f764d"
AGENT = "0xAbf67A13a5974cD67958dFB34589E09f73A1f4aa"
V5_START = int(dt.datetime(2026, 7, 20, tzinfo=dt.UTC).timestamp() * 1000)
H = 3600 * 1000
DAY = 24 * H
MAJORS = {"BTC", "ETH", "SOL", "AVAX", "LINK", "DOGE", "XRP", "HYPE", "TAO", "ZEC"}


def utc(ms):
    return dt.datetime.fromtimestamp(ms / 1000, dt.UTC).strftime("%Y-%m-%d %H:%M")


def post(body):
    req = urllib.request.Request(HL, json.dumps(body).encode(), {"content-type": "application/json"})
    for attempt in range(4):
        try:
            return json.load(urllib.request.urlopen(req, timeout=30))
        except Exception:
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


def get(url):
    req = urllib.request.Request(url, headers={"user-agent": "trader-analysis/1.0"})
    return json.load(urllib.request.urlopen(req, timeout=60))


class Cache:
    def __init__(self, d, offline):
        self.d, self.offline = d, offline
        os.makedirs(d, exist_ok=True)

    def __call__(self, name, fn):
        p = os.path.join(self.d, name + ".json")
        if self.offline and os.path.exists(p):
            return json.load(open(p))
        v = fn()
        json.dump(v, open(p, "w"))
        return v


def paged(body_fn, start, key="time"):
    """Paginate a startTime-based HL endpoint until it stops returning rows."""
    out, seen = [], set()
    while True:
        rows = post(body_fn(start))
        new = [r for r in rows if json.dumps(r, sort_keys=True) not in seen]
        for r in new:
            seen.add(json.dumps(r, sort_keys=True))
        out += new
        if not rows or not new:
            break
        nxt = max(r[key] for r in rows) + 1
        if nxt <= start:
            break
        start = nxt
    return out


# ── Round-trip reconstruction ─────────────────────────────────────────────


def build_trips(fills, account):
    """Walk fills per coin; a trip runs from flat → non-flat → flat."""
    by_coin = defaultdict(list)
    for f in fills:
        by_coin[f["coin"]].append(f)
    trips = []
    for coin, fs in by_coin.items():
        cur = None
        for f in chain_order(fs):
            sz = float(f["sz"])
            signed = sz if f["side"] == "B" else -sz
            start = float(f["startPosition"])
            end = start + signed
            fee = float(f["fee"])
            pnl = float(f["closedPnl"])
            if cur is None and abs(start) > 1e-12:
                # position pre-dates the fill window; start a partial trip
                cur = new_trip(coin, account, f, "long" if start > 0 else "short", partial=True)
            crosses = start * end < 0
            if crosses:
                close_sz = abs(start)
                close_fee = fee * close_sz / sz
                if cur is None:
                    cur = new_trip(coin, account, f, "long" if start > 0 else "short", partial=True)
                cur["pnl"] += pnl
                cur["fees"] += close_fee
                cur["close"] = f["time"]
                cur["close_px"] = float(f["px"])
                trips.append(cur)
                cur = new_trip(coin, account, f, "long" if end > 0 else "short")
                cur["fees"] += fee - close_fee
                cur["open_px"] = float(f["px"])
                cur["size"] = abs(end)
                continue
            if cur is None:
                cur = new_trip(coin, account, f, "long" if signed > 0 else "short")
                cur["open_px"] = float(f["px"])
            cur["pnl"] += pnl
            cur["fees"] += fee
            if abs(end) > abs(start):
                cur["size"] = max(cur["size"], abs(end))
                cur["notional"] = max(cur["notional"], abs(end) * float(f["px"]))
            if abs(end) < 1e-12:
                cur["close"] = f["time"]
                cur["close_px"] = float(f["px"])
                trips.append(cur)
                cur = None
        if cur is not None:
            cur["open_now"] = True
            trips.append(cur)
    return trips


def chain_order(fs):
    """Sort by time; within one timestamp, order fills so each fill's
    startPosition follows on from the previous fill (tids are not ordered)."""
    groups = defaultdict(list)
    for f in fs:
        groups[f["time"]].append(f)
    out, pos = [], 0.0
    for ts in sorted(groups):
        g = groups[ts]
        while g:
            nxt = min(g, key=lambda f: (abs(float(f["startPosition"]) - pos), f["tid"]))
            g.remove(nxt)
            out.append(nxt)
            sz = float(nxt["sz"])
            pos = float(nxt["startPosition"]) + (sz if nxt["side"] == "B" else -sz)
    return out


def new_trip(coin, account, f, side, partial=False):
    return {
        "coin": coin, "account": account, "side": side, "open": f["time"],
        "open_cloid": f.get("cloid"), "open_px": float(f["px"]), "close": None,
        "close_px": None, "pnl": 0.0, "fees": 0.0, "funding": 0.0, "size": 0.0,
        "notional": float(f["sz"]) * float(f["px"]), "partial": partial,
        "open_now": False,
    }


def attach_funding(trips, funding):
    by_coin = defaultdict(list)
    for e in funding:
        d = e["delta"]
        by_coin[(e["_account"], d["coin"])].append((e["time"], float(d["usdc"])))
    for t in trips:
        end = t["close"] or 10 ** 15
        for ts, usdc in by_coin.get((t["account"], t["coin"]), []):
            if t["open"] <= ts <= end:
                t["funding"] += usdc


def attach_site(trips, closed_rows):
    """Match site rows to trips: cloid first, then coin+side+closest close time."""
    rows = [c["position"] | {"_pnl": c.get("realizedPnlUsd")} for c in closed_rows]
    by_cloid = {r["cloid"]: r for r in rows if r.get("cloid")}
    used = set()
    for t in trips:
        r = by_cloid.get(t["open_cloid"]) if t["open_cloid"] else None
        if r is None and t["close"]:
            cands = [
                x for x in rows
                if x["marketSymbol"] == t["coin"] and x["direction"] == t["side"]
                and x["id"] not in used and x.get("closedAt")
                and abs(x["closedAt"] - t["close"]) < 30 * 60 * 1000
            ]
            cands.sort(key=lambda x: abs(x["closedAt"] - t["close"]))
            r = cands[0] if cands else None
        if r is not None:
            used.add(r["id"])
            t["signal"] = r.get("signalSource") or "unknown"
            t["exit"] = r.get("exitReason") or "unknown"
            t["site_pnl"] = r["_pnl"]
            t["match"] = "cloid" if r.get("cloid") == t["open_cloid"] else "time"
        else:
            t["signal"] = t["exit"] = "unmatched"
            t["site_pnl"] = None
            t["match"] = None
    return used


# ── Stats ─────────────────────────────────────────────────────────────────


def net(t):
    return t["pnl"] - t["fees"] + t["funding"]


def stats(ts, span_days=None):
    if not ts:
        return {"n": 0}
    nets = [net(t) for t in ts]
    wins = [x for x in nets if x > 0]
    losses = [x for x in nets if x <= 0]
    aw = statistics.mean(wins) if wins else 0.0
    al = statistics.mean(losses) if losses else 0.0
    s = {
        "n": len(ts),
        "win_rate": len(wins) / len(ts),
        "avg_win": aw,
        "avg_loss": al,
        "payoff": (aw / -al) if al < 0 else None,
        "gross_pnl": sum(t["pnl"] for t in ts),
        "fees": sum(t["fees"] for t in ts),
        "funding": sum(t["funding"] for t in ts),
        "net": sum(nets),
        "expectancy": statistics.mean(nets),
    }
    if span_days:
        s["per_day"] = len(ts) / span_days
    return s


def hold_h(t):
    return (t["close"] - t["open"]) / H


def quart(xs):
    if not xs:
        return None
    xs = sorted(xs)
    q = lambda p: xs[min(len(xs) - 1, int(p * (len(xs) - 1) + 0.5))]
    return {"p25": q(0.25), "median": q(0.5), "p75": q(0.75), "mean": statistics.mean(xs)}


def tag_sequences(trips):
    """For each trip: previous closed trip on same symbol, gap, re-entry/flip flags."""
    by_coin = defaultdict(list)
    for t in trips:
        by_coin[t["coin"]].append(t)
    for coin, ts in by_coin.items():
        ts.sort(key=lambda t: t["open"])
        for i, t in enumerate(ts):
            prev = None
            for p in reversed(ts[:i]):
                if p["close"] and p["close"] <= t["open"]:
                    prev = p
                    break
            t["prev_gap_h"] = (t["open"] - prev["close"]) / H if prev else None
            t["prev_loss"] = prev is not None and net(prev) <= 0
            t["prev_stop"] = prev is not None and prev.get("exit") == "stop-loss"
            t["prev_side"] = prev["side"] if prev else None
            t["flip"] = prev is not None and prev["side"] != t["side"]


def bucket_rows(ts, pred_name, pred, windows=(1, 6, 24)):
    rows = []
    for w in windows:
        hit = [t for t in ts if pred(t) and t["prev_gap_h"] is not None and t["prev_gap_h"] <= w]
        rest = [t for t in ts if t not in hit]
        rows.append({"window_h": w, "kind": pred_name, "hit": stats(hit), "other": stats(rest)})
    return rows


def overlap(trips, now, symbols=None):
    """Hours with ≥1 long and ≥1 short open simultaneously, vs hours with any open."""
    ev = []
    for t in trips:
        if symbols and t["coin"] not in symbols:
            continue
        ev.append((t["open"], 1, t["side"]))
        ev.append((t["close"] or now, -1, t["side"]))
    ev.sort(key=lambda e: (e[0], e[1]))
    L = S = 0
    last = None
    both = anyo = 0
    for ts, d, side in ev:
        if last is not None:
            span = ts - last
            if L and S:
                both += span
            if L or S:
                anyo += span
        if side == "long":
            L += d
        else:
            S += d
        last = ts
    return {"hours_any_open": anyo / H, "hours_long_and_short": both / H,
            "share": (both / anyo) if anyo else 0.0}


def ma_regime(candles, period=50):
    """Return sorted close times and a function: ts -> (close, ma) of last completed candle."""
    cs = sorted(candles, key=lambda c: c["T"])
    closes = [float(c["c"]) for c in cs]
    ends = [c["T"] for c in cs]
    ma = [None] * len(cs)
    for i in range(period - 1, len(cs)):
        ma[i] = sum(closes[i - period + 1 : i + 1]) / period

    def at(ts):
        i = bisect.bisect_right(ends, ts) - 1
        if i < 0 or ma[i] is None:
            return None
        return closes[i], ma[i]

    return at


def attach_excursions(trips, hourly):
    """Max favourable / adverse price move (%) between open and close, from 1h
    candles. `mfe` uses every candle overlapping the trip (upper bound: the
    entry and exit hours include prices from outside the trip); `mfe_inner`
    uses only candles wholly inside it (lower bound, None for trips < 2h)."""
    for t in trips:
        allc = hourly.get(t["coin"], [])
        inner = [c for c in allc if c["t"] >= t["open"] and c["T"] <= t["close"]]
        if inner:
            hi = max(float(c["h"]) for c in inner)
            lo = min(float(c["l"]) for c in inner)
            t["mfe_inner"] = ((hi / t["open_px"] - 1) if t["side"] == "long" else (1 - lo / t["open_px"])) * 100
        else:
            t["mfe_inner"] = None
        cs = [c for c in allc if c["T"] >= t["open"] and c["t"] <= t["close"]]
        if not cs:
            t["mfe"] = t["mae"] = None
            continue
        hi = max(float(c["h"]) for c in cs)
        lo = min(float(c["l"]) for c in cs)
        e = t["open_px"]
        if t["side"] == "long":
            t["mfe"], t["mae"] = (hi / e - 1) * 100, (lo / e - 1) * 100
        else:
            t["mfe"], t["mae"] = (1 - lo / e) * 100, (1 - hi / e) * 100
        x = t["close_px"] / e - 1
        t["exit_move"] = (x if t["side"] == "long" else -x) * 100


def counterfactual_trailing(trips, hourly, act=1.0, trail=2.0):
    """What-if: once price has been >= `act`% in favour, exit at hwm - `trail`%
    even if price has fallen back below activation (the live engine only runs
    the trailing check while price is still above activation: engine.ts ~885).
    Hour candles only; within a candle the high is assumed to come before the
    low only if the previous hwm already armed the trail (conservative)."""
    for t in trips:
        t["cf_move"] = t.get("exit_move")
        if t.get("exit_move") is None:
            continue
        e, hwm = t["open_px"], 0.0
        for c in sorted(hourly.get(t["coin"], []), key=lambda c: c["t"]):
            if c["t"] < t["open"] or c["T"] > t["close"]:
                continue
            hi, lo = float(c["h"]), float(c["l"])
            fav_hi = (hi / e - 1) * 100 if t["side"] == "long" else (1 - lo / e) * 100
            fav_lo = (lo / e - 1) * 100 if t["side"] == "long" else (1 - hi / e) * 100
            if hwm >= act and fav_lo <= hwm - trail:
                if hwm - trail > t["exit_move"]:
                    t["cf_move"] = hwm - trail
                break
            hwm = max(hwm, fav_hi)
        t["cf_delta_usd"] = (t["cf_move"] - t["exit_move"]) / 100 * t["notional"]


def attach_crowding(closed, all_trips, now):
    """At each entry: how many other positions were open in the same / opposite direction."""
    for t in closed:
        same = opp = 0
        for o in all_trips:
            if o is t or o["coin"] == t["coin"]:
                continue
            if o["open"] < t["open"] < (o["close"] or now):
                if o["side"] == t["side"]:
                    same += 1
                else:
                    opp += 1
        t["same_open"], t["opp_open"] = same, opp


# ── Charts (plain SVG, no deps) ───────────────────────────────────────────


def svg_cum(trips, path):
    ts = sorted([t for t in trips if t["close"]], key=lambda t: t["close"])
    W, Hh, pl, pr, pt, pb = 760, 300, 56, 16, 28, 36
    xs = [t["close"] for t in ts]
    cum, c = [], 0.0
    for t in ts:
        c += net(t)
        cum.append(c)
    gross, g = [], 0.0
    for t in ts:
        g += t["pnl"]
        gross.append(g)
    lo, hi = min(cum + gross + [0]), max(cum + gross + [0])
    pad = (hi - lo) * 0.08 or 1
    lo, hi = lo - pad, hi + pad
    x0, x1 = xs[0], xs[-1]
    X = lambda x: pl + (x - x0) / (x1 - x0) * (W - pl - pr)
    Y = lambda y: pt + (hi - y) / (hi - lo) * (Hh - pt - pb)
    line = lambda ys: " ".join(f"{X(x):.1f},{Y(y):.1f}" for x, y in zip(xs, ys))
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {Hh}" font-family="Helvetica,Arial,sans-serif" font-size="11">',
         f'<rect width="{W}" height="{Hh}" fill="#fff"/>',
         f'<text x="{pl}" y="16" font-size="13" fill="#111">Cumulative PnL per round trip, Hyperliquid fills (USD)</text>']
    step = 10 if hi - lo > 40 else 5
    v = (int(lo / step) - 1) * step
    while v <= hi:
        if v >= lo:
            o.append(f'<line x1="{pl}" x2="{W-pr}" y1="{Y(v):.1f}" y2="{Y(v):.1f}" stroke="{"#999" if v == 0 else "#e6e6e6"}" stroke-width="1"/>')
            o.append(f'<text x="{pl-6}" y="{Y(v)+4:.1f}" text-anchor="end" fill="#666">{v:+d}</text>'.replace(">+0<", ">0<"))
        v += step
    month = dt.datetime.fromtimestamp(x0 / 1000, dt.UTC).replace(day=1, hour=0, minute=0)
    while True:
        month = (month + dt.timedelta(days=32)).replace(day=1)
        m = month.timestamp() * 1000
        if m > x1:
            break
        o.append(f'<line x1="{X(m):.1f}" x2="{X(m):.1f}" y1="{pt}" y2="{Hh-pb}" stroke="#eee"/>')
        o.append(f'<text x="{X(m):.1f}" y="{Hh-pb+16}" text-anchor="middle" fill="#666">{month:%b}</text>')
    for a_, b_ in zip(xs, xs[1:]):
        if b_ - a_ > 7 * DAY:  # long idle stretch: shade it and say so
            o.append(f'<rect x="{X(a_):.1f}" y="{pt}" width="{X(b_)-X(a_):.1f}" height="{Hh-pt-pb}" fill="#f3f3f3"/>')
            o.append(f'<text x="{(X(a_)+X(b_))/2:.1f}" y="{Hh-pb-10}" text-anchor="middle" fill="#888">no live trades {utc(a_)[5:10]} → {utc(b_)[5:10]}</text>')
    o.append(f'<polyline fill="none" stroke="#9aa5b1" stroke-width="1.5" points="{line(gross)}"/>')
    o.append(f'<polyline fill="none" stroke="#111" stroke-width="2" points="{line(cum)}"/>')
    o.append(f'<text x="{X(xs[-1])-4:.1f}" y="{Y(gross[-1])-6:.1f}" text-anchor="end" fill="#6b7785">before fees {gross[-1]:+.2f}</text>')
    o.append(f'<text x="{X(xs[-1])-4:.1f}" y="{Y(cum[-1])+14:.1f}" text-anchor="end" fill="#111">after fees + funding {cum[-1]:+.2f}</text>')
    o.append("</svg>")
    open(path, "w").write("\n".join(o))


def svg_bars(rows, path, title):
    W, rh, pl, pr, pt = 760, 22, 110, 70, 34
    Hh = pt + rh * len(rows) + 12
    m = max(abs(v) for _, v in rows) or 1
    zero = pl + (W - pl - pr) / 2
    sc = (W - pl - pr) / 2 / m
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {Hh}" font-family="Helvetica,Arial,sans-serif" font-size="11">',
         f'<rect width="{W}" height="{Hh}" fill="#fff"/>',
         f'<text x="{pl}" y="18" font-size="13" fill="#111">{title}</text>',
         f'<line x1="{zero:.1f}" x2="{zero:.1f}" y1="{pt-4}" y2="{Hh-8}" stroke="#999"/>']
    for i, (lab, v) in enumerate(rows):
        y = pt + i * rh
        w = abs(v) * sc
        x = zero if v >= 0 else zero - w
        col = "#2f6b4f" if v >= 0 else "#a33a2b"
        o.append(f'<text x="{pl-8}" y="{y+14}" text-anchor="end" fill="#111">{lab}</text>')
        o.append(f'<rect x="{x:.1f}" y="{y+3}" width="{max(w,1):.1f}" height="{rh-8}" fill="{col}"/>')
        tx = zero + w + 4 if v >= 0 else zero - w - 4
        o.append(f'<text x="{tx:.1f}" y="{y+14}" text-anchor="{"start" if v >= 0 else "end"}" fill="#444">{v:+.2f}</text>')
    o.append("</svg>")
    open(path, "w").write("\n".join(o))


# ── Main ──────────────────────────────────────────────────────────────────


def fmt(s):
    if not s or not s.get("n"):
        return "| 0 | – | – | – | – | – | – | – | – |"
    p = f"{s['payoff']:.2f}" if s.get("payoff") is not None else "–"
    return (f"| {s['n']} | {s['win_rate']*100:.0f}% | {s['avg_win']:+.2f} | {s['avg_loss']:+.2f} | {p} "
            f"| {s['gross_pnl']:+.2f} | {s['fees']:.2f} | {s['funding']:+.2f} | **{s['net']:+.2f}** |")


HDR = "| n | win | avg win | avg loss | payoff | gross | fees | funding | net |\n|---|---|---|---|---|---|---|---|---|"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="docs/trader-performance")
    ap.add_argument("--cache")
    ap.add_argument("--offline", action="store_true")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    cache = Cache(a.cache or os.path.join(a.out, "raw"), a.offline)

    role = cache("agent_role", lambda: post({"type": "userRole", "user": AGENT}))
    live = role["data"]["user"]
    accounts = {"archived": ARCHIVED, "live": live}

    fills, funding = [], []
    for name, addr in accounts.items():
        fs = cache(f"fills_{name}", lambda: paged(lambda s: {"type": "userFillsByTime", "user": addr, "startTime": s}, V5_START))
        for f in fs:
            f["_account"] = name
        fills += fs
        fu = cache(f"funding_{name}", lambda: paged(lambda s: {"type": "userFunding", "user": addr, "startTime": s}, V5_START))
        for e in fu:
            e["_account"] = name
        funding += [e for e in fu if e.get("delta", {}).get("type") == "funding"]
    # dedupe by (account, tid)
    fills = list({(f["_account"], f["tid"]): f for f in fills}.values())
    now = max(f["time"] for f in fills)

    try:
        site = cache("metrics_v2", lambda: get(SITE))
        closed_rows = site["performance"]["closed"]
        site_err = None
    except Exception as e:  # report, don't fail
        closed_rows, site_err = [], str(e)

    start_c = V5_START - 80 * DAY
    candles = {
        iv: cache(f"btc_{iv}", lambda: post({"type": "candleSnapshot", "req": {"coin": "BTC", "interval": iv, "startTime": start_c, "endTime": now + DAY}}))
        for iv in ("4h", "1d")
    }

    coins = sorted({f["coin"] for f in fills})
    hourly = {c: cache("1h_" + c.replace(":", "_"), lambda: post({"type": "candleSnapshot", "req": {"coin": c, "interval": "1h", "startTime": V5_START - DAY, "endTime": now + DAY}})) for c in coins}

    trips = []
    for name in accounts:
        trips += build_trips([f for f in fills if f["_account"] == name], name)
    attach_funding(trips, funding)
    attach_site(trips, closed_rows)
    closed = sorted([t for t in trips if t["close"] and not t["partial"]], key=lambda t: t["open"])
    open_now = [t for t in trips if t["open_now"]]
    tag_sequences(closed)

    attach_excursions(closed, hourly)
    counterfactual_trailing(closed, hourly)
    attach_crowding(closed, [t for t in trips if not t["partial"]], now)

    r4, r1d = ma_regime(candles["4h"]), ma_regime(candles["1d"])
    for t in closed:
        for k, fn in (("btc_4h", r4), ("btc_1d", r1d)):
            v = fn(t["open"])
            t[k] = None if v is None else ("above" if v[0] > v[1] else "below")

    windows = {
        "last_7d": now - 7 * DAY,
        "last_30d": now - 30 * DAY,
        "since_2026-07-20": V5_START,
    }
    out = {"generated_from_last_fill": utc(now), "accounts": {k: v[:6] + "…" + v[-4:] for k, v in accounts.items()},
           "fills": Counter(f["_account"] for f in fills), "site_error": site_err,
           "site_closed_rows": len(closed_rows), "open_now": [(t["coin"], t["side"]) for t in open_now], "windows": {}}
    md = []
    for wname, t0 in windows.items():
        ts = [t for t in closed if t["open"] >= t0]
        first = min((t["open"] for t in ts), default=now)
        active_days = max((now - first) / DAY, 1 / 24)
        cal_days = (now - t0) / DAY
        W = {"all": stats(ts, cal_days), "active_days": active_days}
        W["long"] = stats([t for t in ts if t["side"] == "long"])
        W["short"] = stats([t for t in ts if t["side"] == "short"])
        win = [hold_h(t) for t in ts if net(t) > 0]
        los = [hold_h(t) for t in ts if net(t) <= 0]
        W["hold_h"] = {"winners": quart(win), "losers": quart(los)}
        W["reentry_after_loss"] = bucket_rows(ts, "after losing close, same symbol", lambda t: t["prev_loss"])
        W["reentry_after_stop"] = bucket_rows(ts, "after stop-loss (site label), same symbol", lambda t: t["prev_stop"])
        W["flips"] = bucket_rows(ts, "reverse direction vs previous trip, same symbol", lambda t: t["flip"], (6, 24))
        W["overlap_all"] = overlap([t for t in trips if (t["close"] or now) >= t0 and not t["partial"]], now)
        W["overlap_majors"] = overlap([t for t in trips if (t["close"] or now) >= t0 and not t["partial"]], now, MAJORS)
        W["crowding_same_dir"] = {f"{lab} same-direction open at entry": stats([t for t in ts if lo <= t["same_open"] <= hi])
                                  for lab, lo, hi in (("0-1", 0, 1), ("2", 2, 2), ("3+", 3, 99))}
        W["hedged_at_entry"] = {"opposite-direction position open": stats([t for t in ts if t["opp_open"] > 0]),
                                "no opposite position open": stats([t for t in ts if t["opp_open"] == 0])}
        stops = [t for t in ts if t["exit"] == "stop-loss" and t.get("mfe") is not None]
        trails = [t for t in ts if t["exit"] == "trailing-stop" and t.get("mfe") is not None]
        W["excursions"] = {
            "stop_loss_n": len(stops),
            "stop_loss_mfe_pct": quart([t["mfe"] for t in stops]),
            "stop_loss_share_mfe_ge_0.5pct": (sum(t["mfe"] >= 0.5 for t in stops) / len(stops)) if stops else None,
            "stop_loss_share_mfe_ge_1pct": (sum(t["mfe"] >= 1.0 for t in stops) / len(stops)) if stops else None,
            "stop_loss_inner_n": sum(1 for t in stops if t.get("mfe_inner") is not None),
            "stop_loss_inner_share_mfe_ge_0.5pct": (sum(t["mfe_inner"] >= 0.5 for t in stops if t.get("mfe_inner") is not None) / max(1, sum(1 for t in stops if t.get("mfe_inner") is not None))),
            "stop_loss_inner_share_mfe_ge_1pct": (sum(t["mfe_inner"] >= 1.0 for t in stops if t.get("mfe_inner") is not None) / max(1, sum(1 for t in stops if t.get("mfe_inner") is not None))),
            "stop_loss_exit_move_pct": quart([t["exit_move"] for t in stops]),
            "trailing_n": len(trails),
            "trailing_mfe_pct": quart([t["mfe"] for t in trails]),
            "trailing_exit_move_pct": quart([t["exit_move"] for t in trails]),
            "trailing_giveback_pct": quart([t["mfe"] - t["exit_move"] for t in trails]),
        }
        cf = [t for t in ts if t.get("cf_delta_usd")]
        W["counterfactual_trailing_fix"] = {
            "trips_changed": len(cf),
            "by_exit": dict(Counter(t["exit"] for t in cf)),
            "delta_usd": sum(t["cf_delta_usd"] for t in cf),
            "delta_usd_stop_losses": sum(t["cf_delta_usd"] for t in cf if t["exit"] == "stop-loss"),
            "note": "only trips whose exit would have been BETTER are counted; trips the fix would have cut early "
                    "and that later recovered are not modelled with hour candles, see report",
        }
        # Cost side: trips (any exit) that armed (hwm>=1%) then dipped to hwm-2% and still closed better than that
        cost = []
        for t in ts:
            if t.get("exit_move") is None:
                continue
            e, hwm, hit = t["open_px"], 0.0, None
            for c in sorted(hourly.get(t["coin"], []), key=lambda c: c["t"]):
                if c["t"] < t["open"] or c["T"] > t["close"]:
                    continue
                hi, lo = float(c["h"]), float(c["l"])
                fav_hi = (hi / e - 1) * 100 if t["side"] == "long" else (1 - lo / e) * 100
                fav_lo = (lo / e - 1) * 100 if t["side"] == "long" else (1 - hi / e) * 100
                if hwm >= 1.0 and fav_lo <= hwm - 2.0:
                    hit = hwm - 2.0
                    break
                hwm = max(hwm, fav_hi)
            if hit is not None and hit < t["exit_move"]:
                cost.append((hit - t["exit_move"]) / 100 * t["notional"])
        W["counterfactual_trailing_fix"]["trips_cut_early"] = len(cost)
        W["counterfactual_trailing_fix"]["cost_usd"] = sum(cost)
        W["counterfactual_trailing_fix"]["net_delta_usd"] = W["counterfactual_trailing_fix"]["delta_usd"] + sum(cost)
        days = Counter(utc(t["open"])[:10] for t in ts)
        W["trades_per_active_day"] = {"days": len(days), "median": statistics.median(days.values()) if days else 0,
                                     "max": days.most_common(3)}
        W["by_symbol"] = {c: stats([t for t in ts if t["coin"] == c]) for c in sorted({t["coin"] for t in ts})}
        W["by_signal"] = {s: stats([t for t in ts if t["signal"] == s]) for s in sorted({t["signal"] for t in ts})}
        W["by_exit"] = {s: stats([t for t in ts if t["exit"] == s]) for s in sorted({t["exit"] for t in ts})}
        W["by_month"] = {m: stats([t for t in ts if utc(t["close"])[:7] == m]) for m in sorted({utc(t["close"])[:7] for t in ts})}
        W["regime"] = {}
        for k in ("btc_4h", "btc_1d"):
            for side in ("long", "short"):
                for reg in ("above", "below"):
                    W["regime"][f"{side} | BTC {reg} {k[4:]} MA50"] = stats([t for t in ts if t["side"] == side and t[k] == reg])
        out["windows"][wname] = W

        md.append(f"\n## {wname} (from {utc(t0)}; {len(ts)} closed round trips; {cal_days:.1f} calendar days, first trip {utc(first)})\n")
        md.append("### Totals\n" + HDR + "\n" + fmt(W["all"]))
        md.append(f"\ntrades/calendar day: {W['all'].get('per_day', 0):.2f}; trades/active day: {len(ts)/active_days:.2f}\n")
        md.append("### Long vs short\n| side " + HDR.split("\n")[0][1:] + "\n|---" + HDR.split("\n")[1] )
        for side in ("long", "short"):
            md.append(f"| {side} " + fmt(W[side])[1:])
        md.append("\n### Hold time (hours)\n| | p25 | median | p75 | mean |\n|---|---|---|---|---|")
        for k, q in W["hold_h"].items():
            if q:
                md.append(f"| {k} | {q['p25']:.1f} | {q['median']:.1f} | {q['p75']:.1f} | {q['mean']:.1f} |")
        for key in ("reentry_after_loss", "reentry_after_stop", "flips"):
            md.append(f"\n### {W[key][0]['kind']}\n| within | group " + HDR.split("\n")[0][1:] + "\n|---|---" + HDR.split("\n")[1])
            for row in W[key]:
                md.append(f"| {row['window_h']}h | hit " + fmt(row["hit"])[1:])
                md.append(f"| {row['window_h']}h | other " + fmt(row["other"])[1:])
        md.append("\n### Simultaneous long + short exposure")
        for k in ("overlap_all", "overlap_majors"):
            o = W[k]
            md.append(f"- {k}: {o['hours_long_and_short']:.0f} h of {o['hours_any_open']:.0f} h with any position open ({o['share']*100:.0f}%)")
        md.append(f"\n### Excursions (1h candles, price %)\n```\n{json.dumps(W['excursions'], indent=1)}\n```")
        md.append(f"\n### Counterfactual: trailing stop that stays armed once activated\n```\n{json.dumps(W['counterfactual_trailing_fix'], indent=1)}\n```")
        md.append(f"\ntrades per active day: {json.dumps(W['trades_per_active_day'])}")
        for k, title in (("crowding_same_dir", "Crowding at entry (other symbols open, same direction)"), ("hedged_at_entry", "Opposite exposure at entry"), ("by_symbol", "Per symbol"), ("by_signal", "Per signal source (site label)"), ("by_exit", "Per exit reason (site label)"), ("by_month", "Per month (close)"), ("regime", "Regime (BTC vs 50-period MA at entry)")):
            md.append(f"\n### {title}\n| key " + HDR.split("\n")[0][1:] + "\n|---" + HDR.split("\n")[1])
            rows = sorted(W[k].items(), key=lambda kv: kv[1].get("net", 0)) if k in ("by_symbol", "by_signal") else W[k].items()
            for name, s in rows:
                md.append(f"| {name} " + fmt(s)[1:])

    # Reconciliation: site PnL vs HL PnL on matched trips
    matched = [t for t in closed if t["site_pnl"] is not None]
    out["reconciliation"] = {
        "hl_closed_trips": len(closed),
        "matched_to_site_row": sum(1 for t in closed if t["match"]),
        "matched_by_cloid": sum(1 for t in closed if t["match"] == "cloid"),
        "matched_with_site_pnl": len(matched),
        "hl_gross_on_matched": sum(t["pnl"] for t in matched),
        "site_pnl_on_matched": sum(t["site_pnl"] for t in matched),
        "site_rows_since_v5": sum(1 for c in closed_rows if (c["position"].get("closedAt") or 0) >= V5_START),
        "site_rows_total": len(closed_rows),
        "site_pnl_since_v5": sum((c.get("realizedPnlUsd") or 0) for c in closed_rows if (c["position"].get("closedAt") or 0) >= V5_START),
        "partial_trips_excluded": sum(1 for t in trips if t["partial"]),
    }
    # Short start
    shorts = [t for t in closed if t["side"] == "short"]
    out["first_short"] = utc(shorts[0]["open"]) if shorts else None
    cs = [t for t in closed if t["signal"] == "composite:short"]
    out["first_composite_short"] = utc(cs[0]["open"]) if cs else None
    out["first_trip"] = utc(closed[0]["open"]) if closed else None
    out["last_close_archived"] = utc(max(t["close"] for t in closed if t["account"] == "archived"))
    out["first_open_live"] = utc(min((t["open"] for t in trips if t["account"] == "live"), default=now))
    # Loss share from re-entries / flips (whole period, 24h windows)
    losses = [t for t in closed if net(t) < 0]
    tot = -sum(net(t) for t in losses)
    def share(pred):
        sel = [t for t in losses if pred(t)]
        return {"n": len(sel), "loss_usd": -sum(net(t) for t in sel), "share": (-sum(net(t) for t in sel) / tot) if tot else 0}
    g = lambda t, w: t["prev_gap_h"] is not None and t["prev_gap_h"] <= w
    out["loss_attribution_since_v5"] = {
        "total_loss_usd": tot, "n_losers": len(losses),
        "reentry_after_loss_6h": share(lambda t: t["prev_loss"] and g(t, 6)),
        "reentry_after_loss_24h": share(lambda t: t["prev_loss"] and g(t, 24)),
        "flip_6h": share(lambda t: t["flip"] and g(t, 6)),
        "flip_24h": share(lambda t: t["flip"] and g(t, 24)),
        "any_reentry_or_flip_24h": share(lambda t: g(t, 24) and (t["prev_loss"] or t["flip"])),
        "any_same_symbol_reopen_24h": share(lambda t: g(t, 24)),
    }
    out["trips"] = [
        {k: t.get(k) for k in ("coin", "side", "account", "signal", "exit", "match", "prev_gap_h", "flip", "prev_loss", "btc_4h", "btc_1d", "mfe", "mae", "same_open", "opp_open")}
        | {"open": utc(t["open"]), "close": utc(t["close"]), "gross": round(t["pnl"], 4), "fees": round(t["fees"], 4),
           "funding": round(t["funding"], 4), "net": round(net(t), 4), "hold_h": round(hold_h(t), 2),
           "notional": round(t["notional"], 2), "site_pnl": t["site_pnl"]}
        for t in closed
    ]
    json.dump(out, open(os.path.join(a.out, "summary.json"), "w"), indent=1, default=str)
    open(os.path.join(a.out, "tables.md"), "w").write("# Generated tables — trader-performance.py\n" + "\n".join(md) + "\n")
    svg_cum(closed, os.path.join(a.out, "cum_pnl.svg"))
    sym = out["windows"]["since_2026-07-20"]["by_symbol"]
    svg_bars(sorted(((k, v["net"]) for k, v in sym.items()), key=lambda kv: kv[1]),
             os.path.join(a.out, "by_symbol.svg"), "Net PnL by symbol since 2026-07-20 (USD, after fees + funding)")
    print(json.dumps({k: out[k] for k in ("generated_from_last_fill", "fills", "site_closed_rows", "first_trip", "first_short",
                                          "last_close_archived", "first_open_live", "reconciliation", "loss_attribution_since_v5", "open_now")}, indent=1, default=str))


if __name__ == "__main__":
    main()
