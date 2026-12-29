# Would the five trading rules have helped? A paper test on past prices

**Date:** 2026-12-29 · **Status:** test only. No orders, no change to live trader code, settings or the worker.
**Rules tested:** the values written in PR 36, unchanged. **Compared with:** the live settings since 8 Dec 2026 (GRAPEVINE node 109).

## The answer

**No. We found no evidence that the five rules would have made more money than the current settings.** On the bot's own 478 usable entries, the current settings end at +5.6% and all five rules at −1.8%, after fees and funding. The gap is 7 points, but the uncertainty runs from 48 points worse to 30 points better, so **the data cannot tell which is really better**. The current settings have no proven edge either: their own range is −43% to +59%.

| Rule | What the data says |
|---|---|
| 1. Stop always on | About neutral: −4 to +1 bps per trade. It is insurance, and past prices cannot show what it insures against (a dead worker, an unreachable exchange). |
| 2. Size from the stop | No gain per dollar traded. Smaller swings, because positions are smaller. |
| 3. Maker orders first | No gain. The fee saving is real, but the entries it missed were mostly the better ones. |
| 4. Half off at 1R, let the rest run | **The most consistent result, and it is negative:** worse per trade in every test, by 6 to 13 bps. |
| 5. Daily and weekly brakes | Contradictory: −16 and −80 points in two tests, −2 and +13 in the others. |

All five together did have smaller drawdowns (7.6% against 20.1%). They also traded about half as much. Halving the position size under the current settings gives roughly a 10% drawdown, with nothing else to build.

**How sure are we?** Not very, and more of this data will not fix it soon. Telling a 10 bps gain per trade from luck takes about 2,000 to 4,500 trades for rules 2, 3 and 4, and about 9,000 for all five. The bot makes about 6 a day, so that is one to four years.

Past results do not predict future ones, and nothing here promises a profit.

## Main table: the bot's real entries, June to December 2026

Same time, market, side and fill price as the bot. Only what happens afterwards changes. Made-up $300 account, up to 6 positions, $65 each unless rule 2 sizes them. Percentages are of the starting account.

| Variant | Net return (95% range) | Max drawdown | Trades | Win rate | Avg win | Avg loss | Fees | Liquidations |
|---|---|--:|--:|--:|--:|--:|--:|--:|
| **Current settings** | **+5.6%** (−43 to +59) | 20.1% | 308 | 47% | +1.00% | −0.84% | 5.8% | 0 |
| Only 1: stop always on | +1.6% (−44 to +50) | 20.7% | 312 | 46% | +1.00% | −0.85% | 5.9% | 0 |
| Only 2: size from the stop | −4.0% (−35 to +27) | 13.9% | 305 | 43% | +0.66% | −0.52% | 4.2% | 0 |
| Only 3: maker first | −5.1% (−47 to +42) | 17.9% | 274 | 45% | +0.97% | −0.83% | 3.4% | 0 |
| Only 4: half off, let the rest run | −20.7% (−71 to +27) | 29.9% | 289 | 46% | +0.82% | −0.84% | 5.0% | 0 |
| Only 5: brakes | −10.0% (−38 to +19) | 15.7% | 221 | 45% | +0.92% | −0.83% | 4.2% | 0 |
| **All five** | **−1.8%** (−20 to +16) | 7.6% | 210 | 49% | +0.52% | −0.51% | 1.7% | 0 |
| All but 1 | −1.8% (−20 to +16) | 7.6% | 210 | 49% | +0.52% | −0.51% | 1.7% | 0 |
| All but 2 | −8.8% (−37 to +19) | 13.4% | 206 | 47% | +0.82% | −0.81% | 2.3% | 0 |
| All but 3 | −4.1% (−23 to +14) | 10.0% | 238 | 49% | +0.49% | −0.51% | 3.1% | 0 |
| All but 4 | −1.4% (−24 to +23) | 9.1% | 212 | 41% | +0.70% | −0.50% | 1.9% | 0 |
| All but 5 | +0.1% (−23 to +22) | 9.2% | 262 | 50% | +0.52% | −0.51% | 2.1% | 0 |

- Bitcoin bought and held over the same months: −20.4%.
- 170 of the 478 entries could not be taken under the current settings, because the replay still held that market or all six slots were full. The real bot had already closed on news or AI signals that cannot be replayed.
- Only rule 4's gap to the current settings excludes zero (−26 points, range −51 to −3). With 11 comparisons, one such result can come from luck.
- **One market supplied all the profit.** Without it, the current settings lose about 12%.
- Early and late disagree. June to October (old account): current +11.7%, all five +1.2%. December (new account): current −6.1%, all five −3.0%.

## The same question in four tests

