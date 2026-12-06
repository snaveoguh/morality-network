# BTC runner mode

A separate trend-following slot inside the live Hyperliquid trader, built to
hold a large BTC move. The normal trader takes profit fast: TP tiers, a tight
trail, signal-reversal exits, a 7-day max hold and dynamic TP, so it cannot
hold a large trend. The runner does the opposite. It enters on a 4h breakout and
exits only when an ATR trailing stop is hit.

It is **off** unless `TRADER_RUNNER_ENABLED=true`, and **paper** unless you
also turn paper off (see "From paper to live").

Code: `web/src/lib/trading/runner-strategy.ts` (rules, no I/O),
`runner.ts` (state, cycle, isolation), `runner-hl.ts` (Hyperliquid and
Postgres wiring). Tests: `web/src/lib/__tests__/trader-runner.test.ts`.

## Where the rules come from

The rules are ported from the agent arena's **Runner** and **Pyramid** agents
(branch `feat/agent-arena`, `web/src/lib/arena/agents.ts`). In the arena's
six-year backtest, these trend followers were the only strategies that beat
the stake. More leverage made every strategy worse.

- **Entry**: on a closed 4h bar, go long when the close is above the previous
  20 bars' high **and** EMA50 > EMA200, or short when the close is below the
  previous 20 bars' low **and** EMA50 < EMA200. At least 210 closed bars are
  needed first. The runner fetches 500.
- **Exit**: an ATR trailing stop only. ATR is Wilder ATR(20) on 4h bars. The
  stop starts `ATR_MULT × ATR` from entry. After each closed bar it moves to
  `peak ∓ ATR_MULT × ATR`, but only toward profit. The peak is the highest 4h
  high for a long, or the lowest 4h low for a short. A long exits when a 4h
  bar **closes** at or below the stop; a short exits when a bar closes at or
  above it. There is no take-profit and no max hold.
- **Catastrophe stop**: a hard stop `TRADER_RUNNER_CATASTROPHE_ATR` ATRs
  beyond the trail. It follows the trail and is checked against the live HL
  price on **every** worker cycle (every 2 min by default). It protects
  against a crash inside a 4h bar.
- **Pyramid** (optional): once the close is 1.5 ATR beyond the last fill, add
  one more unit of the same size as the first, at most 3 adds. The whole
  position's stop moves to 2.5 ATR behind the close if that is tighter. Total
  notional stays within `TRADER_RUNNER_MAX_NOTIONAL_USD`.

### Differences from the backtested agent

1. The arena Runner **also exits when a bar closes below the 10-bar low** (or
   above the 10-bar high for a short). The spec for this mode asked for the
   ATR trail only, so that exit is **off by default**. To match the backtest
   exactly, set `TRADER_RUNNER_CHANNEL_EXIT_BARS=10`. In the backtest this
   exit usually closes trades earlier than the 3-ATR trail.
2. The arena checks stops against intrabar highs and lows on finer bars. Here
   the trail is checked on 4h closes, and the catastrophe stop covers moves
   inside a bar.
3. The arena's first stop is 2.5 ATR and its trail is 3 ATR. Here the first
   stop is the trail itself (`ATR_MULT × ATR`), so `RISK_USD` is exactly the
   loss if the trail is hit right after entry.
4. The arena fills at the next bar's open. Here the runner fills at the
   current mid (paper) or as a market order (live), just after the bar closes.

## Isolation from the normal trader

- **Separate slot**: one runner position per symbol. Runner positions do not
  count toward `TRADER_MAX_OPEN_POSITIONS` or the portfolio cap, and they
  ignore the normal circuit breaker.
- **Separate state**: positions, a 300-entry event log and the last 200 closed
  trades are stored in their own Redis key (`pooter:runner`, derived from
  `TRADER_RUNNER_STORE_PATH`, with a file fallback). They are never stored in
  the engine's position store, so none of the engine's exit paths ever sees
  them. Every runner record is tagged anyway (`id` prefix `runner:`,
  `signalSource: "runner"`). The engine skips tagged records in the exit loop
  and in the "disappeared from HL" sweep (the runner reconciles its own
  positions).
