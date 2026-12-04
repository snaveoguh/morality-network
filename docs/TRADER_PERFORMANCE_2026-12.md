# Trader performance: closed-trade review, 2026-12-04

Read-only analysis of the live Hyperliquid perps trader. No code, config or
orders were touched. Hyperliquid fills are the PnL authority; the site's
telemetry is used only to label trades with signal source and exit reason.

Data as of the last fill, **2026-12-04 15:25 UTC**. All times UTC. "Net" = HL
`closedPnl` − fees + funding. Notional is ~$65 per trade at 3x (stop 8% / trail
6% on margin = 2.67% / 2% on price; trail arms at +1% price).

Reproduce: `python3 web/scripts/analysis/trader-performance.py --out docs/trader-performance`
(generated tables in `docs/trader-performance/tables.md`, every round trip in
`summary.json`).

---

## Verdict

1. **The 12-hour churn you saw is real, but it is one day.** It is the restart
   of the trader on the new account, not a pattern visible in the long record.
   The trader did not trade from 2026-10-22 to 2026-12-04. Today's 11 round
   trips in 14 h net **−$0.03**. That is the second-busiest day since July: the
   busiest was 12 on 2026-08-19, and the median active day has 4.
2. **Over the whole v5 book the trader is not churning money away.** Since
   2026-07-20 it made 315 round trips, 2.3 a day. Win rate is 49%, payoff ratio
   1.39 and expectancy +$0.25 per trade. Net is **+$78.91** after $15.66 fees
   and −$0.50 funding. Fees take 16% of gross. September made most of it
   (+$57.72). October was flat (+$1.88 over 84 trades, 38% win rate).
3. **Re-entries and flips are not the leak.**
   - Of $228.26 total losses, re-entries within 24 h of a losing close on the
     same symbol account for **16%** ($36.22, 25 trades).
   - Direction flips within 24 h account for **27%** ($60.75, 37 trades). Either
     kind together accounts for **31%** ($70.21, 45 trades).
   - Those shares roughly match how often such trades happen (14% and 23% of all
     trades).
   - Flips are **net profitable**: +$27.45 over 73 trades at 24 h, +$9.08 over
     38 at 6 h.
   - Re-entries after a loss are slightly negative: −$4.07 over 44 trades at
     24 h, −$0.71 over 22 at 6 h.
4. **What changed today is the market, not the bot.**
   - Every v5 trade before today was taken with BTC above its daily 50-period
     moving average (MA50): it was above from 2026-08-17 until 2026-10-22, the
     last trading day.
   - BTC is now **$50.7k against a daily MA50 of $70.8k (−28%)**.
   - Today's 8 shorts made +$5.48 (75% win rate). The 3 longs, opened from 13:02,
     were all stopped out within about 1.5 h (−$5.52).
   - The record holds only 1 long taken below the daily MA50 before today, so it
     cannot yet tell whether a daily trend filter works. It only tells us the
     market regime is new.
5. **Fix ranking by the data**, from replaying the v5 book with each rule:

