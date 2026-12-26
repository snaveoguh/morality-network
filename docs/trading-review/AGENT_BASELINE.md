# Hyperliquid trading agent: how it works and how it has actually performed

**Date:** 2026-12-19 · **Scope:** read-only review. No orders, deploys, env, config or contract changes.
**Data:** Hyperliquid public info API (`userFillsByTime`, `userFunding`, `userNonFundingLedgerUpdates`, `clearinghouseState`), pulled 2026-12-19 ~22:00 UTC. Scripts: [`scripts/`](scripts/).

The baseline uses the same metrics as Hugo's own 2-year review (volume, fees, fee bps, maker share, PnL before fees, gross edge in bps per dollar traded, liquidations, win rate, average win and loss), so the two can be compared row for row.

---

## TL;DR

- **Lifetime, both accounts:** $152.6k traded, **$67.74 fees (4.44 bps, 100% taker)**, $82.22 PnL before fees (**5.4 bps gross edge**), −$0.30 funding, **+$14.18 net (0.9 bps)** on roughly $350 of capital. **Zero liquidations.**
- **Per dollar, its gross edge is about the same as Hugo's recent 5–6 bps.** The fee drag is the same 4.5 bps too, because it never makes a maker fill. It has no liquidation tail at all, the thing that cost Hugo 77% of his losses. The catch: the samples are tiny and the current config is losing money.
- **The current config is losing.** Since the 8 Dec stop change (4% price stop, 5x, $65 positions; GRAPEVINE node 109): 46 positions, 43% win rate, **−$13.19 net, −$10.63 before fees**. On the 2% stop before it: 73 positions, +$20.34. Neither result is statistically different from zero (95% CI on mean $/trade: −1.04…+0.47 and −0.33…+0.88).
- **The only stretch with a measurable edge:** Aug–Oct 2026 on the old account at 3x: 279 positions, +$76, mean +$0.27/trade, 95% CI +0.03…+0.52.
- **Top 5 weaknesses** (detail in §5): (1) 100% taker, so fees eat half the gross edge; (2) stops are software-only, polled every 2 min and **disabled for the first hour**, so stops overshoot; (3) payoff ratio of about 1.2 at a ~47% win rate, which is break-even before fees; (4) dangerous code defaults (40x max, 20x floor in Kelly, a scalper at market-max leverage with its stop beyond liquidation) that depend entirely on env overrides; (5) no equity-based drawdown kill switch, and correlated crypto-beta books of up to 6–10 positions.

---

## 1. Accounts

| Account | Role | Active | Fills | How found |
|---|---|---|---|---|
| `0x38501DEB0984E651fE5275359904C76e6F7f764d` | Old trader wallet (key was `AGENT_PRIVATE_KEY` on Railway) | 2026-03-11 → 2026-10-22 | 4,618 | Default in `web/scripts/reconcile-hl-fills.mjs:21`, `enrich-closes-from-fills.mjs:18`; GRAPEVINE node 73 (closed out and retired after the Railway breach) |
| `0x6fe22f13c992cda8aaac9086ab6bb59802a91e42` | Current master account; trades are signed by agent key `0xAbf67A13…f4aa` | 2026-12-04 → now | 316 | GRAPEVINE node 93 names the agent address; HL `userRole` on it returns this master. Node 109 confirms "main wallet `0x6Fe2…1e42`" |

- **Both accounts hold agent trades only.** All deposits came from `0xae47…5fed` (the nocguild Safe owner). The old account received $347.38 and returned $354.56 on 22 Oct: **+$7.18, which matches the +$7.19 net computed from fills**. The new account received $351 between 4 and 5 Dec. At pull time its value was $358.15, with 5 open positions (BTC, ETH, AVAX and LINK long; SOL short), each at 5x cross and $64–67 notional. The rebuilt positions match the live book exactly.
- `userFills` returns at most the 10,000 most recent fills. Neither account comes near that, so the history is complete.
- Not covered: the Base spot venue and any vault-rail flows. The HL fills are the source of truth for PnL.

