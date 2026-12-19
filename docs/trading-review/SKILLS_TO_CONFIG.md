# Trading skills → config and code: current vs proposed

Status: **proposal, 2026-12-19.** This document changes nothing. Every row is a change Hugo can approve, reject or adjust. Line numbers are against `dev` at `7f0464f` (the trading files are identical on `main` at `dc3ac4b`).

Skills live in `.claude/skills/<name>/SKILL.md`, the same convention as `pooter-brand`. The trading agents do not read markdown at runtime (they read env-driven config from `web/src/lib/trading/config.ts`), so these skills guide the Claude sessions and humans who change that code and review trades. A rule becomes real only when the matching row below ships.

## Evidence these rules rest on

Hugo's 7,244 Hyperliquid fills, Dec 2024 to Dec 2026: $30.8M volume; fees $12,557 (91% taker, avg 4.1 bps; all-maker ≈ $4.6k). Ordinary trades +$9,804 before fees, −$2,552 after. Liquidations: 167 fills, −$8,742 = 77% of the −$11.3k total; 4–6 per quarter before 40x-no-stop, 26–46 after. Edge before fees rose 0.3 → 5–6 bps; win rate 47% → 54–64%; avg loss $26–48 → $12–13; maker share 0% → 15–22%. BTC replay: 84% of 736 cut-loss positions revisited entry within 24h, but holding them all with no stop loses $27.1k (24h) / $40.9k (7d) vs $20.8k actual. 126 liquidated BTC positions: median 7-day worst adverse move 5.2% (p90 14.3%); 7-day survival 4 at 40x, 62 at 10x, 104 at 5x, 119 at 3x. Missed runners (+9–19%) first went 2–4% against.

## Biggest gaps found while reading the code

1. **The scalper's stop sits beyond its liquidation price.** It uses the market max leverage (BTC 40x, `scalper.ts:571-572`) with a 2.5% stop (`config.ts:508`); liquidation is ≈1.25% away. Liquidation fires first.
2. **The first hour has no real stop.** `minHoldMs` = 1h (`config.ts:317`) skips every exit except a −50% leveraged-PnL "catastrophic" close (`engine.ts:805-826`), which at 40x is ≈ the liquidation price.
3. **No stop is ever on the exchange.** The order builder (`hyperliquid.ts:1033-1050`) only sends limit orders with `tif: "FrontendMarket"`; there is no trigger / `tpsl` order in the codebase. Stops are checked by the worker every 120 s (`worker/index.ts:564`).
4. **Every order is a taker order** with a 250 bps slippage limit (`config.ts:309`, `hyperliquid.ts:1023-1043`).
5. **Kelly mixes units and floors leverage.** `engine.ts:1887` passes the leveraged-PnL stop (0.12) as a price distance, and `kelly.ts:209-215` never lets leverage go below the default (20x).
6. **No daily/weekly loss limit, fill cap or liquidation cooldown.** The circuit breaker is 2 losses → 1h, engine-only (`config.ts:314-315`, `engine.ts:200-224`).

## Table

