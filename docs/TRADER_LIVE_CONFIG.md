# Trader live config: snapshot 2026-12-04

Read from Railway `pooter-indexer / production / pooter-agent-worker` (the live executor) on 2026-12-04. Secrets are left out. Re-read before you trust it, because these settings change without a code commit.

How it works and why the trader behaves this way: see `docs/TRADER.md` (signal map) and `docs/TRADER_PERFORMANCE_2026-12.md` (trade history), each on its own branch.

## Runtime
| Var | Value | Meaning |
|---|---|---|
| WORKER_TASKS | trader,swarm | this worker runs the trader |
| WORKER_TRADER_INTERVAL_MS | 60000 | one cycle a minute |
| TRADER_EXECUTION_MODE / VENUE | worker / hyperliquid-perp | |
| TRADER_DRY_RUN | false | real money |
| TRADER_POSITION_STORE_PATH | /tmp/pooter-trader-v6.json | the book is **v6** (memory said v5) |
| SCALPER_ENABLED | false | scalper is off, so every trade is the main engine |

## Entry gates and direction
| Var | Value |
|---|---|
| TRADER_DIRECTION_MODE | **both** (not long-only) |
| TRADER_MIN_SIGNAL_CONFIDENCE | 0.75 |
| TRADER_MIN_COMPOSITE_AGREEMENT_COUNT | 2 |
| TRADER_MIN_SCORE | 5 |
| SIGNAL_WEIGHT_TECHNICAL | 0.40 |
| SIGNAL_WEIGHT_MARKET_DATA | 0 (market-data votes switched off) |
| TRADER_CONVICTION_SYMBOLS | OFF (conviction override disarmed; its other values are left set) |

## Sizing and capacity
| Var | Value |
|---|---|
| HYPERLIQUID_DEFAULT_LEVERAGE | 3 |
| TRADER_MAX_LEVERAGE | 5 |
| TRADER_MAX_POSITION_USD | 65 |
| TRADER_MAX_OPEN_POSITIONS | **6** |
| TRADER_MAX_PORTFOLIO_USD | 390 (= 6 x 65) |
| TRADER_MAX_NEW_ENTRIES_PER_CYCLE | 1 |
| HYPERLIQUID_ENTRY_USD | 150 (capped to 65 by max position) |
| HYPERLIQUID_MIN_ACCOUNT_VALUE_USD | 69 |
| TRADER_SLIPPAGE_BPS | 100 |

## Exits (leveraged-PnL space: divide by 3x leverage to get the price move)
| Var | Value | Price move at 3x |
|---|---|---|
| TRADER_STOP_LOSS_PCT | 0.08 | ~2.7%, which matches the observed -2.6% to -2.8% losers |
| TRADER_TAKE_PROFIT_PCT | 0.20 | ~6.7% |
| TRADER_TRAILING_ACTIVATION_PCT | 0.04 | trailing starts after ~1.3% in profit |
| TRADER_TRAILING_STOP_PCT | 0.06 | gives back ~2% of price from the peak |

## Brakes
| Var | Value |
|---|---|
| TRADER_CIRCUIT_BREAKER_LOSSES | 3 |
| TRADER_CIRCUIT_BREAKER_PAUSE_MS | 3600000 (1h pause) |
| per-symbol cooldown / no-flip window | **no setting exists** (only the disabled scalper has `SCALPER_COOLDOWN_MS`) |

## Universe (17)
BTC, ETH, SOL, ZEC, PAXG, SPX, HYPE, XRP, DOGE, LINK, AVAX, TAO, xyz:TSLA, xyz:NVDA, xyz:AAPL, xyz:GOLD, xyz:SILVER (builder dex `xyz`). `TRADER_WATCH_MARKETS` mirrors `HYPERLIQUID_WATCH_MARKETS` and is believed unused by the engine.

## What the config alone tells us about the churn
1. **The bot is always fully invested.** It has 6 slots, takes 1 entry a minute, and has no cooldown. Any stop-out frees a slot, and the next minute's cycle fills it with whatever signal currently clears 0.75. That can be the same coin it just left, in either direction.
2. **Both directions are allowed on correlated coins**, and nothing in the config caps correlation. So long ETH with short SOL and AVAX at the same time is permitted.
3. **The stop is tight compared with normal price swings.** A 2.7% price stop on alts at 3x gets hit by ordinary hourly noise. Losers die in 1-2h while winners need 4-10h to reach the trailing exit.
4. **The circuit breaker barely slows it.** Three losses in a row pause trading for only 1h.
5. **Things that don't match earlier notes:** the book is v6 (not v5), direction is `both` (not long-only), and there are 6 slots (not 4).