## 2. How the agents work

### 2.1 Processes

| Process | What it is | On/off switch | Status per docs |
|---|---|---|---|
| **Trader engine** (`web/src/lib/trading/engine.ts`) | The main agent. Composite signal → Kelly sizing → HL perp order; software exit loop | `WORKER_TASKS` contains `trader` and `TRADER_EXECUTION_MODE=worker` (`web/src/worker/index.ts:338`); `TRADER_DRY_RUN` (`config.ts:273`, default **true**) | Live on `pooter-indexer / pooter-agent-worker` (GRAPEVINE 109, 119) |
| **Scalper** (`trading/scalper.ts`, `agents/scalper/index.ts`) | WebSocket candle/volume/VWAP breakout scalps | `SCALPER_ENABLED` (`config.ts:501`, default false) | No evidence it is on. No `scalp:` signal sources are visible in fills |
| **Scout** (`trading/scout.ts`) | Single-signal momentum test bot | `SCOUT_ENABLED` + `WORKER_TASKS` contains `scout` (`scout.ts:97`), dry-run by default (`:98`) | Off |
| **HLStrategyManager.sol** | Vault-rail bookkeeping: operator releases route funds to a hot wallet, records deployment, pulls back (`contracts/src/HLStrategyManager.sol:74-134`) | `onlyOperator`, `whenNotPaused` | **No trading risk limits on-chain**. It doesn't cap leverage, size or drawdown. AGENTS.md:31 says "never hold more than `maxAllocationBps` of vault assets", but nothing in the trader enforces it |

Cycle: the trader runs every `WORKER_TRADER_INTERVAL_MS`, default **120 s** (`worker/index.ts:564`).

### 2.2 Signal generation (entries)

`engine.ts:1539-1860` (`tryOpenHyperliquidPosition`):

1. It loops over `HYPERLIQUID_WATCH_MARKETS` (default 19 crypto markets plus HIP-3 `xyz:` markets when `HYPERLIQUID_BUILDER_DEXES=xyz`; `config.ts:371-372`) and skips index tickers on `TRADER_HL_SIGNAL_BLOCKLIST` (`engine.ts:1549`).
2. Per market it pulls: **technical** (15m candles, 100 bars; RSI/EMA/Bollinger/Ichimoku, `technical.ts`), **news** (aggregated editorial/market signals, `signals.ts`; dropped if contradiction is above 0.7), an **LLM pattern** call (only if technical is directional), **market data**, **wallet flow** and **web intelligence**. If technical is neutral and there is no news, it skips the market without any LLM spend (`engine.ts:1696`).
3. **Composite** (`composite-signal.ts`): weighted vote with default weights tech 0.26 / pattern 0.20 / news 0.20 / market 0.14 / wallet 0.08 / web 0.12 (`:79-84`). At least **2 sources must agree** (`TRADER_MIN_COMPOSITE_AGREEMENT_COUNT`, `:227`). Confidence must reach `TRADER_MIN_SIGNAL_CONFIDENCE`, default **0.82** (`config.ts:311`). Autoresearch experiments can override only the weights (`autoresearch.ts:394`, applied at `engine.ts:1736`).
4. A **council deliberation** (LLM debate) can boost confidence, damp it, or **flip direction outright** if an opposing thesis scores above 0.6 quality (`engine.ts:1762-1825`).
5. The engine opens at most **one entry per cycle**: the market with the highest confidence (`engine.ts:1827-1833`, `maxNewEntriesPerCycle` `config.ts:304`). A `TRADER_DIRECTION_MODE` filter applies (`engine.ts:1851-1860`).
6. The conviction override (`TRADER_CONVICTION_*`, `config.ts:342-357`, `engine.ts:2172-2226`) bypasses Kelly, the position and portfolio caps and `TRADER_MAX_LEVERAGE`. It is **unarmed** (GRAPEVINE 31/37 trail; `TRADER_CONVICTION_SYMBOLS` unset).

### 2.3 Orders: maker vs taker

