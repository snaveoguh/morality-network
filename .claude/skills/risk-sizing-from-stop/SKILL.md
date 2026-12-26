---
name: risk-sizing-from-stop
description: Position sizing rule for the pooter.world Hyperliquid perp agents (trader engine, scalper, conviction path). Pick the stop from market structure or ATR first, then size = dollar risk / stop distance; leverage is an output, capped, and the stop must sit well inside the liquidation price. Load before changing sizing, leverage, stop distance, Kelly or conviction logic in web/src/lib/trading/ or web/src/lib/agents/scalper/, and before reviewing any trade the agents open. PROPOSAL: nothing here is live until Hugo approves.
---

# risk-sizing-from-stop

Status: **proposal (2026-12-19).** Nothing in this skill changes live trading until Hugo approves it and the change ships through `dev` → `main`. The "Maps to" section lists code paths; it does not edit them.

## When it applies

Every new perp entry on Hyperliquid, by any agent: the trader engine's Kelly path, the conviction override and the scalper. Also when anyone (Claude session or human) changes leverage, stop distance or position size defaults.

## The rule

Order of decisions, always this order:

1. **Stop first.** Choose the stop price from market structure (beyond the last swing low/high that invalidates the idea) or from volatility (k × ATR), whichever is *further*. The stop must be outside the normal shakeout range for the timeframe.
2. **Dollar risk second.** Risk a fixed fraction of account value per trade.
3. **Size = dollar risk / stop distance.** `notionalUsd = riskUsd / stopPct`.
4. **Leverage is an output, then capped.** `leverage = ceil(notionalUsd / marginBudgetUsd)`, clamped to `min(configCap, marketMax, liqSafeCap)`. If the clamp makes the required margin bigger than the margin budget, **shrink the size**; never shrink the stop to fit.
5. **Liquidation check.** Estimated liquidation distance must be **≥ 2 × stop distance**. Using the repo's conservative estimate (isolated liq ≈ half of 1/leverage), that means `leverage ≤ 1 / (4 × stopPct)`. If it fails, reduce leverage; if leverage would go below 1, skip the trade.

## Why (evidence: Hugo's 7,244 Hyperliquid fills, Dec 2024 to Dec 2026)

- **Liquidations are most of the loss.** 167 liquidation fills lost $8,742, which is **77% of the total −$11.3k**. Ordinary trades made +$9,804 before fees.
- **Liquidations exploded with leverage.** 4–6 liquidation fills per quarter before the move to 40x with no stop; **26–46 per quarter after**.
- **The direction calls were mostly fine; the leverage killed them.** For 126 liquidated BTC positions, the median worst adverse move over the next 7 days was **5.2% (p90 14.3%)**. A 7-day hold would have survived for **4/126 at 40x, 62 at 10x, 104 at 5x, 119 at 3x**.
- **Missed runners (+9–19%) first went 2–4% against him.** A stop tighter than about 3–4% on a swing trade gets shaken out of exactly the trades that pay.
- **Stops still matter.** Holding all 736 cut-loss BTC positions with no stop would have lost $27.1k over 24h and $40.9k over 7d, against $20.8k actual. So: wider stop, smaller size, lower leverage, but always a stop.

## Parameter values (proposed defaults)