- **One position per coin on Hyperliquid**: HL nets all positions in a coin
  into one per account. While a **live** runner holds a coin, or has an order
  in flight on it, the coin is **reserved**:
  - the engine does not adopt that coin's HL position (`hl:BTC:…`), does not
    manage, sweep or close it, and opens no normal entry on it;
  - the scalper does not adopt it at startup and does not scalp it.

  In the other direction, the runner **never enters a coin that already has
  any HL position** (engine, scalper or manual). It skips that breakout and
  logs it. It only ever closes the coin it holds, for exactly the size HL
  reports.
  If the runner's state cannot be read while it may be live, every runner
  symbol is reserved until the read succeeds. Pausing the engine on BTC is
  safer than letting it manage a runner position it does not know about.

  *Alternative considered:* reserving BTC for the runner even when it is flat.
  That would avoid missed breakouts while a normal BTC trade is open, but it
  would stop the normal trader from ever trading BTC. It would also orphan an
  existing normal BTC position when the runner goes live. The current rule
  only reserves BTC while the runner actually holds it.
- **Paper reserves nothing**: paper positions never touch HL, so the normal
  trader keeps trading BTC as before.
- **Errors stay contained**: the runner step runs at the start of each trader
  cycle, before the normal entries, so a coin it opens is already reserved.
  It is wrapped so an error shows up as `runner:…` in the cycle report's
  `errors` and never stops the normal cycle.
- **Cheap**: when no new 4h bar has closed, a cycle costs one price lookup
  per open runner position (the HL market list, cached for 20 s). Candles are
  fetched once per symbol per 4h bar.

## Sizing

```
trail distance   = ATR_MULT × ATR / price
notional         = RISK_USD / trail distance        (capped at MAX_NOTIONAL_USD)
leverage         = genericOrderLeverage(min(LEVERAGE, MAX_LEVERAGE),
                     market max, stop = (ATR_MULT + CATASTROPHE_ATR) × ATR / price)
```

`genericOrderLeverage` (`leverage.ts`) caps leverage at `1 / (3 × stop)`, so
the rough liquidation distance is at least 1.5× the catastrophe stop.
Example with BTC at $100k and a 4h ATR of $1,500: the trail is 4.5% away and
the catastrophe stop 6%. Notional is about $178 at 2x, so margin is about
$89. Leverage cannot go above 5x at that ATR.

## Environment variables

Set these on the **worker** service only (the one that runs the trader cycle,
`TRADER_EXECUTION_MODE=worker`). If two services run the runner, they write
the same state key.

| Variable | Default | Meaning |
|---|---|---|
| `TRADER_RUNNER_ENABLED` | `false` | Master switch. Off = the runner never runs and nothing is reserved. |
| `TRADER_RUNNER_DRY_RUN` | `true` | Paper mode. Live entries need this `false` **and** `TRADER_DRY_RUN=false`. |
| `TRADER_RUNNER_SYMBOLS` | `BTC` | Comma-separated HL coins, one slot each. |
| `TRADER_RUNNER_ATR_MULT` | `3` | Trail distance in 4h ATR(20) (arena default). Minimum 0.5. |
| `TRADER_RUNNER_CATASTROPHE_ATR` | `1` | Extra ATRs beyond the trail for the hard stop on the live price. Minimum 0.25. |
| `TRADER_RUNNER_RISK_USD` | `8` | USD lost if the trail is hit from entry. Sets the size. `0` = no entries. |
| `TRADER_RUNNER_LEVERAGE` | `2` | Requested leverage, then clamped (see Sizing). |
| `TRADER_RUNNER_MAX_LEVERAGE` | `5` | Hard ceiling applied before the clamp. |
| `TRADER_RUNNER_MAX_NOTIONAL_USD` | `500` | Cap on total notional, pyramid adds included. `0` = no cap. |
| `TRADER_RUNNER_PYRAMID` | `false` | Arena Pyramid adds (1.5 ATR steps, max 3 adds). |
| `TRADER_RUNNER_DIRECTION` | `both` | `long-only` turns off short breakouts. The arena agent trades both directions. |
| `TRADER_RUNNER_CHANNEL_EXIT_BARS` | `0` | `10` adds the arena's close-beyond-10-bar-channel exit. `0` = off. |
| `TRADER_RUNNER_SLIPPAGE_BPS` | `50` | Limit-price slippage on live market orders. |
| `TRADER_RUNNER_STORE_PATH` | `/tmp/pooter-trader-runner.json` | File fallback path. The Redis key is derived from it (`pooter:runner`). |