- Every order, entry and exit, is a **marketable limit with `tif: "FrontendMarket"`** (an IOC-style market order) at mid × (1 ± `TRADER_SLIPPAGE_BPS`), default **250 bps** (`hyperliquid.ts:1024-1045`, `config.ts:309`). Closes use `reduceOnly: true` (`engine.ts:1230-1238`).
- **There is no post-only or ALO path anywhere in the trader.** Measured result: **0 of 4,934 fills were maker** (`crossed=true` on every fill). Fee tier: 4.5 bps taker / 1.5 bps maker (`userFees`).
- No exchange-side TP/SL or trigger orders are placed. All exits are software (§2.5).

### 2.4 Leverage and position sizing

| Parameter | Code default | Where | Live value (per GRAPEVINE) |
|---|---|---|---|
| `TRADER_MAX_LEVERAGE` | **40** | `config.ts:310` | 5x (node 31: "5x max"; node 109: "5x leverage unchanged") |
| `HYPERLIQUID_DEFAULT_LEVERAGE` | **20** | `config.ts:368` | not documented |
| Kelly leverage | `max(defaultLeverage, floor(notional/equity))`, capped at max | `kelly.ts:208-215` | in effect always the cap (5x) |
| Price-stop leverage cap | `floor(1 / (3 × stop))` (4% → 8x) | `leverage.ts:9-21`, `engine.ts:1960-1966` | 5x binds |
| Margin mode | **cross** (isolated only for HIP-3 markets that require it) | `hyperliquid.ts:928-932` | cross 5x confirmed on the live book |
| `TRADER_MAX_POSITION_USD` | 150 | `config.ts:305` | **$65** (node 109; it was $100 on 6–8 Dec) |
| `TRADER_MAX_PORTFOLIO_USD` | 600 | `config.ts:306` | not documented since node 37 ($390) |
| `HYPERLIQUID_ENTRY_USD` × confidence multiplier (0.75–1.5) | 30 | `config.ts:369`, `engine.ts:1906-1916` | — |
| Kelly fraction | ¼ / ½ / ⅔ Kelly by trade count; cap 25%; ¼ if 20-trade drawdown > 15%; skip if raw Kelly ≤ 0 | `kelly.ts:104-201` | — |
| Exchange minimum | notional raised to HL's $10 minimum | `engine.ts:1917-1921` | — |
| Fee gate | skip unless `notional × conf × 1%` > 3 × 7 bps round-trip | `engine.ts:1925-1937` | — |

The requested notional is `min(Kelly notional, entryUsd × conviction multiplier, maxPositionUsd)` (`engine.ts:1909-1916`). **Kelly sizing divides by the leveraged `TRADER_STOP_LOSS_PCT`, not by the price stop** (`engine.ts:1887`; flagged in node 108 note (c)).

**Effective leverage actually used (measured):** each position's notional ÷ realised equity at open.

| Period | Exchange leverage setting | Median position notional / equity | Max | Portfolio notional / equity, median / p90 / max | Max concurrent positions |
|---|---|---|---|---|---|
| Old acct Mar–Apr | 40x (post-mortem) | 0.14–0.36x | 7.45x | — | — |
| Old acct, all | 40x → 3x | 0.22x | 7.45x | 0.87x / 1.65x / 12.5x | 10 |
| New acct, Dec | 5x | 0.18x | 0.32x | 0.90x / 1.58x / 1.94x | 6 |

The "5x" setting is the exchange margin setting. Real exposure is below 1x equity at the median and under 2x at the peak. The early-March 12.5x peak came when the account held only about $15.

### 2.5 Exits (all software, run inside the 120 s cycle)

The order inside `evaluateOpenPositions` (`engine.ts:780-1100`):

