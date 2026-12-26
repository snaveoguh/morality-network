---
name: never-no-stop
description: Hard rule for the pooter.world Hyperliquid agents: every position has a stop at open, placed on the exchange as a reduce-only trigger order, never suppressed by a minimum hold, and never sitting beyond the liquidation price. Load before changing exits, stops, min-hold, recovery or conviction logic in web/src/lib/trading/ or web/src/lib/agents/scalper/, and when reviewing any liquidation. PROPOSAL: nothing here is live until Hugo approves.
---

# never-no-stop

Status: **proposal (2026-12-19).** AGENTS.md §III already says "Never trade without a stop-loss." This skill makes that rule checkable in code. Nothing changes live until Hugo approves.

## When it applies

At every open, every restart/recovery of an existing position, and every time a stop is moved.

## The rule

1. **A stop exists before or with the entry.** The stop is computed (see `risk-sizing-from-stop`) before the order is sent. If no valid stop can be computed, the entry is not sent.
2. **The stop lives on the exchange.** After the entry fills, place a Hyperliquid **reduce-only stop-market trigger order** (`tpsl: "sl"`) for the filled size. The worker's own price checks stay as a second line, not the only line.
3. **If the exchange stop cannot be placed, flatten.** Retry once; if it still fails, close the position at market and alert.
4. **The stop is never further than liquidation.** Liquidation distance ≥ 2 × stop distance, checked at open and after every leverage or size change.
5. **No hold rule overrides the stop.** A minimum hold may block take-profit and signal-reversal exits; it may not block the stop.
6. **Stops only move toward profit.** Tighten or move to breakeven; never widen an open stop. "Give it room" is decided at entry by sizing, not later by moving the stop.
7. **Recovered positions get a stop too.** On restart, any open position without a resting exchange stop gets one immediately (from the stored stop, else the default floor).

## Why (evidence)

- Liquidations: **167 fills, −$8,742, 77% of the total −$11.3k loss**. They rose from **4–6 to 26–46 fills per quarter** after the move to **40x with no stop**.
- Removing the stop was tested against the data and lost. Of **736** BTC positions cut at a loss, **84%** revisited entry within 24h, so shakeouts are real. But holding all of them with no stop would have lost **$27.1k over 24h and $40.9k over 7d**, against **$20.8k** actual. The stops saved about $6k–$20k.
- The answer to shakeouts is a wider stop with smaller size (`risk-sizing-from-stop`), not no stop.
- A stop only checked by a worker every 120 s is not a stop when the worker is down, restarting, or rate-limited, and at 40x a 1.25% move liquidates before the next check.

## Parameter values (proposed defaults)

| Parameter | Value |
|---|---|
| Exchange stop order | reduce-only trigger, `isMarket: true`, `tpsl: "sl"`, size = filled size |
| Placement deadline | within 5 s of the entry fill |
| Retries before flatten | 1 |
| Liquidation ratio | liq distance ≥ 2.0 × stop distance |
| Min hold may block | take-profit, signal-reversal, scaled TP |
| Min hold may NOT block | stop-loss, liquidation guard |
| Catastrophic guard | close if adverse price move ≥ stop distance × 1.2 (stop failed to fill) |
| Stop moves | only toward profit; each move cancels and replaces the exchange order |

## Maps to (proposal only; no code changed)

- `web/src/lib/trading/hyperliquid.ts:1033-1050` — the only order builder; it sends plain limit orders and the codebase has no trigger / `tpsl` order anywhere. Proposal: add `placeHyperliquidStopLive({ market, side, triggerPx, size })` and `cancel/replace` helpers.
- `web/src/lib/trading/engine.ts:2082-2090` — after the entry fills, call the new stop placer; on failure, close and log `stop-placement-failed`.
- `web/src/lib/trading/engine.ts:805-826` — during `minHoldMs` (config **1 hour**, `config.ts:317`) all exit checks are skipped except a "catastrophic" close at **−50% leveraged PnL**. At 40x that is a 1.25% price move, i.e. about where liquidation is; at 20x it is 2.5%. So in the first hour a position effectively has **no stop**. Proposal: always run the stop check (`engine.ts:873-884`) before the min-hold `continue`.
- `web/src/lib/trading/engine.ts:873-884` — stop is client-side, checked once per worker cycle (`WORKER_TRADER_INTERVAL_MS` default 120 s, `web/src/worker/index.ts:564`). Proposal: keep as backup; primary is the exchange trigger.
- `web/src/lib/trading/scalper.ts:597-599` and `scalper.ts:706-722` — scalper stop is a price compared to the WS mid price in-process; at market-max leverage (`scalper.ts:571-572`, BTC 40x) the 2.5% stop (`config.ts:508`) sits **beyond** the ~1.25% liquidation, so liquidation fires first. Proposal: exchange stop + leverage from `risk-sizing-from-stop`.
- `web/src/lib/trading/scalper.ts:418-440` — recovered scalps get a computed stop price but no exchange order. Proposal: place one on recovery.
- `web/src/lib/trading/engine.ts:2197-2210` — conviction path computes `liqApprox` only for the log line. Proposal: enforce the 2× ratio, refuse otherwise.
- `web/src/lib/trading/engine.ts:393-` — positions that disappear from HL (often liquidations) are reconciled after the fact. Proposal: tag liquidations explicitly (from the fill's `liquidation` field) so `burst-and-drawdown-limits` can react.

## Checklist for a reviewer

- [ ] Every open position has a resting reduce-only stop on HL (check `frontendOpenOrders`).
- [ ] No code path `continue`s past the stop check.
- [ ] `0.5 / leverage ≥ 2 × stopPct` for every open position.
- [ ] No stop was moved away from price.
