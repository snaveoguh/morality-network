---
name: maker-first-execution
description: Order execution rule for the pooter.world Hyperliquid agents. Enter with post-only (ALO) limit orders by default, rest take-profits as reduce-only maker limits, and use taker orders only for stop exits and emergencies; track maker share per agent. Load before changing order placement, time-in-force, slippage or fee logic in web/src/lib/trading/hyperliquid.ts, engine.ts or scalper.ts, and when reviewing fee drag. PROPOSAL: nothing here is live until Hugo approves.
---

# maker-first-execution

Status: **proposal (2026-12-19).** No live code or config changes until Hugo approves.

## When it applies

Every order the trader engine or scalper sends to Hyperliquid: entries, partial take-profits, trailing exits, stop exits.

## The rule

| Order type | Execution | Fallback |
|---|---|---|
| Entry | **Post-only limit (`tif: "Alo"`)** at the touch (best bid for longs, best ask for shorts) | Re-quote at the new touch up to N times; if not filled in the window, **cancel and skip**. Do not chase. |
| Take-profit / partials | **Resting reduce-only `Alo` limit** placed at open (or when the level is known) | If cancelled because it would cross, re-place one tick back |
| Trailing / signal-reversal exit | `Alo` at the touch, short window | Taker after the window |
| **Stop-loss** | **Taker** (exchange trigger order, market) — always | none; a stop must fill |
| Liquidation-risk / emergency close | Taker | none |

Track maker share: from user fills, a fill with `crossed: false` is maker. Report per agent per day and per quarter.

## Why (evidence)

- Fees were **$12,557**, **91% taker**, average **4.1 bps** per fill on **$30.8M** volume. All-maker would have been about **$4.6k**: roughly **$8k saved**.
- Ordinary (non-liquidation) trades made **+$9,804 before fees and −$2,552 after**. Fees alone turned a profitable book into a losing one. With most fees at maker rates, the same trades would have been clearly positive (rough estimate: +$5k; not a backtest).
- Maker share already rose from **0% to 15–22%** by quarter, and normal trades were profitable after fees in **3 of the last 4 quarters**. The direction of travel is right; this skill makes it the default.
- Edge before fees is **5–6 bps** in recent quarters. A taker round trip at ~8 bps eats all of it; a maker entry + maker TP keeps most of it.

## Parameter values (proposed defaults)

| Parameter | Trader engine | Scalper |
|---|---|---|
| Entry TIF | `Alo` | `Alo` |
| Entry price | touch (best bid / best ask) | touch |
| Re-quote interval | 15 s | 3 s |
| Max re-quotes | 8 (≈ 2 min, one worker cycle) | 5 (≈ 15 s) |
| Max drift before giving up | 0.3% from signal price | 0.1% from signal price |
| On no fill | cancel, log `entry-unfilled`, no trade | cancel, no trade |
| Taker entry allowed | only if a new config flag allows it for a named signal; default **never** | never |
| Entry slippage cap if taker is ever used | 10 bps (today 250 bps) | 10 bps |
| Stop exit slippage cap | 50 bps | 50 bps |
| Maker-share target | ≥ 60% of fills by count, ≥ 50% by notional within one quarter; alert if a week is < 30% | same |
| Fee assumption in fee gate | maker 1.5 bps + taker 4.5 bps (base tier) per round trip with a maker entry; 9 bps if taker both ways | same |

Partial fills: an entry that fills partly and then times out keeps the filled part, sized down; the stop is placed for the filled size only.

## Maps to (proposal only; no code changed)

- `web/src/lib/trading/hyperliquid.ts:1039-1043` — every order uses `t: { limit: { tif: "FrontendMarket" } }` (a taker order). Proposal: add a `tif` argument to `executeHyperliquidOrderLive` (`"Alo" | "Ioc" | "FrontendMarket"`), default `"Alo"` for non-reduce-only orders, and a re-quote loop that reads the order status.
- `web/src/lib/trading/hyperliquid.ts:1023-1028` — limit price = mid × (1 ± `slippageBps`/10,000). Proposal: for `Alo`, price at the touch from the L2 book, no slippage offset.
- `web/src/lib/trading/config.ts:309` — `TRADER_SLIPPAGE_BPS` default **250** (2.5%) used for every perp order. Proposal: split into `TRADER_ENTRY_SLIPPAGE_BPS` (10) and `TRADER_STOP_SLIPPAGE_BPS` (50).
- `web/src/lib/trading/engine.ts:2082-2090` (entry), `engine.ts:1230-1237` (full close) and `engine.ts:1313-1320` (partial close) — both call `executeHyperliquidOrderLive` with the default market TIF. Proposal: entry `Alo`; close passes `tif` by exit reason (`stop-loss` → taker, `take-profit` / `trailing-stop` → `Alo` first).
- `web/src/lib/trading/scalper.ts:575-594` — scalper entry, same market order. Proposal: `Alo` with the scalper re-quote values.
- `web/src/lib/trading/engine.ts:64-67` and `engine.ts:1926-1937` — fee gate assumes 3.5 bps taker per side (`0.0007` round trip). Hugo's real average is 4.1 bps. Proposal: fee model from the planned TIF (maker entry + maker TP vs taker stop) and the account's real fee tier.
- New: maker-share metric from HL user fills (`crossed`), stored next to the trade journal (`web/src/lib/trading/trade-journal.ts`) and shown on `/bots`.

## Checklist for a reviewer

- [ ] No entry path uses `FrontendMarket` or `Ioc` unless the flag says so.
- [ ] Every stop exit is still a taker order.
- [ ] An unfilled entry is cancelled, not chased.
- [ ] Maker share is reported.