1. **Max hold** `TRADER_MAX_HOLD_MS`, default 7 days (`config.ts:316`, `engine.ts:793-803`).
2. **Min hold** `TRADER_MIN_HOLD_MS`, default **1 h** (`config.ts:317`). During that hour **every exit is skipped** except a "catastrophic" one at **−50% leveraged PnL**, which at 5x is a −10% price move (`engine.ts:806-826`).
3. **Signal reversal**: closes if age ≥ 10 min, |score| ≥ 0.65 and contradiction ≤ 0.3 against the position (`engine.ts:828-858`).
4. **Stop loss**: `stopLossPct / leverage` price move (`engine.ts:873-884`). In `TRADER_STOPS_MODE=price` the stop is stored × leverage, so the effective stop is a price stop (`engine.ts:2041-2052`, `config.ts:329-335`). Live: **4% price** since 8 Dec 17:26 UTC (2% before).
5. **Trailing stop**: activates at `TRADER_TRAIL_ACTIVATION_PRICE_PCT` (live 2.5%) and trails by `TRADER_TRAIL_PRICE_PCT` (live 2%) from the high- or low-water mark (`engine.ts:887-925`).
6. **Dynamic TP** at web-intel support and resistance levels: 25% partial at each level, refreshed every 20 min (`engine.ts:928-990`).
7. **Scaled TP**: 25% at TP×1, ×1.5 and ×2, then full close at ×3 (`engine.ts:995-1040`). Live TP is 8% price.
8. **Reconciliation**: any position missing from HL is marked closed (`engine.ts:393`).

Defaults if `TRADER_STOPS_MODE` is not `price`: stop 12% / TP 30% / trail 8% at 4% activation, **all in leveraged-PnL terms** (`config.ts:307-313`). At 40x that is a 0.3% price stop.

### 2.6 Liquidation buffer

- With price stops, leverage is capped so the rough liquidation distance (½ of 1/leverage) is at least 1.5× the stop (`leverage.ts`). At a 4% stop and 5x, liquidation sits about 10% away, so the buffer is about 2.5× the stop. This is cross margin, so actual liquidation depends on account-wide margin. The live SOL short shows `liquidationPx` 371.5 against an entry of 59.8, so it is nowhere near.
- **There is no buffer logic in leveraged mode or in the scalper.** The scalper uses `marketSnapshot.maxLeverage` (**40x on BTC**) with a 2.5% price stop (`scalper.ts:572`, `config.ts:508-511`). At 40x, liquidation is about 1.25% away, so **its stop sits beyond liquidation**.

### 2.7 Frequency limits, cooldowns and kill switches

| Control | Value | Where |
|---|---|---|
| Max open positions | `TRADER_MAX_OPEN_POSITIONS` default 2 (live was 4–6 per nodes 37/41) | `config.ts:303`, `engine.ts:1545` |
| New entries per cycle | 1 | `config.ts:304`, `engine.ts:281` |
| Same-symbol re-entry cooldown | 10 min after close, keyed by underlying | `engine.ts:1603-1608` |
| Global engine+scalper lock | 10 min (`GLOBAL_POSITION_COOLDOWN_MS`) | `global-position-lock.ts:10,113` |
| Per-symbol performance gate | last 5 trades: ≥3 trades and net < −$2, or 3-loss streak → 48 h stand-down, then one probe | `config.ts:319-325`, `engine.ts:1612-1623` |
| Circuit breaker | `TRADER_CIRCUIT_BREAKER_LOSSES` default 2 consecutive losses → `TRADER_CIRCUIT_BREAKER_PAUSE_MS` 1 h pause (exits still run); the streak resets after a served pause | `config.ts:314-315`, `engine.ts:200-226`, `kelly.ts:238-251` |
| Kelly skip | no trade when 70%-history-weighted raw Kelly ≤ 0 | `kelly.ts:173-189` |
| Live gate | account value ≥ `HYPERLIQUID_MIN_ACCOUNT_VALUE_USD` (100); market available | `engine.ts:745-765`, `config.ts:370` |
| Hard kill | `TRADER_DRY_RUN=true`, `TRADER_EXECUTION_MODE≠worker`, remove `trader` from `WORKER_TASKS`; per-symbol kill: `TRADER_SYMBOL_GATE_MIN_TRADES=999` (node 41 trail) | as above |
| Autoresearch | an LLM proposes param tweaks within bounds (stop 5–25%, lev 1–20, `autoresearch.ts:162-166`); only the signal **weights** reach live trading | `autoresearch.ts:394` |