Each trade on its own, same entry, change in net result against the current settings, in bps of the position (100 bps = 1%). This is the cleanest comparison. An entry the rule did not take counts as zero. Rule 5 acts on the whole account, so it has no per-trade figure.

| Test | Trades | Rule 1 | Rule 2 | Rule 3 | Rule 4 | Rules 1–4 together |
|---|--:|---|---|---|---|---|
| Real entries | 478 | −4 (−10 to +1) | −5 (−26 to +14) | −5 (−23 to +14) | −10 (−22 to +5) | −20 (−51 to +10) |
| Technical signal, 15m bars, 52 days | 251 | +1 (0 to +2) | −1 (−31 to +25) | −12 (−36 to +6) | −8 (−28 to +4) | −23 (−81 to +16) |
| Technical signal, 1h bars, 7 months | 690 | 0 (0 to 0) | −1 (−21 to +20) | +1 (−4 to +6) | −6 (−17 to +6) | −5 (−30 to +20) |
| Technical signal, 4h bars, 2.2 years | 2,423 | not visible | −7 (−24 to +11) | −1 (−5 to +3) | −13 (−21 to −6) * | −20 (−40 to 0) * |

\* Do not read these as proof. On 1,224 identical trades, 4h bars flattered the current settings by about 13 bps against 1h bars, and did not flatter rule 4. That bias is as big as the effect.

### Longer test: technical signal only

**This is not the bot's history.** The live bot also needs news, chart-pattern AI, wallet-flow and web signals to agree, and an AI council can reverse the trade. None of that can be replayed. This test takes the bot's own technical formula alone, on its 19 default markets.

Account-level net return and drawdown, $300, average of 24 paths:

| Period | Current settings | All five | Bitcoin held |
|---|---|---|--:|
| 15m bars, 8 Nov – 29 Dec 2026 | +14.7%, drawdown 15% | +9.0%, 8% | −36.7% |
| 1h bars, 8 Jun – 29 Dec 2026 | −9.1%, 38% | −10.6%, 22% | −24.5% |
| … early half / late half | −22.5% / +10.3% | −5.3% / −6.8% | +20.2% / −37.2% |
| 4h bars, Oct 2024 – Dec 2026 | +5.4%, 44% | −31.0%, 36% | −22.1% |
| … early half / late half | +17.2% / −21.9% | −12.2% / −24.2% | +55.6% / −50.0% |
| … 2024 (Q4) / 2025 / 2026 | +5.7% / +11.6% / −4.0% | −9.9% / +1.1% / −21.3% | +52.4% / −6.4% / −45.4% |

Every range around these figures includes both a loss and a gain for the whole-period runs. Each half and year starts again from $300, so they do not add up to the whole. The three bar sizes overlap in time: they are not three independent confirmations.

<details><summary>Every variant in the longer tests (net return, change against current in points with 95% range, max drawdown)</summary>

| Variant | 15m bars | 1h bars | 4h bars |
|---|---|---|---|
| Current settings | +14.7%, dd 15% | −9.1%, dd 38% | +5.4%, dd 44% |
| Only 1 | +15.7%, +1 (−4 to +5), dd 15% | −5.5%, +4 (−5 to +13), dd 39% | not visible on 4h bars |
| Only 2 | +18.4%, +4 (−6 to +14), dd 9% | −1.0%, +8 (−25 to +38), dd 23% | −3.3%, −9 (−91 to +78), dd 24% |
| Only 3 | +6.7%, −8 (−25 to +4), dd 18% | −2.6%, +6 (−6 to +18), dd 34% | −0.4%, −6 (−23 to +9), dd 45% |
| Only 4 | +14.8%, 0 (−16 to +14), dd 12% | −8.3%, +1 (−24 to +23), dd 33% | −59.2%, −65 (−107 to −24), dd 68% |
| Only 5 | +12.9%, −2 (−21 to +19), dd 13% | +4.0%, +13 (−19 to +46), dd 30% | −75.0%, −80 (−167 to +9), dd 83% |
| All five | +9.0%, −6 (−29 to +21), dd 8% | −10.6%, −2 (−54 to +48), dd 22% | −31.0%, −36 (−132 to +63), dd 36% |
| All but 1 | +10.3%, −4 (−27 to +21), dd 8% | −12.0%, −3 (−56 to +47), dd 23% | same as all five |
| All but 2 | +8.8%, −6 (−24 to +13), dd 12% | −5.3%, +4 (−36 to +42), dd 31% | −85.4%, −91 (−185 to +4), dd 89% |
| All but 3 | +8.7%, −6 (−30 to +21), dd 8% | −15.9%, −7 (−60 to +43), dd 25% | −30.5%, −36 (−131 to +62), dd 36% |
| All but 4 | +9.5%, −5 (−27 to +19), dd 11% | −6.2%, +3 (−44 to +47), dd 23% | −7.7%, −13 (−101 to +79), dd 26% |
| All but 5 | +12.5%, −2 (−19 to +15), dd 8% | −17.8%, −9 (−58 to +35), dd 24% | −24.7%, −30 (−121 to +66), dd 32% |