| Skill | Rule | Current behaviour (file:line) | Proposed change |
|---|---|---|---|
| risk-sizing-from-stop | Stop first (structure/ATR), then size = risk / stop | Engine: fixed stop. Default leveraged mode: `TRADER_STOP_LOSS_PCT` 0.12 of leveraged PnL (`config.ts:307`) = 0.6% price at 20x, 0.3% at 40x. Price mode (off by default, `config.ts:329-335`): fixed 2.7%. Scalper: fixed 2.5% (`config.ts:508`). | Stop per trade = max(1h swing ± 0.2%, 2 × ATR14 1h), floor 2.5%, cap 7% (scalper: 5m, floor 0.8%, cap 2.5%). Turn on price mode; `TRADER_STOP_PRICE_PCT` becomes the floor. |
| risk-sizing-from-stop | Size = dollar risk / stop distance | Kelly: `riskBudget / stopDist` (`kelly.ts:204-206`) but fed `risk.stopLossPct` (leveraged units) at `engine.ts:1887`; then `min(kelly, entryUsd × conf, maxPositionUsd)` (`engine.ts:1908-1917`). Scalper: fixed `min($100, $150)` (`scalper.ts:566-569`). | Risk 0.5% of account per trade (max 1.0%; scalper 0.25%, max 0.5%). Pass the price-space stop to Kelly. New `TRADER_RISK_PER_TRADE_PCT`, `SCALPER_RISK_PER_TRADE_PCT`. |
| risk-sizing-from-stop | Leverage is an output, capped | `TRADER_MAX_LEVERAGE` 40 (`config.ts:310`); `HYPERLIQUID_DEFAULT_LEVERAGE` 20 (`config.ts:368`); Kelly floors leverage at the default (`kelly.ts:209-215`); scalper uses market max (`scalper.ts:571-572`). | Leverage = ceil(notional / margin budget), capped at **5x** (`TRADER_MAX_LEVERAGE=5`), default fallback 3. Remove the Kelly floor. Scalper uses the same capped function. |
| risk-sizing-from-stop | Liq distance ≥ 2 × stop | `genericOrderLeverage` caps at `1/(3·stop)` = liq ≥ 1.5× stop, only when price stops are on (`leverage.ts:18`). Conviction only logs `liqApprox` (`engine.ts:2210`). Scalper: no check. | `1/(4·stop)` via new `TRADER_LIQ_TO_STOP_RATIO=2`; apply to engine, conviction and scalper; skip if lev < 1. |
| risk-sizing-from-stop | No path bypasses sizing | Conviction sizes `account × 0.5 × lev` up to market max and bypasses Kelly, `maxPositionUsd` and the portfolio cap (`engine.ts:2197-2205`, `1940-1947`; `config.ts:342-357`). | Conviction may raise risk to ≤ 1.0% but goes through the same stop → size → capped leverage → liq check; no cap bypass. |
| maker-first-execution | Post-only entries | All orders `tif: "FrontendMarket"` (`hyperliquid.ts:1039-1043`); limit = mid × (1 ± 250 bps) (`hyperliquid.ts:1023-1028`, `config.ts:309`). Entry calls: `engine.ts:2082-2090`, `scalper.ts:575-594`. | New `tif` arg, default `"Alo"` at the touch for entries; re-quote 15 s × 8 (scalper 3 s × 5); max drift 0.3% (scalper 0.1%); unfilled → cancel, no trade. New `TRADER_ENTRY_TIF=alo`. |
| maker-first-execution | Taker only for stops | Closes (full `engine.ts:1230-1237`, partial `engine.ts:1313-1320`, scalper `closeScalp`) all taker with 250 bps slippage. | TP/partials as resting reduce-only `Alo`; trailing exits `Alo` then taker; stops taker. Split slippage: `TRADER_ENTRY_SLIPPAGE_BPS=10`, `TRADER_STOP_SLIPPAGE_BPS=50`. |
| maker-first-execution | Track maker share | Not tracked. Fee gate assumes 3.5 bps taker per side (`engine.ts:64-67`, `1926-1937`); real avg 4.1 bps. | Record `crossed` from HL fills in the journal; report maker share per agent/day/quarter; target ≥ 60% of fills; fee gate uses the planned TIF mix and real fee tier. |
| never-no-stop | Stop on the exchange at open | Client-side only: engine per 120 s cycle (`engine.ts:873-884`, `worker/index.ts:564`); scalper vs WS mid (`scalper.ts:706-722`). No trigger orders anywhere. | After entry fill, place reduce-only stop-market trigger (`tpsl: "sl"`) within 5 s; retry once, else flatten. Client check stays as backup. |
| never-no-stop | Nothing suppresses the stop | `minHoldMs` 1h (`config.ts:317`) skips all exits except −50% leveraged PnL (`engine.ts:805-826`). | Run the stop check before the min-hold `continue`; min hold blocks only TP and signal-reversal. |
| never-no-stop | Stop inside liquidation | Scalper 2.5% stop at 40x (liq ≈ 1.25%) (`scalper.ts:571-572`, `597-599`). | Enforce liq ≥ 2 × stop for every open, incl. scalper and conviction. |
| never-no-stop | Recovered positions get a stop | Scalper recovery computes a stop price only in memory (`scalper.ts:418-440`); engine relies on its cycle. | On restart, place an exchange stop for any open position without one. |
| never-no-stop | Stops only tighten | No explicit rule. | Cancel/replace only toward profit; log every move. |
| runner-management | Partial at 1–1.5R | Scaled TP 25% at TP×1/×1.5/×2, all at ×3, in leveraged-PnL units, tiers tracked "via highWaterMark as proxy" (`engine.ts:995-1004`; `config.ts:308` 0.30). Scalper: single fixed TP 8% (`config.ts:509`). | 50% at +1.0R as a resting maker limit; optional 25% at +2.5R; store `tiersTaken`. Scalper 50% at 1R, 3R cap. |
| runner-management | Stop to breakeven after partial | Not implemented. | On partial fill, replace exchange stop at entry ± 0.10% (scalper 0.06%). |
| runner-management | Trail the rest by ATR/structure | Fixed % trail: 0.08 leveraged (0.4% price at 20x) activating at 0.04 leveraged (0.2% at 20x) (`engine.ts:886-925`, `config.ts:312-313`). Conviction: 5% price trail, TP off (`config.ts:352-353`). | Chandelier 3 × ATR14(1h) or 1h swing − 0.2%, whichever is tighter, active only after the 1R partial; never loosens. Scalper 2 × ATR(5m). |
| runner-management | Hold limits | Engine max hold 7d (`config.ts:316`); scalper 2h timeout (`config.ts:513`, `scalper.ts:726-736`). | Keep 7d. Scalper: at timeout, 15-min 1 × ATR(5m) trail, then close. |
| burst-and-drawdown-limits | Entry / fill caps | 1 new entry per 2-min cycle (`config.ts:304`) ≈ up to 720/day; scalper 1h per-market cooldown, 1 open (`scalper.ts:474-477`); 10-min per-market lock in memory (`global-position-lock.ts:10`). | Account-wide, persisted: 12 entries / 24h, 3 / 1h, 60 fills / 24h. New `TRADER_MAX_ENTRIES_PER_DAY`, `TRADER_MAX_ENTRIES_PER_HOUR`, `TRADER_MAX_FILLS_PER_DAY`. |
| burst-and-drawdown-limits | Daily / weekly loss limits | None. | Daily −2% equity or −4R → stop till 00:00 UTC. Weekly −5% or −8R → stop till Monday + Hugo ack. New `TRADER_DAILY_LOSS_LIMIT_PCT`, `TRADER_WEEKLY_LOSS_LIMIT_PCT`. |
| burst-and-drawdown-limits | Cooldown after liquidation | None; liquidations are reconciled as disappeared positions (`engine.ts:393-`). | Detect liquidation fills; 72h no entries; leverage cap one step down (5x → 3x) for 7 days. New `TRADER_LIQUIDATION_COOLDOWN_MS=259200000`. |
| burst-and-drawdown-limits | Cooldown after N losses | 2 losses → 1h, engine-only (`config.ts:314-315`, `engine.ts:200-224`, `moral-gate.ts:204-224`); symbol gate 3-loss / −$2 → 48h (`config.ts:319-325`, `engine.ts:1613-1622`). | Account-wide 3 losses → 24h (matches AGENTS.md §III "3 consecutive losses"); symbol 2 losses → 24h. Shared with the scalper. New module `web/src/lib/trading/account-limits.ts`. |

## Suggested order of work (each behind a flag, dry-run on dev first)

1. `never-no-stop` (exchange stops, min-hold fix, scalper leverage) — removes the liquidation path, the 77%.
2. `risk-sizing-from-stop` (5x cap, liq ≥ 2× stop, risk-based size).
3. `burst-and-drawdown-limits` (liquidation cooldown, daily/weekly limits).
4. `maker-first-execution` (ALO entries, maker TPs, maker-share metric).
5. `runner-management` (1R partial, breakeven, ATR trail).

Each step: implement behind a new env flag defaulting to today's behaviour, run with `TRADER_DRY_RUN=true` on dev, replay against the fills dataset where possible, then Hugo flips the flag.
