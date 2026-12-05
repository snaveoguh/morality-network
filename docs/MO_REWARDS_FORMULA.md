# MO rewards: the formula

Draft for legal review, 2026-12-05. Not live. Every number here is the one in
`token/lib/rewards.mjs` (`POINTS`, `RULES`) and `token/lib/config.mjs` (`MO`); they change together.

## What this is

pooter.world offers paid tasks: reviewing Claim Ledger verdicts, flagging ministerial
corrections, rating sources. Anyone with an active subscription can pick up a task. **No one is
required to do any task, at any time, in any amount.** Tasks are offered, not assigned; you can
decline or ignore any of them. Pay is set by this formula, not by anyone's judgement.

Pay does not depend on how much MO you hold.

## Pay

**1 MO per point.** Points per task:

| Task | Points | Counts when |
|---|---|---|
| Claim Ledger verdict review | 10 | an unlinked second reviewer confirms it |
| Ministerial correction flag | 25 | it is matched to the official record |
| Source rating | 1 | at most 30 points of ratings a week |

Weekly limits per person: **50 points** for your first 8 paid weeks, **200 points** after.

Paid weekly in MO to the Solana address you give. We cover the 2% transfer fee, so you receive
the full amount. Amounts under 1 MO carry forward.

## Limits on the whole scheme

- **Weekly total:** at most 20,000 MO is paid across everyone in a week.
- **If more is owed than the week allows,** everyone is paid the same fraction of what they are
  owed and the rest carries forward. Points are never forfeited.
- **Runway floor:** if the rewards pool falls below 4 weeks of the weekly total, new tasks stop
  earning points from the following week. We announce it on the site. Owed amounts are still paid
  as the pool refills, and tasks reopen when it is back above the floor.
- **The pool can run out.** It is funded by the MO transfer fee and the subscription. If it is
  empty, owed amounts wait.
- **Rate changes:** the rate, the points table and these limits can change on **30 days' notice**
  on this page. Points already earned are paid at the rate in force when they were earned.

## Review bond

20% of your pay for review tasks (verdict reviews, correction flags) is held as a bond until it
reaches 100 MO. It is released to you after 12 weeks without a failed audit. See the abuse
policy for what a failed audit does.

## Getting paid in ZEC instead

You can choose shielded ZEC. Then:

- your weekly MO is queued and converted **once a month**, at one rate for the whole batch,
  set by that day's sale of MO for ZEC;
- **you carry the MO price risk** until the conversion: the ZEC you get can be more or less than
  the MO was worth when you earned it;
- payment goes to the Zcash address you give, from our shielded wallet.

## Where the money comes from

Every MO transfer carries a fee, **2% at launch**, withheld by the token itself. Each week it is
collected and split: **50% rewards pool, 40% treasury, 10% liquidity**.

**Fee step-down:** the fee drops to **1%** once subscription income over 4 consecutive weeks
covers the rewards paid over the same 4 weeks. Fee changes take effect about 2 epochs (≈4–5 days)
after they are set, as Token-2022 requires, and are announced here first.

## The stake

Taking part needs an active subscription: **250 MO a month** (the `/markets` subscription).
A new account's most in a month is 50 points × 4.33 weeks ≈ 217 MO, so an account made only to
farm points loses money during its first 8 weeks. After that, a full-cap month is ≈ 866 MO.

## Published every week

Fees collected, split, pool before and after, total earned, paid, bonded and carried, the fee we
paid on transfers, every payout line (account id, points, amount; not addresses) and transaction
ids. Files: `harvest-*.json`, `rewards-<week>.json`, `zec-batch-*.json`.