## Watching paper mode

Paper trades are **not** written to `pooter.trade_decisions`. That table has
no paper flag, and `/api/hyperstructure` adds up every closed row's
`exit_rationale.pnlUsd` as agent profit, so paper rows would show up as real
P&L. Paper activity is recorded in:

- **Worker logs**: lines starting `[runner][paper]` for each `entry`, `trail`
  move, `add`, `exit` (with PnL after estimated fees) and `skip`.
- **Redis**: key `pooter:runner` (JSON). `slots.BTC.position` is the open
  position with `stop`, `catastropheStop` and `peak`. `events` holds the last
  300 events and `closed` the last 200 closed trades.
- **Cycle report**: `report.runner` on the primary report that the worker
  posts to the indexer (`/api/v1/trading/state`).

Paper fills use the HL mid, with a 0.045% taker fee per side.

**Live** runner trades are written to `pooter.trade_decisions`
(`signal_source = 'runner'`, `id` starting `runner:`, `exit_reason`
`runner-trail` / `runner-catastrophe` / `runner-venue-closed`). They are real
P&L.

## From paper to live

1. Run paper for at least a few weeks and look at the `closed` trades in
   `pooter:runner`. Trend followers lose often, in small amounts, and earn
   their returns on a few big runs. Expect a string of small losses.
2. Make sure the account can carry the margin alongside the normal trader:
   up to `MAX_NOTIONAL_USD / leverage`, so $250 at the defaults.
3. Ideally switch to live while the paper runner is **flat**. A paper
   position stays paper until it exits; new entries go live after the switch.
4. Set `TRADER_RUNNER_DRY_RUN=false` on the worker. `TRADER_DRY_RUN` must
   already be `false`. If the trader is in dry-run, the runner stays paper and
   reports `live-requested-but-trader-dry-run`. Restart the worker.
5. On the next breakout, check that HL shows the position, that
   `trade_decisions` has a `runner:` row, and that the engine's logs show no
   `hl:BTC` position being managed.

**Kill switch**: `TRADER_RUNNER_DRY_RUN=true` stops new live entries. An open
live position is still managed by the trail until it exits, because a
`paper: false` position always uses the live executor. To get out at once,
close BTC on HL by hand. The runner sees the position is gone after two
snapshots, records `venue-closed`, and releases BTC. Do **not** set
`TRADER_RUNNER_ENABLED=false` while a live runner position is open. That
releases the reservation, and the engine will adopt the position and manage
it with its own fast exits.

## Worst-case loss per trade (defaults)

- **Trail hit**: about **$8** (`RISK_USD`) plus fees (about 0.09% round trip,
  roughly $0.16 on $178) and slippage. A 4h close can land beyond the trail,
  but not beyond the catastrophe stop without that stop firing first.
- **Catastrophe stop**: `RISK_USD × (ATR_MULT + CATASTROPHE_ATR) / ATR_MULT`
  = $8 × 4/3 ≈ **$10.70**, plus fees and up to 0.5% slippage on the market
  order (about $0.90). Allowing for price moving between 2-minute cycles,
  plan on **about $12 per trade**.
- **With `TRADER_RUNNER_PYRAMID=true`**, adds raise the size while moving the
  stop up. The worst point is a crash to the catastrophe stop right after the
  2nd add: 3 units with an average entry 1.5 ATR above the first fill, and the
  catastrophe stop 0.5 ATR below it. That is about **$16** at the defaults,
  plus fees and slippage. Total notional is capped at $500.
- **Not covered**: a gap or HL outage longer than a few cycles, or the worker
  being down. In those cases nothing checks the stops; HL only liquidates.
  At 2x cross margin, liquidation is roughly a 50% move away.
  No resting stop order is placed on HL. A follow-up could place a reduce-only
  trigger order at the catastrophe stop.
