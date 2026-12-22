# Phase 1 safeguards: rollout

Everything below is off after a merge. With no new variable set, the trader sends the same orders as before. Nothing here has run against Hyperliquid, on mainnet or testnet (see [Not verified](#not-verified)).

- **Worker** = Railway `pooter-indexer / production / pooter-agent-worker`. It trades, so most flags go here.
- **Web** = Railway `faithful-purpose / production / morality-network`.

## Before any flag

1. **Hugo chooses where alerts go.** By default they are only written to the worker log, which nobody is watching. To get email through the existing Resend account, set on the worker and on web: `TRADER_ALERTS_CHANNEL=email`, `TRADER_ALERT_EMAIL_TO=<address>`, plus `RESEND_API_KEY` and `NEWSLETTER_FROM` if that service lacks them. Another channel (Telegram, say) is one more function in `web/src/lib/trading/alerts.ts`.
2. **Run the testnet runbook** below.
3. **Run migration `web/migrations/021_trader_risk_state.sql`** on the shared Postgres. It only adds two tables. It is needed for steps 4, 5 and 6. With the kill switch on and the tables missing, the trader opens nothing.
4. Confirm the worker has `DATABASE_URL`, and that `TRADER_STOPS_MODE=price` and `TRADER_STOP_PRICE_PCT=0.04` are still set. In the code's other mode the stop is a share of margin, so lowering leverage widens it.

## Flags

| Flag | Default | Recommended | Service |
|---|---|---|---|
| `TRADER_EXCHANGE_STOPS` | `off` | `observe`, then `on` | worker |
| `TRADER_STOP_SLIPPAGE_BPS` | `1000` | leave | worker |
| `TRADER_CLOID_TAGS` | `false` | `true` | worker |
| `TRADER_LEVERAGE_CAP_ENABLED` | `false` | `true` | worker |
| `TRADER_LEVERAGE_CAP` | `5` | leave; 1–5 only, higher is refused | worker |
| `TRADER_LIQ_CHECK_ENABLED` | `false` | `true` | worker |
| `TRADER_KILL_SWITCH_ENABLED` | `false` | `true` | worker **and** web |
| `TRADER_DAILY_LOSS_LIMIT_PCT` | `0.03` | `0.03` (a fraction: 3%) | worker |
| `TRADER_MAX_DRAWDOWN_PCT` | `0.15` | `0.15` | worker |
| `TRADER_WATCHDOG_ENABLED` | `false` | `true` | worker **and** web |
| `TRADER_SIZING_FIXES_ENABLED` | `false` | `true` | worker |
| `TRADER_RECORD_FILLS` | `false` | `true` | worker |
| `TRADER_ENTRY_MODE` | `taker` | `maker` | worker |
| `TRADER_MAKER_TIMEOUT_MS` | `45000` | leave; 1,000–120,000 | worker |
| `TRADER_MAKER_FALLBACK` | `skip` | `skip` first | worker |
| `TRADER_ALERTS_CHANNEL` | `log` | `email` | worker **and** web |
| `TRADER_ALERT_EMAIL_TO` | none | Hugo's choice | worker **and** web |

A value that is not understood keeps the default and logs a `[guards]` warning, so check the log after each change. The two loss limits are proposals; Hugo should confirm them. On a $300 account, 3% is $9 a day.

Do not set the kill-switch or watchdog flags on dev web. Dev and production share one database, so a halt or close-all sent to dev would reach the live account.

## Order

Do one step at a time and watch at least a few trader cycles (2 minutes each) before the next.

| Step | Set | Check |
|---|---|---|
| 1 | `TRADER_EXCHANGE_STOPS=observe` | The log lists `[stops] (observe)` lines: one `place` per open position, at the right size and price. **A `close … already through the stop` line means that position will be closed in step 2.** |
| 2 | `TRADER_EXCHANGE_STOPS=on`, `TRADER_CLOID_TAGS=true` | Hyperliquid shows exactly one reduce-only stop per position. Restart the worker: still one each. |
| 3 | `TRADER_LEVERAGE_CAP_ENABLED=true`, `TRADER_LIQ_CHECK_ENABLED=true` | Entries continue at 5x or less. Open positions keep their leverage. |
| 4 | `TRADER_KILL_SWITCH_ENABLED=true`, `TRADER_WATCHDOG_ENABLED=true` | `GET /api/trading/kill-switch` lists the account with `workerAlive: true`. Try `halt` then `resume`. Then turn on the schedule in `.github/workflows/trader-watchdog.yml`. |
| 5 | `TRADER_SIZING_FIXES_ENABLED=true` | Notional per trade stays within `TRADER_MAX_POSITION_USD`. |
| 6 | `TRADER_RECORD_FILLS=true`, `TRADER_ENTRY_MODE=maker` | `[maker]` lines show fills and skips; `pooter.hl_fills.liquidity` shows the maker share. |

### What to expect

- **Step 2 covers every position on the account**, including any opened by hand, because the engine already manages them all. This matters for Phase 2, where Hugo opens trades: each would get a stop at the configured distance unless that rule is changed.
- **Step 2 also ends the first-hour exemption** for stops. Other exits still wait an hour.
- **Until step 3, the code defaults are dangerous.** 5x exists only as environment variables. If they are lost or attached to the wrong service, the code falls back to a 40x maximum and a sizing floor of 20x, and the scalper, if switched on, uses each market's maximum. The cap is itself a flag, so losing *all* variables also loses the cap; in that case `TRADER_DRY_RUN` defaults to true and nothing trades. The dangerous case is a partial loss. After 30 stable days, consider making the cap unconditional.
- **Step 5 makes Kelly sizes larger, not smaller.** The old input (12%) was wider than the real 4% stop. The position cap still limits the order.
- **Step 6 means fewer trades** with `skip`: if price runs away, there is no entry. Compare a week of results before trying `TRADER_MAKER_FALLBACK=market`. A part-filled order worth under $10 gets its stop when the wait ends, at most 45 seconds later.

## Operating the kill switch

Limits are checked every trader cycle. Deposits, withdrawals and transfers are not counted as profit or loss. A halt blocks new entries only: stops and exits keep working. It survives restarts and new days until someone resumes, and resuming restarts both loss counters.

These calls use the existing operator auth (`CRON_SECRET`, or a signed-in operator wallet).

```bash
curl -s https://pooter.world/api/trading/kill-switch -H "Authorization: Bearer $CRON_SECRET"
```

```bash
curl -s -X POST https://pooter.world/api/trading/kill-switch -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json" -d '{"action":"halt","reason":"why"}'
```

```bash
curl -s -X POST https://pooter.world/api/trading/kill-switch -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json" -d '{"action":"resume"}'
```

This closes every position on the account at market:

```bash
curl -s -X POST https://pooter.world/api/trading/kill-switch -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json" -d '{"action":"close-all","confirm":"CLOSE ALL"}'
```

The worker picks a close-all up within about 10 seconds, also when `TRADER_DRY_RUN=true`, and retries until the account is flat. After 30 minutes the request expires with an alert, and trading stays halted. **If the worker is down, close positions on Hyperliquid with the main wallet.** The reply says so when the worker is not reporting.

`TRADER_DRY_RUN=true` still leaves positions open. Exchange stops keep resting but are no longer updated.

### Downtime

Web checks the worker's heartbeat every minute and alerts after 10 minutes of silence. On 18 December all of Railway stopped, so web would have been silent too. That is what the GitHub workflow is for: it calls `/api/trading/watchdog` from outside and fails when the worker is silent. It is manual-only until its schedule is uncommented on `main`. It needs the repository secret `CRON_SECRET`, which `crons.yml` already uses.

## Testnet runbook

Not run: this environment has no testnet credentials. Use a testnet account with test USDC, its own agent key and a **local** Postgres. Never use the shared database.

1. Create the tables:

```bash
psql "$DATABASE_URL" -c 'CREATE SCHEMA IF NOT EXISTS pooter' -f web/migrations/021_trader_risk_state.sql
```

2. Set in the shell: `HYPERLIQUID_API_URL=https://api.hyperliquid-testnet.xyz`, `HYPERLIQUID_IS_TESTNET=true` (**both**: the first chooses the server, the second how orders are signed), `HYPERLIQUID_ACCOUNT_ADDRESS`, `AGENT_PRIVATE_KEY`, `DATABASE_URL`, `TRADER_EXECUTION_VENUE=hyperliquid-perp`, `TRADER_EXECUTION_MODE=worker`, `TRADER_DRY_RUN=false`, `WORKER_TASKS=trader`, `HYPERLIQUID_WATCH_MARKETS=BTC,ETH`, `TRADER_STOPS_MODE=price`, `TRADER_STOP_PRICE_PCT=0.04`, `TRADER_MAX_LEVERAGE=5`, `HYPERLIQUID_DEFAULT_LEVERAGE=5`. Leave the Upstash variables unset, so no live position store is touched.
3. Run one cycle at a time from `web/`:

```bash
npm run worker:once
```

| # | Do | Expect |
|---|---|---|
| 1 | Open a small position by hand, run with `observe` | Log line only, no order |
| 2 | Run with `on`, twice | One reduce-only stop at the position's size; the second run changes nothing |
| 3 | Reduce the position by hand, run | New stop at the new size appears before the old one goes |
| 4 | Add a second agent stop by hand (copy its cloid prefix `0x706f6f74`), run | One is left |
| 5 | Set the stop distance so tight that it triggers | Position closed by the exchange; next run records `stop-loss` |
| 6 | Hold a position worth under $10, run | Whether the exchange accepts a stop that small. If it refuses, the agent closes the position |
| 7 | `npm run worker:start` with the kill switch on, halt, restart | Still halted, no entries |
| 8 | Move USDC in and out | `nav` in `pooter.trader_risk_state` does not move |
| 9 | Request close-all with two positions and a resting order | Flat, no orders left, status `done` |
| 10 | `TRADER_ENTRY_MODE=maker` | Post-only order rests; fills are recorded as `maker`; an unfilled order is cancelled |

The SQL can be tested on its own against a local Postgres:

```bash
TRADER_TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npx vitest run src/lib/__tests__/trader-risk-store.db.test.ts
```

## Rollback

Each flag goes back on its own: remove it and restart the worker.

| Flag removed | Left behind |
|---|---|
| `TRADER_EXCHANGE_STOPS` | Resting stops stay on Hyperliquid and still work, but nobody updates them. They are reduce-only, so they cannot open a position. Cancel them in the Hyperliquid UI if unwanted. The first-hour exemption returns. |
| `TRADER_KILL_SWITCH_ENABLED` | **A halt stops applying at once.** Set `TRADER_DRY_RUN=true` first if trading should stay stopped. |
| `TRADER_ENTRY_MODE` | An entry that was resting at that moment. Check open orders. |
| `TRADER_WATCHDOG_ENABLED` | Turn the workflow schedule off first, or it fails every run. |
| others | Nothing |

To undo the code, revert the merge. The tables can stay; nothing else uses them.

## Not verified

Tests use an in-memory exchange that behaves the way the documentation and SDK types describe. Only testnet can confirm:

- the response format for a resting stop, and that the limit price on a market stop is its worst accepted price;
- whether Hyperliquid's $10 minimum applies to reduce-only and stop orders;
- that several reduce-only stops may rest at once while one replaces another;
- that a triggered stop's fill can be matched to the position;
- how a `withdraw` lists its fee, and account value on a unified account;
- how quickly fills and order status appear after a cancel;
- real alert emails, the GitHub workflow, and the worker, web service and database working together.

The liquidation estimate used before an entry is a cross-margin approximation built from Hyperliquid's published formula. Its own reported price is checked after the fill and overrides it.

## Known limits, not fixed here

- **The trader does nothing in a cycle when equity is under `HYPERLIQUID_MIN_ACCOUNT_VALUE_USD` ($100) or market data fails.** That skips trailing stops and take-profits. Exchange stops, the loss limits and close-all still run.
- The lock that keeps orders from overlapping works inside one process. Running the trader on two services at once is still unsafe.
- Positions on builder dexes missing from `HYPERLIQUID_BUILDER_DEXES` are not seen, protected or closed.
- `POST /api/trading/close-position` is unchanged and does not go through the new checks.
- The fee gate still assumes 3.5 bps a side; the real taker rate is about 4.5.
- With the scout or scalper on but the trader task off, stops are placed at entry but not reconciled.

## Review documents checked against `dev` (7f0464f)

Every `file:line` reference in PRs 36, 37 and 38 (about 190) was opened. The lines are where the documents say they are. These statements need correcting:

| Where | Claim | Finding |
|---|---|---|
| PRs 36 and 38 | The scalper's stop "sits beyond its liquidation price" at 40x (about 1.25% away) | Overstated. That is the distance for isolated margin. These markets trade on **cross** margin (`hyperliquid.ts:931`), where liquidation depends on the whole account, not on the leverage setting. PR 37 describes this correctly. The cap is still worth having: high leverage lets positions grow too large for the account. |
| PR 38 §2 | Conviction is unarmed because `TRADER_CONVICTION_SYMBOLS` is unset | It was set to the word `OFF` (GRAPEVINE node 59), which matches no market. Same effect, but deleting or changing the variable is not the same as leaving it. |
| PRs 36 and 38 | Kelly should be given the price stop | Correct, but neither says that this raises the Kelly size about threefold at a 4% stop. Only the position cap holds it. |
| PR 36 (a proposal) | `TRADER_STOP_SLIPPAGE_BPS=50` | Too tight for a stop: a fast move would leave the position open. This change uses 1000. |

Live settings (5x, 4% stop, about five positions) come from GRAPEVINE and the review sessions. They were not checked on Railway.