Ranges past −100% come from resampling weeks with fixed-size trades. A real account stops at zero.

</details>

<details><summary>Per market, technical signal: net bps per position (trades per path)</summary>

| Market | 4h current | 4h all five | 1h current | 1h all five |
|---|--:|--:|--:|--:|
| ARB | 70 (95) | 9 (48) | −57 (33) | −27 (27) |
| DOGE | 45 (137) | −15 (83) | 11 (32) | 8 (30) |
| OP | 33 (116) | −25 (58) | 34 (37) | 7 (36) |
| WLD | 22 (130) | −30 (59) | 85 (39) | 46 (30) |
| HYPE | 18 (179) | −3 (94) | −95 (44) | −57 (39) |
| AAVE | 13 (128) | 8 (69) | −4 (36) | −6 (34) |
| TAO | 12 (152) | −67 (71) | 49 (37) | −52 (30) |
| SUI | 10 (164) | −32 (102) | 5 (43) | −7 (35) |
| PAXG | 9 (57) | 12 (57) | 25 (23) | −5 (26) |
| XRP | 0 (146) | 26 (115) | −3 (36) | 55 (34) |
| BTC | −1 (119) | −11 (123) | 55 (36) | 12 (36) |
| LINK | −1 (130) | −76 (78) | −3 (32) | −18 (29) |
| AVAX | −19 (119) | −7 (81) | 68 (40) | −8 (37) |
| FET | −21 (129) | 5 (61) | −5 (42) | −23 (33) |
| ZEC | −22 (100) | −70 (47) | −80 (37) | −23 (34) |
| SOL | −29 (145) | −27 (115) | −91 (37) | −28 (37) |
| BNB | −31 (107) | −15 (102) | 1 (28) | −33 (33) |
| ETH | −42 (139) | −17 (108) | −95 (33) | −32 (33) |
| BCH | −43 (122) | −33 (94) | −9 (36) | −14 (34) |

No market is a dependable winner: several change sign between the two tests.

</details>

### Are the entries any good? Random entries for comparison

Same number of trades, markets and long/short mix, random times, 200 tries, current exits:

| Entries | Net per trade | Random entries (95% range) | Better than |
|---|--:|---|--:|
| Real, Jun–Oct | +24 bps | −12 (−55 to +31) | 95% of random |
| Real, December | −9 bps | +1 (−57 to +65) | 42% |
| Technical, 15m | +19 bps | +7 (−49 to +56) | 69% |
| Technical, 1h | −1 bps | −7 (−41 to +29) | 65% |
| Technical, 4h | −9 bps | +4 (−13 to +21) | 8% |

The summer entries looked better than luck. December's do not, and the technical signal alone does not. **What to buy matters more here than how to exit**, and no exit rule can fix entries without an edge.

## The live trailing stop does not do what the notes say

The notes say "trail 2% once 2.5% in profit". The code (`engine.ts:897`) looks at the trail only while price is *still* 2.5% in profit. A trail 2% under the peak sits above that line only after a gain of about 4.6%. Below that, a trade can go from +4% to the full −4% stop with no trail.

- Real exits match the code, not the notes. Since 8 Dec, 5 of 81 trades closed between +0.5% and +2.4%. The code as written predicts 3, the notes predict 19.
- 55 of the 287 real entries that reached +2.5% went on to a full stop in the replay.
- **Fixing it is not a proven gain:** +11 bps per trade on real entries (−12 to +36), −4 bps on the technical signal (−19 to +11).

Two more things the code does. The one-hour minimum hold **does** delay the stop: only a −50% loss of margin (−10% in price at 5x) closes a trade in the first hour. And take-profit sells a quarter at +8% on every cycle until a slice is under $10, so a $65 position sells about 44% there and the later targets are never reached.

## Can it run on $50 with a 3x cap?

Barely, and not with these rules as written.

- As coded, the bot refuses to open trades under $100 (`HYPERLIQUID_MIN_ACCOUNT_VALUE_USD` default). It would have to be changed first.
- Scaled down, each position is $10.83, just above the exchange's $10 minimum. Nothing can be sold in parts, so rule 4 and the staged take-profit cannot work.
- Rule 2 wants $6 positions at a 4% stop. That is under the minimum, so it must take more risk than it asks for, or skip.
- Fees take the same share as at $300 (5.8% over the period). Result: current +3.7% (−42 to +53), all five +9.2% (−21 to +46). At $300 the order is the other way round, which shows how little either means.
- **Do not leave positions at $65 on a $50 account.** Only two fit under 3x, each stop costs about 5% of the account, and the drawdown was 51%.