**Missing:** no daily or equity-drawdown limit, no portfolio-level exposure cap in net or beta terms (only the gross-notional `maxPortfolioUsd`), and no correlation limit across longs. Circuit-breaker state lives in process memory (`engine.ts:148-150`), so it resets on every restart.

## 3. Measured performance

### 3.1 Headline, compared with Hugo's own trading

| Metric | Hugo, 2 yrs (from the earlier session) | Agent, lifetime | Agent, Aug–Oct (old acct, 3x) | Agent, Dec (new acct, 5x) |
|---|---|---|---|---|
| Volume | $30.8M | $152.6k | $32.6k | $17.2k |
| Fees | $12.6k (≈4.1 bps) | $67.74 (4.44 bps) | $13.80 (4.24 bps) | $7.75 (4.50 bps) |
| Maker share of volume | 9% overall → 15–22% recently | **0%** | 0% | 0% |
| PnL before fees | +$9.8k normal trades, −$8.7k liquidations | +$82.22 | +$90.74 | +$14.70 |
| Gross edge (PnL before fees / volume) | ~0 → **5–6 bps** | 5.4 bps | 27.9 bps | 8.5 bps |
| Funding | — | −$0.30 | −$1.12 | +$0.05 |
| Net PnL | — | **+$14.18** (0.9 bps) | +$75.82 | +$7.00 realised (+$1.16 unrealised) |
| Liquidations | 26–46 fills/qtr at 40x, 77% of total loss | **0** | 0 | 0 |
| Win rate (closing fills) | 47% → 54–64% | 48% | 54% / 64% / 45% by month | 55% |
| Avg win / avg loss per closing fill | avg loss $26–48 → $12–13 | $0.35 / −$0.27 | ≈$1.4 / −$1.2 | $1.49 / −$1.63 |
| Stop | none | software 0.3–4% price (see 2.5) | ≈2.7% price | 2% then 4% price |

**Reading it:** per dollar traded, the agent's gross edge (5–9 bps lifetime and in Dec, 28 bps in the good Aug–Oct stretch) is in the same range as Hugo's recent 5–6 bps or above it. It pays the same ~4.5 bps in fees because it is 100% taker, where Hugo has reached 15–22% maker. It has none of the liquidation tail that cost Hugo most of his losses, because effective leverage is below 1x and every position has a stop. **But the dollar amounts are 1/200 of Hugo's, and the last ~2 weeks are negative before fees**, so "the agent trades as well as Hugo" is not established either way.

### 3.2 Old account `0x3850…764d`, by month (fill level)

| Month | Fills | Volume $ | Fees $ | Funding $ | PnL before fees $ | Net PnL $ | Fee bps | Gross edge bps | Net bps | Maker % | Liqs | Win rate | Avg win $ | Avg loss $ |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 2026-03 | 2549 | 73,327 | 33.00 | +0.15 | −9.67 | −42.51 | 4.50 | −1.3 | −5.8 | 0% | 0 | 46% | 0.08 | −0.08 |
| 2026-04 | 1205 | 24,107 | 10.85 | +0.38 | −15.42 | −25.89 | 4.50 | −6.4 | −10.7 | 0% | 0 | 46% | 0.08 | −0.12 |
| 2026-05 | 49 | 1,342 | 0.60 | −0.08 | −9.06 | −9.74 | 4.50 | −67.5 | −72.6 | 0% | 0 | 36% | 0.68 | −0.95 |
| 2026-06 | 82 | 1,143 | 0.51 | +0.06 | +7.18 | +6.72 | 4.50 | +62.8 | +58.8 | 0% | 0 | 60% | 0.55 | −0.39 |
| 2026-07 | 53 | 2,870 | 1.22 | +0.25 | +3.75 | +2.78 | 4.26 | +13.1 | +9.7 | 0% | 0 | 54% | 1.49 | −1.43 |
| 2026-08 | 195 | 7,600 | 3.15 | +0.08 | +19.52 | +16.46 | 4.14 | +25.7 | +21.7 | 0% | 0 | 54% | 1.29 | −1.08 |
| 2026-09 | 287 | 14,638 | 6.26 | −0.58 | +64.34 | +57.50 | 4.28 | +44.0 | +39.3 | 0% | 0 | 64% | 1.39 | −1.38 |
| 2026-10 | 198 | 10,315 | 4.39 | −0.62 | +6.88 | +1.86 | 4.26 | +6.7 | +1.8 | 0% | 0 | 45% | 1.46 | −1.08 |
| **Total** | 4618 | 135,344 | 59.98 | −0.35 | +67.52 | +7.19 | 4.43 | +5.0 | +0.5 | 0% | 0 | 48% | 0.35 | −0.27 |