| Parameter | Trader engine (swing, 2-min cycle) | Scalper (1m candles) |
|---|---|---|
| Stop source | max(last 1h swing ± 0.2% buffer, 2.0 × ATR14 on 1h) | max(last 5m swing ± 0.1%, 1.5 × ATR14 on 5m) |
| Stop floor / cap (price %) | 2.5% / 7% | 0.8% / 2.5% |
| Risk per trade | **0.5% of account** (cold/warm Kelly), hard max **1.0%** | **0.25%** of account, hard max 0.5% |
| Leverage cap (config) | **5x** (Hugo's working level) | **5x** |
| Liquidation ratio | liq distance ≥ **2.0 ×** stop distance → `lev ≤ 1/(4·stop)` | same |
| Max notional per position | unchanged `TRADER_MAX_POSITION_USD` acts as an outer cap | unchanged `SCALPER_MAX_POSITION_USD` |
| If stop > cap | skip the trade (the setup is too wide for the account) | skip |

Worked example, $1,000 account, BTC long, 1h swing low 4% below entry:
risk = 0.5% × $1,000 = **$5**; notional = $5 / 0.04 = **$125**; liq-safe cap = 1/(4 × 0.04) = **6.25x** → config cap **5x** wins; margin = $125 / 5 = $25. A 4% stop loses $5 (plus ~$0.10 fees). At the old 40x the same $125 notional would have been liquidated at roughly a 1.25% move, before the stop.

Liq-safe leverage by stop distance (`1/(4·stop)`): 1% → 25x, 2% → 12x, 2.5% → 10x, 4% → 6x, 5% → 5x, 7% → 3x.

## Maps to (proposal only; no code changed)

- `web/src/lib/trading/leverage.ts:18` — `lev = Math.min(lev, 1 / (3 * args.stopPricePct))` gives liq ≥ **1.5×** stop. Proposal: `1 / (4 * stopPricePct)` (≥ 2×), driven by a new config `TRADER_LIQ_TO_STOP_RATIO` (default 2.0).
- `web/src/lib/trading/kelly.ts:204-206` — size = `riskBudgetUsd / stopDist`, which is the right shape, but `engine.ts:1887` passes `stopDistancePct: this.config.risk.stopLossPct` (0.12, a **leveraged-PnL** fraction, not a price distance). Proposal: pass the price-space stop chosen in step 1.
- `web/src/lib/trading/kelly.ts:209-215` — leverage is floored at `hyperliquid.defaultLeverage` (20) "never go below it". Proposal: remove the floor; leverage = notional / margin budget, capped.
- `web/src/lib/trading/config.ts:310` — `TRADER_MAX_LEVERAGE` default **40**. Proposal: 5.
- `web/src/lib/trading/config.ts:368` — `HYPERLIQUID_DEFAULT_LEVERAGE` default **20**. Proposal: 3 (used only as a fallback).
- `web/src/lib/trading/config.ts:329-335` — `priceStops.enabled` is off unless `TRADER_STOPS_MODE=price`; fixed `TRADER_STOP_PRICE_PCT` 2.7%. Proposal: price mode on, stop computed per trade from structure/ATR with the floors above; the fixed % becomes the floor.
- `web/src/lib/trading/engine.ts:1955-1967` — leverage chosen from Kelly's leverage or the default, then capped. Proposal: compute from notional/margin as in step 4.
- `web/src/lib/trading/engine.ts:2197-2205` + `config.ts:342-357` — conviction sizes as `account × marginFraction(0.5) × leverage` (up to market max) and bypasses Kelly, `maxPositionUsd` and the portfolio cap (`engine.ts:1939-1946`). Proposal: conviction may raise risk per trade to at most 1.0%, but must go through the same stop → size → capped leverage → liq-check path; no cap bypass.
- `web/src/lib/trading/scalper.ts:571-572` — `leverage = marketSnapshot.maxLeverage ?? defaultLeverage` (**BTC 40x**) with a 2.5% stop (`config.ts:508`). At 40x the liquidation is about 1.25% away, so **the scalper's stop sits beyond its liquidation price**. Proposal: scalper uses the same `genericOrderLeverage` cap with its own stop.
- `web/src/lib/trading/scalper.ts:566-569` — fixed notional `min(SCALPER_MAX_POSITION_USD, TRADER_MAX_POSITION_USD)`. Proposal: size from risk / stop.

## Checklist for a reviewer

- [ ] Stop chosen before size, from structure or ATR, not from a fixed % alone.
- [ ] `notional × stopPct ≈ riskUsd` (within rounding).
- [ ] `0.5 / leverage ≥ 2 × stopPct`.
- [ ] No path (conviction, scalper, recovery) opens with leverage it did not derive this way.
