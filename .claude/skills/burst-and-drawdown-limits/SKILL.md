---
name: burst-and-drawdown-limits
description: Account-level brakes for the pooter.world Hyperliquid agents: caps on new entries and fills per day, daily and weekly loss limits, and cooldowns after a liquidation or after N consecutive losses, shared by the trader engine and the scalper. Load before changing the circuit breaker, symbol gate, cooldowns or entry caps in web/src/lib/trading/, and when an agent trades unusually often or loses several trades in a row. PROPOSAL: nothing here is live until Hugo approves.
---

# burst-and-drawdown-limits

Status: **proposal (2026-12-19).** No live changes until Hugo approves.

## When it applies

Before every new entry by any agent (engine, scalper, conviction). Exits are never blocked by these limits.

## The rule

All counters are **account-wide** (engine + scalper share them) and stored in Redis next to the position store so they survive restarts. Times in UTC.

1. **Burst caps.** At most N new entries per rolling 24h and per rolling 1h, and at most M fills per 24h (fills include partials, so the fill cap also catches re-quote storms).
2. **Daily loss limit.** When realised + unrealised PnL since 00:00 UTC ≤ −X% of start-of-day equity (or −K R, whichever comes first): no new entries until the next UTC day.
3. **Weekly loss limit.** When PnL since Monday 00:00 UTC ≤ −Y%: no new entries until next Monday, and the dashboard shows "weekly stop" until Hugo acknowledges.
4. **Liquidation cooldown.** Any liquidation fill: **all** new entries stop for 72h, the leverage cap drops one step (5x → 3x) for the next 7 days, and the event is written to the trade journal with the inputs that sized it.
5. **Loss-streak cooldown.** 3 consecutive losing trades (account-wide): 24h pause. 2 consecutive losses on the same symbol: that symbol pauses 24h (the existing symbol gate does a version of this).
6. **Limits never block exits or stop placement.**

## Why (evidence)

- **Liquidations are 77% of the loss** (167 fills, −$8,742 of −$11.3k). They clustered: **26–46 liquidation fills per quarter** after the move to 40x, against 4–6 before. A cooldown after the first one stops the cluster.
- **Burst behaviour has burned the account before.** The March 2026 post-mortem (`POST_MORTEM_TRADING_BOT.md`) records **976 fills in a week** and **66 fills in one hour** when two bots shared a wallet. A fill cap would have stopped it within the hour whatever the cause.
- **Volume is not edge.** 7,244 fills and $30.8M volume produced +$9,804 before fees on ordinary trades; fees were $12,557. Fewer, better entries (maker, sized from the stop) keep the edge that is there (**5–6 bps** before fees in recent quarters).
- Average activity was ~10 fills/day over two years; the caps below leave plenty of room for normal trading and only bind in bursts.

## Parameter values (proposed defaults)

| Limit | Value |
|---|---|
| New entries per rolling 24h (account) | **12** |
| New entries per rolling 1h (account) | **3** |
| Fills per rolling 24h (account) | **60** |
| Daily loss limit | **−2% of start-of-day equity or −4R**, whichever first → stop until 00:00 UTC |
| Weekly loss limit | **−5% of start-of-week equity or −8R** → stop until Monday 00:00 UTC + Hugo ack |
| After a liquidation | **72h** no entries; leverage cap one step down for 7 days |
| Consecutive losses (account) | **3 → 24h** pause |
| Consecutive losses (symbol) | **2 → 24h** pause on that symbol |
| Per-market cooldown after any close | 10 min (unchanged) |
| Breach logging | every block writes `limit:<name>` to the cycle report and journal |

## Maps to (proposal only; no code changed)

- `web/src/lib/trading/config.ts:314-315` + `engine.ts:200-224` + `moral-gate.ts:204-224` — circuit breaker: **2 consecutive losses → 1 h pause** (AGENTS.md §III says 3). Engine-only; scalper trades count only if they reach the shared journal. Proposal: 3 → 24h, account-wide, shared with the scalper.
- `web/src/lib/trading/config.ts:319-325` + `engine.ts:1615-1622` — symbol gate (3-loss streak or −$2 net over last 5 → 48h, then one probe). Keep; add the 2-loss/24h symbol rule or tune this one.
- `web/src/lib/trading/config.ts:304` — `maxNewEntriesPerCycle` 1, per 2-min cycle, i.e. up to ~720 entries/day. Proposal: add `TRADER_MAX_ENTRIES_PER_DAY` (12) and `TRADER_MAX_ENTRIES_PER_HOUR` (3).
- `web/src/lib/trading/global-position-lock.ts:10` — 10-min per-market cooldown after any close, in memory only. Keep; persist so it survives restarts.
- `web/src/lib/trading/scalper.ts:474-477` — scalper: 1 h per-market cooldown, max 1 open. Proposal: also check the shared account limits before entry (`scalper.ts:504-507` already checks the global lock; add the limits there).
- No daily/weekly loss limit, fill cap or liquidation cooldown exists today. Proposal: new module `web/src/lib/trading/account-limits.ts` called from the engine entry path (before `engine.ts:1881`) and the scalper entry path; liquidation detection from HL fills (`engine.ts:393-` reconciliation and `hyperliquid.ts:826` `fetchCloseFills`).

## Checklist for a reviewer

- [ ] One shared set of counters for engine + scalper, persisted.
- [ ] A liquidation in the journal is followed by 72h of no entries.
- [ ] Daily and weekly limits use equity at period start, not a config constant.
- [ ] No limit blocks an exit or a stop order.