Win rate and averages are per fill with non-zero `closedPnl`, the same unit as Hugo's analysis.

### 3.3 New account `0x6fe2…1e42` (fill level)

| Month | Fills | Volume $ | Fees $ | Funding $ | PnL before fees $ | Net PnL $ | Fee bps | Gross edge bps | Net bps | Maker % | Liqs | Win rate | Avg win $ | Avg loss $ |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 2026-12 (4–19 Dec) | 316 | 17,227 | 7.75 | +0.05 | +14.70 | +7.00 | 4.50 | +8.5 | +4.1 | 0% | 0 | 55% | 1.49 | −1.63 |

### 3.4 Positions rebuilt (open → flat), by month opened

A position starts when a coin's size leaves zero and ends when it returns to zero; a flip counts as close plus open. Net = closedPnl − fees + funding received while open. "Avg loss price move" is the average adverse move from average entry to average exit on losing positions, i.e. the realised stop distance.

| Account | Month | Positions | Win rate (net) | Avg win $ | Avg loss $ | Payoff | Net $ | Avg notional $ | Median eff. lev | Max eff. lev | Avg loss price move | Median hold (min) |
|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| old | 2026-03 | 1048 | 23% | 0.13 | −0.09 | 1.42 | −42.60 | 34 | 0.36x | 7.45x | 0.30% | 5 |
| old | 2026-04 | 511 | 16% | 0.22 | −0.10 | 2.12 | −26.00 | 22 | 0.14x | 0.67x | 0.34% | 5 |
| old | 2026-05 | 23 | 30% | 0.85 | −0.98 | 0.87 | −9.70 | 29 | 0.17x | 0.34x | 2.85% | 1661 |
| old | 2026-06 | 39 | 56% | 0.61 | −0.40 | 1.54 | +6.72 | 15 | 0.08x | 0.23x | 2.80% | 183 |
| old | 2026-07 | 25 | 48% | 1.89 | −1.54 | 1.23 | +2.64 | 62 | 0.25x | 0.97x | 2.56% | 2622 |
| old | 2026-08 | 81 | 51% | 1.68 | −1.33 | 1.26 | +15.69 | 47 | 0.24x | 0.26x | 2.78% | 1241 |
| old | 2026-09 | 116 | 57% | 2.13 | −1.58 | 1.34 | +61.25 | 62 | 0.20x | 0.23x | 2.40% | 1109 |
| old | 2026-10 | 82 | 37% | 2.23 | −1.30 | 1.72 | −0.63 | 62 | 0.18x | 0.20x | 1.99% | 747 |
| new | 4–8 Dec (2% stop, $100) | 73 | 49% | 2.44 | −1.82 | 1.34 | +20.34 | 75 | — | — | 2.26% | 195 |
| new | 8–19 Dec (4% stop, $65) | 46 | 43% | 2.28 | −2.26 | 1.01 | **−13.19** | 65 | — | — | 4.04% | 1027 |
| **old total** | | 1925 | 26% | 0.73 | −0.26 | 2.85 | +7.38 | 34 | 0.22x | 7.45x | 0.70% | 5 |
| **new total** | | 119 | 47% | 2.38 | −2.00 | 1.19 | +7.15 | 71 | 0.18x | 0.32x | 2.78% | 304 |