## How far to trust it

**Checks that passed**
- Prices and fees rebuilt for all 2,079 of the bot's round trips, with the funding it actually paid: average −1.777 bps of value traded against −1.776 real. Worst single trade 0.26 bps out. Public funding rates give 0.3 bps per trade against 0.2 really paid.
- The model's exits against the bot's real exits since 8 Dec (81 trades): correlation 0.87, 51 within the same hour, 37 of 39 real stops matched. **The model is 14 bps per trade too kind** (−79 against −93 real), partly because AI exits cannot be replayed and partly because real stops filled 12 bps past the trigger on average, against 5 assumed.
- 31 tests on hand-worked examples: fees, stops, gaps, trail, partial exits, liquidation, brakes.
- A second full run from clean gave identical files.

**Leverage.** The same $65 positions at 3x, 5x and 10x gave exactly the same result. At 20x, 270 of 478 were liquidated before their stop; at 40x, 359.

**Changing my assumptions, real entries, net %**

| | Current | Rule 1 | Rule 2 | Rule 3 | Rule 4 | Rule 5 | All |
|---|--:|--:|--:|--:|--:|--:|--:|
| As reported | 5.6 | 1.6 | −4.0 | −5.1 | −20.7 | −10.0 | −1.8 |
| Slippage doubled | 2.6 | −1.5 | −6.2 | −7.8 | −22.9 | −11.1 | −1.9 |
| Harder maker fills | 5.6 | 1.6 | −4.0 | −5.7 | −23.4 | −10.0 | −6.5 |
| Trail as the notes say | 15.0 | 10.1 | 11.0 | −0.4 | −20.7 | −1.5 | −1.8 |

**Limits**
- **Shorter than asked.** The Binance archive and every other price host tried were blocked here. Hyperliquid serves only the last 5,000 bars of each size, so 15m data covers 52 days and 4h data 2.2 years.
- Real entries before June 2026 are left out: only 4h bars remain, and most of those trades lasted five minutes. June to November uses 1h bars, then 15m, then 5m from 12 December.
- **Rule 3 is treated too kindly.** The rule allows two minutes to fill. In 1m data that fills about 60% of the time on average (BTC 77–89%). The coarser bars here filled 82–97%. On real entries 85 of 478 were missed, and those would have made +40 bps each as normal orders. The missed trades beat the average in every test except December alone.
- On 4h bars the first hour cannot be seen, and hourly volatility is estimated as half the 4h figure.
- The market list is the one chosen in 2026, which favours survivors.
- Assumed, not confirmed: signal threshold 0.82, 1-hour minimum hold, 7-day maximum hold, breaker of two losses then one hour (all code defaults); slippage of 2 bps, 5 on stops; "last swing" means a bar beyond the two on each side; the weekly stop is acknowledged on Monday. Kelly sizing is left out, so positions stay at the observed $65.

**Changed after a first look.** One early exit changes which trade fills the slot, and every trade after that. In a trial run rule 1 appeared to add 37 points while changing the average trade by 0.4 bps. So each technical-signal variant now runs over 24 paths, with the same random 20% of signals dropped for every variant. No rule value was changed.

**Bugs in the arena engine** (`feat/agent-arena`). They are avoided here, not fixed there. When a falling bar touched both stop and target it booked the target. Exits on a signal filled at the same close that produced the signal. It also gives every market except BTC, ETH and SOL a 10x limit; some are 5x. Its published results should be re-run.

## Recommendation

1. **Do not adopt the five rules as a way to make money.** Nothing here supports it.
2. **Rule 1 (stop on the exchange) is the only one that deserves a trial with live prices and no real money.** The reason is safety, not profit: today nothing protects a position if the worker stops. Expect it to cost 0 to 4 bps per trade.
3. **Drop rule 4 as written.** Leave rules 2, 3 and 5 unbuilt for now. For rule 3, logging whether a post-only order *would* have filled is free and would settle its biggest unknown.
4. **To lower risk, make positions smaller.** It is one setting. On the real entries, halving it gets drawdown to about 10%, against 7.6% for all five rules.
5. **Decide what the trailing stop should do**, then make the code and the notes agree.
6. **Work on the entries first.** December's were no better than random.

## Run it again

```bash
cd web
npx jiti scripts/rules-paper/fetch-data.ts <data dir outside git>
# account data: PR 38's fetch.py, one folder per account, outside git
npx jiti scripts/rules-paper/run.ts <validate|real|random|checks|tech15m|tech1h|tech4h> <data dir> <out dir> <old account dir> <new account dir>
npx vitest run src/lib/__tests__/rules-paper.test.ts
```

No keys are needed. `run.ts` replaces `fetch`, so it cannot reach a network. Hyperliquid drops old bars, so a later download covers a later period and the numbers will differ.