| candidate fix | trades removed or changed | PnL effect since 2026-07-20 | supported? |
|---|---|---|---|
| Cooldown after a **losing** close, same symbol, 24 h | 44 removed | **+$4.07** | weakly (5% of net) |
| Same, 6 h | 22 removed | +$0.71 | negligible |
| No-flip window 6 h | 38 removed | **−$9.08** | no |
| No-flip window 24 h | 73 removed | **−$27.45** | no |
| Trend filter, 4 h MA50, both sides | 145 removed | **−$41.40** | no |
| Trend filter, daily MA50, longs only | 4 removed (3 are today's) | +$4.39 | untested: no history in this regime |
| Trend filter, daily MA50, both sides | 146 removed | −$15.47 | no |
| Correlation cap: ≤2 same-direction positions | 156 removed | **−$13.77** | not on PnL (those trades earn $0.09 each vs $0.23–0.60) |
| Trailing stop that stays armed once +1% is hit | 96 better, 76 cut early | **−$38.17** (hour-candle replay) | no, not with a 2% trail |

   Removing trades ignores that the freed slot (max 5 open) would have gone to
   another trade, so read these as rough signs, not forecasts.

   **What the data supports:**
   - A loss cooldown of about 24 h is the only rule with a positive sign, and it
     is small.
   - A long-side daily trend filter is reasonable risk control for the regime
     the bot has just entered. The record cannot prove it.
   - Flip bans and 4 h trend filters would have cost money in this record.
   - A correlation cap would have cost money too. It is a variance control, not
     a PnL fix.

---

## 1. Data, and what was wrong with the brief's assumptions

| source | what it holds | status |
|---|---|---|
| HL `userFillsByTime`, archived trader account `0x3850…764d` | 733 fills, 2026-07-20 19:43 → 2026-10-22 00:23; **account value now $0** | ok |
| HL `userRole` on the agent key `0xAbf6…f4aa` (GRAPEVINE node 93) | resolves the live master account `0x6fe2…1e42` | ok |
| HL `userFillsByTime`, live account | 31 fills, all on 2026-12-04 (01:42 → 15:25) | ok |
| HL `userFunding`, both accounts | funding payments, attributed per trip by coin and time | ok |
| HL `candleSnapshot` BTC 4h / 1d, and 1h per traded coin | regime check, excursions | ok |
| `pooter.world/api/trading/metrics-v2` | 741 closed rows (since 2026-03-20), signal source, exit reason | ok |
| `/api/trading/{performance,positions,journal,readiness}` | – | 401 for the public, not used |

- **Two accounts.** The key rotation in node 93 moved live trading to a new
  master account, signed by a trade-only agent key. The old address in the
  brief has had no fills since 2026-10-22. Builder-dex `xyz:` fills
  (TSLA/AAPL/NVDA/GOLD/SILVER) come back in the same `userFillsByTime` stream,
  so no separate query was needed.
- **A six-week gap.** No live trades between 2026-10-22 00:23 and 2026-12-04
  01:42. The **last-7-day and last-30-day windows are therefore the same 11
  trades from today.**
- **Shorting was never off in v5.**
  - The first v5 round trip (TAO, 2026-07-20 19:43, site label `backfill`) is a
    short.
  - The first `composite:short` signal trade opened two minutes later.
  - Shorts are 151 of 315 trips. The note that v5 was armed long-only in July
    does not match the fills.
- **Site vs HL.**
  - All 315 HL round trips were matched to a site row: 227 by order cloid, 88
    by symbol, side and close time within 30 min. 280 of the matched rows carry
    a realized PnL.
  - The site has 345 closed rows since 2026-07-20, so 30 rows have no HL round
    trip (`backfill` / `backfill-fill` duplicates).
  - On those 280 trips the site's `realizedPnlUsd` sums to **$40.30 against
    $77.29 on HL**. The site total since v5 is $45.59 against $95.06 gross on
    HL.
  - The gap is mostly trailing-stop wins closed in several fills. Example: SOL
    long opened 2026-09-16 was closed in partial fills (HL +$7.26 gross); the
    site recorded +$4.20 from the price at the trigger.
  - **The site currently understates the trader's realized PnL by roughly
    half.** The DB problems seen before (phantom closes, a leverage-multiplied
    PnL) went the other way.

## 2. Headline numbers

| window | n | trades/day | win | avg win | avg loss | payoff | gross | fees | funding | **net** |
|---|---|---|---|---|---|---|---|---|---|---|
| (a) last 7 d | 11 | 1.6 per calendar day (all on one day: 11 in 14 h) | 55% | +1.43 | −1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **−0.03** |
| (b) last 30 d | 11 | 0.4 per calendar day (same 11) | 55% | +1.43 | −1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **−0.03** |
| (c) since 2026-07-20 | 315 | 2.3 | 49% | +1.98 | −1.43 | 1.39 | +95.06 | 15.66 | −0.50 | **+78.91** |

By month (close date): Jul +2.77 (20 trades), Aug +16.58 (81), Sep +57.72
(119), Oct +1.88 (84), Dec −0.03 (11).

![cumulative PnL](trader-performance/cum_pnl.svg)

## 3. Long vs short

| window | side | n | win | payoff | net |
|---|---|---|---|---|---|
| since 07-20 | long | 164 | 50% | 1.44 | **+54.70** |
| since 07-20 | short | 151 | 48% | 1.32 | **+24.21** (funding +1.72) |
| today | long | 3 | 0% | – | **−5.52** |
| today | short | 8 | 75% | 0.92 | **+5.48** |

## 4. Hold time (hours)

| | window | p25 | median | p75 | mean |
|---|---|---|---|---|---|
| winners | since 07-20 | 10.0 | 21.5 | 61.6 | 44.4 |
| losers | since 07-20 | 5.5 | 14.4 | 34.8 | 28.9 |
| winners | today | 1.9 | 6.3 | 7.8 | 5.4 |
| losers | today | 1.3 | 1.7 | 1.8 | 2.3 |

Today's losers were stopped about 8× faster than the historical median. The
stop width (2.67% of price) has not changed since July: every v5 row carries
stop 0.08 and trail 0.06. So the faster stops come from volatility. The stops
are no tighter than before.

## 5. Re-entry after a losing close (same symbol)

| opened within | n | win | net | per trade | everything else, per trade |
|---|---|---|---|---|---|
| 1 h | 4 | 75% | +3.50 | +0.87 | +0.24 |
| 6 h | 22 | 45% | −0.71 | −0.03 | +0.27 |
| 24 h | 44 | 43% | −4.07 | −0.09 | +0.31 |

Using the site's `stop-loss` label instead of "net < 0" gives a positive result
at every window (24 h: 28 trades, +$3.07). The engine already has a 10-minute
same-symbol cooldown (`engine.ts:1595`). Today there was one re-entry after a
loss within 6 h: ZEC long 13:02, 2.7 h after a ZEC short was stopped (−$1.92).

## 6. Flips (reverse direction on a symbol after the previous close)

| within | n | win | net | per trade | everything else, per trade |
|---|---|---|---|---|---|
| 6 h | 38 | 53% | +9.08 | +0.24 | +0.25 |
| 24 h | 73 | 49% | +27.45 | +0.38 | +0.21 |

Today's ZEC sequence was short (win, 06:41–08:33), short (stop, 09:11–10:18)
and long (stop, 13:02–14:48). The two flips today, ZEC long and HYPE long, lost
$3.78 between them. In the full record, flips do as well as the other trades or
better.

## 7. Concurrent opposing exposure

| window | hours with any position | hours long **and** short open (any symbols) | crypto only* |
|---|---|---|---|
| since 07-20 | 2,249 | 1,757 (78%) | 1,064 of 2,227 (48%) |
| today | 13.7 | 2.4 (17%) | same |

\*BTC, ETH, SOL, AVAX, LINK, DOGE, XRP, HYPE, TAO, ZEC.

The bot holds long and short positions at the same time most of the time.

| at entry | n | win | net | per trade |
|---|---|---|---|---|
| an opposite-direction position already open | 252 | 47% | +37.48 | +0.15 |
| no opposite position open | 63 | 57% | +41.43 | +0.66 |
| 0–1 other same-direction positions open | 82 | 45% | +18.65 | +0.23 |
| 2 open | 77 | 62% | +46.49 | +0.60 |
| 3+ open | 156 | 45% | +13.77 | +0.09 |

Trades opened against an existing opposite position, or as the 4th or 5th
same-direction position, earn less per trade. They are still positive.

Open right now: ETH long, SOL short, AVAX short. This matches HL
`clearinghouseState`.

## 8. Per symbol, signal source, exit reason (since 2026-07-20)

![net PnL by symbol](trader-performance/by_symbol.svg)

| symbol | n | win | net | | symbol | n | win | net |
|---|---|---|---|---|---|---|---|---|
| TAO | 38 | 63% | +31.71 | | XRP | 21 | 43% | +0.43 |
| ZEC | 44 | 48% | +18.91 | | xyz:AAPL | 4 | 25% | −1.89 |
| LINK | 23 | 57% | +17.37 | | BTC | 21 | 33% | −2.32 |
| xyz:NVDA | 13 | 62% | +11.49 | | xyz:SILVER | 16 | 50% | −2.44 |
| SOL | 28 | 54% | +9.18 | | xyz:TSLA | 4 | 25% | −2.71 |
| DOGE | 22 | 50% | +8.43 | | HYPE | 31 | 39% | −4.59 |
| xyz:GOLD | 10 | 60% | +5.62 | | ETH | 22 | 45% | −4.90 |
| PAXG | 8 | 62% | +0.65 | | AVAX | 10 | 40% | −6.01 |

| signal source (site label) | n | win | net |
|---|---|---|---|
| composite:long | 143 | 49% | +46.31 |
| composite:short | 132 | 52% | +38.65 |
| unknown (row has no source) | 35 | 43% | +0.26 |
| backfill | 5 | 40% | −6.31 |

| exit reason (site label) | n | win | net |
|---|---|---|---|
| trailing-stop | 109 | 100% | **+236.51** |
| take-profit | 6 | 100% | +22.97 |
| manual | 11 | 36% | +3.96 |
| max-hold-time | 9 | 78% | +3.01 |
| signal-reversal | 42 | 38% | +0.89 |
| backfill-from-fills | 27 | 41% | −4.48 |
| backfill | 5 | 40% | −6.31 |
| stop-loss | 106 | 0% | **−177.65** |

The book rests on trailing-stop winners paying for full stop-losses.
Signal-reversal exits roughly break even and pay $2.04 in fees.

## 9. Regime check: BTC against its 50-period MA at entry

| side | BTC vs 4h MA50 | n | win | net | | BTC vs daily MA50 | n | win | net |
|---|---|---|---|---|---|---|---|---|---|
| long | above | 90 | 52% | +37.92 | | above | 160 | 51% | +59.08 |
| long | below | 74 | 47% | +16.77 | | below | 4 | 25% | −4.39 |
| short | above | 71 | 51% | +24.63 | | above | 142 | 47% | +19.86 |
| short | below | 80 | 46% | −0.42 | | below | 9 | 67% | +4.36 |

- **4 h:** longs below the MA still made money, and shorts below it did not. A 4 h
  trend filter is not supported.
- **Daily:** the v5 record is almost entirely an uptrend. BTC's daily close was
  above its MA50 from 2026-08-17 to 2026-10-21 and crossed below on 2026-10-22,
  the last trading day before the gap. 3 of the 4 "long below daily MA50"
  trades are today's.

## 10. Excursions: do losers go green first?

From 1 h candles (price %, not margin %).

- **Stop-loss losers** (n = 106):
  - The stop fills at a median **−2.76%**.
  - Using only candles wholly inside the trade, 57% were at least +1% in
    favour first, and 77% at least +0.5%. Including the entry and exit hours
    raises these to 64% and 85%.
  - So most stopped trades were up first, but by less than the roughly +3%
    peak a 2% trail needs to lock in a gain.
- **Trailing-stop winners** (n = 109): peak median +5.2%, exit median +3.0%,
  giving back a median of 2.3% (the 2% trail plus slippage).
- **Engine behaviour** (`web/src/lib/trading/engine.ts:885–913`): the trailing
  check only runs while price is still at or above activation (+1% price).
  - A trade that peaks between +1% and +3% and turns back is never
    trailing-stopped. It runs to the −2.67% stop.
  - A rule that kept the trail armed would have saved $82.30 on 52 stop-losses.
  - It would also have cut 76 trades early that later closed better, costing
    $144.12.
  - **Net −$38.17**, so it is not supported with a 2% trail. A different trail
    width or a breakeven rule would need its own test on finer data than 1 h
    candles.

## 11. Today's 11 trips

| coin | side | open→close | hold h | net | exit |
|---|---|---|---|---|---|
| BTC | short | 01:42→03:34 | 1.9 | +0.31 | signal-reversal |
| ETH | short | 02:20→06:39 | 4.3 | +1.03 | trailing-stop |
| XRP | short | 02:23→12:23 | 10.0 | +1.83 | trailing-stop |
| TAO | short | 02:36→10:24 | 7.8 | +1.71 | trailing-stop |
| HYPE | short | 02:40→08:58 | 6.3 | +1.88 | trailing-stop |
| ZEC | short | 06:41→08:33 | 1.9 | +1.85 | trailing-stop |
| BTC | short | 08:34→14:07 | 5.6 | −1.30 | signal-reversal |
| ZEC | short | 09:11→10:18 | 1.1 | −1.83 | stop-loss |
| ZEC | long | 13:02→14:48 | 1.8 | −1.92 | stop-loss |
| HYPE | long | 13:06→14:45 | 1.7 | −1.86 | stop-loss |
| LINK | long | 14:09→15:25 | 1.3 | −1.74 | stop-loss |

The day splits into three parts:

- The six shorts opened before 07:00 made +$8.61.
- The next two shorts (BTC 08:34, ZEC 09:11) lost $3.13.
- From about 13:00 the composite signal turned long across symbols, and every
  long was stopped (−$5.52). The symmetric −2.7% / +3% exits Hugo
saw are the configured stop (2.67%) and the 2% trail.

## Method notes

- **Round trips** are built per account and coin from flat to non-flat to flat.
  Fills sharing a millisecond are ordered by chaining `startPosition`, because
  tids are not ordered. A fill that flips the position is split pro rata into a
  close and an open.
- **Funding** is attributed to a trip by coin and time.
- **Win / loss** is net of fees and funding.
- **Windows** select trips by open time. "Trades/day" for (a) and (b) uses
  calendar days in the window.
- **Re-entry and flip** compare a trip to the previous closed trip on the same
  symbol.
- **Excursions** are approximate (1 h granularity).
- **Counterfactuals** remove or alter trades in isolation. They do not model
  freed capacity or path effects inside the hour.