By quarter (positions, for Hugo's quarterly view): Q1 −$42.60 (1048 pos, 23% win, gross −1.3 bps) · Q2 −$28.97 (573, 20%, −6.7 bps) · Q3 **+$79.58** (222, 54%, **+35.8 bps**) · Q4 old acct −$0.63 (82, 37%, +4.1 bps) · Q4 new acct +$7.15 (119, 47%, +8.7 bps).

**Statistical confidence (mean net $/position, 95% CI):**
- Aug–Oct (old acct), 279 positions: **+0.27 (+0.03 … +0.52)**. The only window where the edge is distinguishable from zero.
- Dec, before 8 Dec: +0.28 (−0.33 … +0.88).
- Dec, after 8 Dec (current config): **−0.29 (−1.04 … +0.47)**.

### 3.5 Where the money went

**By holding time (old account):**

| Hold | Positions | Net $ | Fees $ | Win rate |
|---|--:|--:|--:|--:|
| < 10 min | 1288 | −33.89 | 34.29 | 17% |
| 10–60 min | 56 | −3.28 | 1.92 | 23% |
| 1–4 h | 125 | −45.36 | 5.29 | 30% |
| 4–24 h | 291 | +26.63 | 11.12 | 49% |
| > 24 h | 165 | **+63.28** | 7.36 | 55% |

The March–April era (dev and prod bots fighting over one wallet at 40x, per `POST_MORTEM_TRADING_BOT.md`) churned 1,288 sub-10-minute positions whose entire loss equals their fees. Since the 1 h min-hold, nothing closes under 60 min. On the new account: 1–4 h +$0.97, 4–24 h +$4.11, >24 h +$2.06.

**By direction:** old acct longs +$0.88 (1516 positions, 23% win) and shorts +$6.51 (409, 38%). New acct longs **−$20.19** (46, 41%) and shorts +$27.34 (73, 51%). All 5 positions open at pull time are 4 longs and 1 short.

**By coin:** old acct worst: ETH −$24.44 (596 pos), BTC −$9.56, HYPE −$7.52, AVAX −$7.25; best: TAO +$28.96, ZEC +$18.10, LINK +$17.93, xyz:NVDA +$11.50. New acct worst: XRP −$7.61, LINK −$6.70, PAXG −$3.27; best: SOL +$9.05, AVAX +$8.82, ETH +$7.48.

**Biggest single losses:** old TAO short −$4.34 (−2.8% move, $150 notional, 20 Jul), DOGE long −$3.58; new ZEC short −$3.02 (−4.6%), ZEC long −$2.95 (−4.2%). No position lost more than $4.34.

## 4. Stop behaviour, measured

- **2% stop period (4–8 Dec):** median realised loss 2.26% of price, p90 2.94%, max 3.59%. **18 of 37 losers exited more than 0.5 pp past the 2% stop**, and most of those closed 61–244 min after entry. That fits the 1 h min-hold blocking the stop and then the 120 s poll catching it late.
- **4% stop period (8–19 Dec):** median loss 4.04%, p90 4.20%, max 4.60%. Overshoot is now small (1 of 26 beyond 4.5%), because 4% is rarely hit inside the first hour.
- **Old account Aug–Oct:** median loss 2.71%, p90 3.03%, max 4.0%.
- **Winners vs losers:** in Dec, the median winning move was 2.86% against a median losing move of 2.81%. After 8 Dec: wins +3.21% against losses −4.04%, at a 43% win rate. The wider stop raised the loss per trade without raising the win rate.

## 5. Top 5 weaknesses

1. **All taker, no maker path, so fees eat roughly half the edge.** Every fill crossed the spread (`FrontendMarket` IOC with 250 bps slippage, `hyperliquid.ts:1024-1045`). Lifetime fees are $67.74 against $82.22 gross (82%). In Dec, $7.75 against $14.70 (53%). Hugo got to 15–22% maker. Even half of entries posted ALO at 1.5 bps would cut fees about 30%.
2. **Stops are software-only and switched off for the first hour.** There are no exchange trigger orders. Exits run only inside the 120 s worker cycle, and `TRADER_MIN_HOLD_MS` (1 h) suppresses every exit except a −50%-of-margin "catastrophic" one, which is −10% of price at 5x (`engine.ts:806-826`). Measured: half the losers on the 2% stop closed 0.5–1.6 pp beyond it. If the worker is down or the HL API is unreachable, nothing protects open positions, and the margin is cross.
3. **No demonstrated edge in the current config.** Payoff ≈1.0–1.2 at a 43–49% win rate is break-even before 4.5 bps of fees. After 8 Dec it is −$13.19 and negative even before fees. Only Aug–Oct (279 trades) shows an edge whose CI excludes zero. The entry stack (6 sources, an LLM council that can flip direction, one best pick per 2 min) has no out-of-sample record. Node 109 itself says "the entry signals are the real problem".
4. **The risk sits in env overrides, and the code defaults are dangerous.** Code defaults: `TRADER_MAX_LEVERAGE` 40, `HYPERLIQUID_DEFAULT_LEVERAGE` 20, and Kelly floors leverage at the default (`kelly.ts:208-215`). Default stops are in leveraged-PnL terms (12% = 0.3% price at 40x). The **scalper uses market-max leverage (40x BTC) with a 2.5% stop, beyond its ~1.25% liquidation distance** (`scalper.ts:572`). Kelly sizes off the leveraged stop, not the price stop. Losing or mis-scoping one env var (as in the March dev/prod collision) puts the bot back at 20–40x.
5. **No equity-level kill switch; correlated book.** The circuit breaker counts consecutive losses only (default 2 → 1 h pause, held in memory and reset on restart). There is no daily loss limit, no drawdown-from-peak stop and no net-exposure or correlation cap. The book has held up to 6 (new) and 10 (old) positions at once, mostly the same crypto beta: today 4 of 5 positions are alt or major longs, and Dec longs lost $20 while shorts made $27. `HLStrategyManager.sol` holds no risk limits, and the `maxAllocationBps` rule in AGENTS.md:31 is not enforced in the trader.

Also worth knowing:
- The Kelly journal reads the store's `pnlUsd`, which before node 54 was leverage-inflated. Any book that mixes eras skews Kelly.
- The council-override path can trade against the composite signal at 0.8 × quality confidence (`engine.ts:1790-1800`).
- There is no explicit exit reason in the fills, so splitting stop-outs from trail and TP exits needs `pooter.trade_decisions` (DATABASE_URL), which this review did not use.

## 6. Method and caveats

- Fills were chained within identical timestamps by `startPosition` so that partial fills rebuild correctly. The rebuilt open positions match `clearinghouseState` exactly.
- Equity for effective leverage = net external deposits (`send` in/out on the ledger) + Σ closedPnl − Σ fees + Σ funding up to that moment. This is realised equity: it ignores unrealised PnL, which is small at these sizes.
- Funding is attributed to a position by coin and time window, so the position totals differ by cents from the fill totals.
- Win rate is given two ways: per closing fill (to match Hugo) and per position net of fees. Old-account per-position win rates look low (26%) because the March–April churn produced hundreds of tiny fee-only losers.
- Live env values are taken from GRAPEVINE (nodes 31, 37, 41, 108, 109) and the live HL leverage. Railway variables were not read, so `TRADER_MAX_OPEN_POSITIONS`, `TRADER_MAX_PORTFOLIO_USD`, `TRADER_MIN_HOLD_MS` and `WORKER_TRADER_INTERVAL_MS` are assumed at code default or last documented value.
- Re-run: `python3 docs/trading-review/scripts/fetch.py <addr> <dir>` → `analyze.py <dir> <addr>` → `tables.py` (edit its paths). Public endpoints only, no keys.
