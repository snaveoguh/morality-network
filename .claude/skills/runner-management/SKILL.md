---
name: runner-management
description: Exit rule for winning trades on the pooter.world Hyperliquid agents: take a partial profit at 1R to 1.5R, move the stop to breakeven plus fees, and trail the rest by ATR or structure with no fixed cap. Load before changing take-profit tiers, trailing stops, breakeven logic or max-hold in web/src/lib/trading/engine.ts or scalper.ts, and when reviewing a trade that was closed early or gave back its gains. PROPOSAL: nothing here is live until Hugo approves.
---

# runner-management

Status: **proposal (2026-12-19).** No live changes until Hugo approves.

R = the trade's initial risk = entry-to-stop distance (from `risk-sizing-from-stop`). Everything here is measured in R and in **price** space, not leveraged PnL.

## When it applies

Any open position that moves in our favour.

## The rule

1. **At +1.0R** (swing) / **+1.0R** (scalp): take **50%** off with a resting reduce-only maker limit placed at open (`maker-first-execution`).
2. **When the partial fills:** move the stop on the rest to **breakeven + round-trip fees** (entry ± 0.10%). From here the trade cannot lose money.
3. **Trail the remainder** with whichever is *tighter* of:
   - a chandelier stop: highest high since entry − **3 × ATR14(1h)** (long; mirror for shorts), or
   - the last confirmed swing low (1h) − 0.2% buffer.
   The trail only tightens.
4. **Optional second partial** at **+2.5R**: take another 25%, keep trailing the last 25%.
5. **No fixed final take-profit** on the remainder. The trail or max-hold ends it.
6. **Before 1R, do nothing.** No early exits on small profits and no tightening before the partial; the evidence says early moves against us are normal.

## Why (evidence)

- **Shakeouts are real:** 84% of 736 BTC positions cut at a loss revisited entry within 24h. Tight management before 1R throws away trades that would have worked.
- **Missed runners were +9–19%**, and they first went **2–4% against him**. With a 4% stop, a +12% runner is **+3R**. Taking all of it at a fixed small TP caps those trades; never taking any leaves the 1R gain exposed.
- Average loss is now **$12–13** (down from $26–48) and win rate **54–64%** (up from 47%). Locking 0.5R at 1R and moving to breakeven lifts the win rate's cash value without cutting the runners.
- Moving to breakeven after the partial removes the worst case of the shakeout pattern: a winner that turns into a full loss.

## Parameter values (proposed defaults)

| Parameter | Trader engine | Scalper |
|---|---|---|
| First partial | **50% at +1.0R** (allow 1.0–1.5R) | 50% at +1.0R |
| Stop after first partial | breakeven + 0.10% | breakeven + 0.06% |
| Trail method | chandelier 3 × ATR14 (1h) or 1h swing − 0.2%, whichever is tighter | 2 × ATR14 (5m) or 5m swing − 0.1% |
| Trail activation | after first partial fills | after first partial fills |
| Second partial | 25% at +2.5R | none |
| Final TP | none (trail ends it) | 3R cap (scalps are short-lived) |
| Max hold | 7 days (unchanged) | 2 hours (unchanged), then trail at 1 × ATR(5m) for 15 min, then close |

## Maps to (proposal only; no code changed)

- `web/src/lib/trading/engine.ts:995-1004` — scaled take-profit closes **25% at TP×1, ×1.5, ×2 and all at ×3** of `takeProfitPct`, which is a leveraged-PnL fraction (`config.ts:308`, 0.30; or `TRADER_TP_PRICE_PCT` × leverage with price stops). No tier is tied to the stop distance, and the comment notes tiers are tracked "via highWaterMark as proxy". Proposal: tiers in R from the stored stop (`1R: 50%`, `2.5R: 25%`), with taken tiers stored on the position.
- `web/src/lib/trading/engine.ts:886-925` — trailing stop as a fixed % retrace from the high/low water mark: `TRADER_TRAILING_STOP_PCT` 0.08 leveraged (`config.ts:312`) = 0.4% price at 20x, 0.2% at 40x; activates at `TRADER_TRAILING_STOP_ACTIVATION_PCT` 0.04 leveraged (`config.ts:313`) = 0.2% at 20x. That trails far inside normal noise and activates almost immediately. Proposal: ATR/structure trail that activates only after the 1R partial.
- No breakeven move exists in `engine.ts` or `scalper.ts`. Proposal: on first-partial fill, replace the exchange stop (`never-no-stop`) at entry ± fees.
- `web/src/lib/trading/engine.ts:2041-2052` — stops/TP/trail stored per position as leveraged fractions. Proposal: store `stopPriceUsd`, `riskR` (price distance) and `tiersTaken` instead.
- `web/src/lib/trading/config.ts:342-357` — conviction: trail 5% price, TP off. That is already close to this rule for the remainder; proposal adds the 1R partial and breakeven.
- `web/src/lib/trading/scalper.ts:706-722` — scalper exits at a fixed TP (`SCALPER_TAKE_PROFIT_PCT` 8%, `config.ts:509`) or stop, else timeout (`scalper.ts:726-736`, 2 h). An 8% TP on a 1m scalp almost never fills, so most scalps end on stop or timeout. Proposal: the scalper column above.

## Checklist for a reviewer

- [ ] Partial at 1R exists as a resting maker order.
- [ ] After it fills, the stop is at breakeven + fees on the exchange.
- [ ] The trail never loosens and never activates before 1R.
- [ ] Every exit is logged with its R multiple.
