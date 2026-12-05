# MO rewards: abuse policy

Draft for legal review, 2026-12-05. Not live. Goes with `MO_REWARDS_FORMULA.md`.

## One person, one account

Each person may have one account that earns rewards. Taking part needs an active subscription;
an account without one earns nothing.

Two accounts giving the same payout address are both held for review. This catches careless
duplicates only: one wallet can make any number of addresses, so it is not our main defence.
The defences below are.

## Independent review

- A verdict review only earns points once a **second reviewer** confirms it.
- The second reviewer is picked at random from eligible reviewers and is never an account
  linked to the first (same payment details, same device or network signals, or a history of
  only reviewing each other).
- You cannot review a claim you wrote or flagged.

## Audits

- A random share of paid tasks is re-checked every week by a reviewer who was not involved.
- Source ratings lose weight the older they get, so rating first earns no advantage.

## Audit findings

An **audit finding** is a decision by an auditor, not involved in the original task or its
review, that a paid task fails the published check for that task type:

- verdict review: the verdict does not follow from the sources cited, or the sources do not say
  what the review says they say;
- correction flag: the flagged change is not in the official record, or was already flagged;
- source rating: the rating was made by a linked account, or as part of coordinated rating.

A finding is **upheld** when you do not appeal within 30 days, or you appeal and a second,
different reviewer confirms it. A **clean week** is a week with no upheld finding against your
account. Findings only count once upheld.

## What happens after an upheld finding

If an audit finds a task should not have been paid, and the finding is upheld:

1. the amount is taken from your **review bond** first;
2. anything left is **offset against your future pay**;
3. your 12-week bond clock restarts.

**That is the whole of our recovery power. MO already paid to your wallet cannot be taken
back: the token has no freeze and no clawback.** If you leave owing an offset, we cannot recover
it; repeated or deliberate failures close the account and forfeit any held bond.

## Discretion

Pay is set only by the formula. We do not pay discretionary bonuses. If we ever do, it will be
labelled as discretionary, with the amount and the reason published.

## Appeals

You can appeal a finding within 30 days. A different reviewer decides. Until then the amount is
held, not taken. If the appeal succeeds, nothing is taken and your clean-week count continues.

## Payout privacy

Published records list account ids, points and amounts, not payout addresses. We keep the
addresses privately for our own records and tax reporting.
