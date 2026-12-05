# MO token: draft spec for legal review

Status: **draft. Devnet tooling built (`token/`), nothing deployed.** Written 2026-12-05 for Hugo and the solicitor.
Nothing here goes to mainnet before legal sign-off.

## What MO is

MO is the morality.network credit balance, carried over to pooter.world. People who held
credits there can link a wallet on pooter.world and claim the same balance as tokens.
The MO currently on Base (`0x8729…746C`) is a **test token** and will not be used.

## Decisions so far

| Question | Decision | Why |
|---|---|---|
| Chain | **Solana** | ZEC-linked memecoins (e.g. ZCAT) live there; Solana's Token-2022 standard has a built-in transfer fee, so no custom token contract is needed. |
| Native Zcash token | **Not now** | Zcash Shielded Assets are not live. ZIP 226/227 are still Draft; NU7 (ZIP 259) activated at block 3,543,405 without them and added no new transaction format. Checked 2026-12-05. Revisit if a later upgrade activates them. |
| ZEC payouts | **For taking part only. No payouts for holding.** | Pro-rata payouts to holders funded by trading fees resemble profit-sharing, the core of a security. Rewards for tasks done on the site, by a published formula, are payment for a service. To be confirmed by the solicitor. |
| Payout asset | **MO by default; shielded ZEC opt-in, monthly** | Paying MO from collected fees needs no swap, so there is no weekly sell, no bridge in the weekly path and no drain on the pool. ZEC stays for people who want privacy. There is no clean, liquid route from Solana to shielded ZEC; the monthly batch goes through one. |
| Fee | **2% at launch, 1% by a published rule** | A fixed reward rate needs dependable income early. Step down when subscription income covers rewards for 4 weeks. |
| Pay rule | **Fixed rate per point, published caps, carry-forward** | Rules, not judgement, are what keep this from being a discretionary scheme. See `MO_REWARDS_FORMULA.md`, `MO_ABUSE_POLICY.md`. |
| Recovery | **No freeze, no permanent delegate** | A delegate that can move anyone's MO is read as rug risk and as operator control. Clawback is from a review bond and future pay only, and the policy says so. |

## Built around ZEC

1. **ZEC is the privacy option for rewards,** paid shielded, once a month, at one rate per batch.
   The monthly MO→ZEC sale is split into randomly timed pieces over a day.
2. **The treasury can hold shielded ZEC** and the subscription may also accept ZEC.
3. **MO/ZEC can be the pool pair** once a Solana ZEC with real liquidity is confirmed.
4. **Native MO on Zcash later,** if Zcash Shielded Assets ever activate. Not soon: still Draft and
   left out of NU7. It would add a second MO, not remove the bridge, so nothing waits on it.

To confirm before mainnet: which ZEC on Solana has real liquidity, and the route to shielded
ZEC (today it means an exchange, i.e. a custodian, for each monthly batch).

## Keys and treasury

- **Treasury:** Squads multisig, 2-of-3, one key offline. Published address, published spending
  categories (hosting, data, legal, liquidity, rewards top-up), quarterly reconciliation.
- **Fee withdraw authority:** the Squads vault. Spending limits only cover transfers, not program
  instructions, so collecting fees is a proposal: one approval a week that harvests, splits
  50/40/10 and funds the rewards pot.
- **Rewards pot:** a separate Squads vault (its own vault index), not the main treasury.
- **Rewards payouts:** a hot operator key with an MO spending limit on the rewards pot only, set
  to exactly the weekly cap plus fee gross-up. Only cold keys raise it or change destinations.
  The payout run warns when a run uses 90% of the limit. Worst case if the hot key leaks: one
  week's cap per week until someone notices.
- **Weekly reconciliation** (`token/out/rewards-<week>.json`): fees in, split, pool before/after,
  earned, paid, bonded, carried, fees paid on payouts, txids. Shielded ZEC payouts are recorded
  in full privately, since the chain shows nothing.

## Token

- Standard: SPL Token-2022, 9 decimals (to confirm), fixed supply minted once.
- Mint authority **revoked** after mint; freeze authority **revoked**. No upgrade path.
- Supply: `[PLACEHOLDER: total supply, from the whitepaper]`.
- Allocation: `[PLACEHOLDER: legacy credit holders %, liquidity %, treasury %, rewards pool %]`.
- Transfer fee (Token-2022 extension): 2% at launch, 1% by the published step-down, with a maximum fee per transfer.
  Collected fees are withdrawn by a withdraw authority held by the treasury multisig.

## Where the fee goes

Split 50 / 40 / 10: rewards pool (paid in MO) / treasury / liquidity. The 10% is upkeep, not
growth: 10% of a 2% fee is 0.2% of volume, so the pool must be seeded separately at launch.
Seed: one month of expected subscription buying, both sides of the pool:
`250 MO × [ASSUMPTION: expected subscribers]` of MO plus the same value in the paired asset
(100 subscribers → 25,000 MO + its value in ZEC/USDC).
Rules and limits: `MO_REWARDS_FORMULA.md`.

## Legacy credits

- Frozen, reconciled snapshot of morality.network balances (never a live table) → Merkle tree
  (`token/scripts/05`) → root published → an existing audited Solana merkle-distributor.
- Claims are by balance, not by account. **Check outstanding:** whether morality.network ever gave
  sign-up credits. Nothing in this repo records one. If it did, the leaf changes: weight claims by
  reconciled activity, not raw balance, or the tree is inflated by registrations.
- Claim deadline `[PLACEHOLDER]`; unclaimed balances go to the treasury after it.
- Same rules as the Base `MoClaimDistributor`: each new epoch retires the previous one, so no
  balance can be claimed twice; unclaimed tokens return to the treasury after `[PLACEHOLDER]`.

## Subscription

The `/markets` terminal subscription becomes a monthly payment in MO: **250 MO a month**, which is
also the stake for earning rewards. It is the token's one plainly non-speculative use and leads
every legal memo and every page about MO. The transfer fee applies to the payment.

## Questions for the solicitor

1. Is a token with a trading fee that funds ZEC rewards for site activity (not for holding) a
   security or a regulated cryptoasset in the UK and the US? What changes would make it not one?
2. How can it be promoted to UK users under the FCA financial-promotion rules for cryptoassets,
   if at all? Do we need to block the UK or US from the token sale or the rewards?
3. Do ZEC rewards to individuals create tax-reporting or KYC duties for us?
4. Does migrating morality.network credits create obligations to the original credit holders?
5. Is a ZCAT-style holder payout ever acceptable for a named, UK-based operator? (Current
   design says no.)
6. **Employment status:** with a fixed rate, weekly pay and audits, could regular task-doers be
   workers or employees (PAYE, pension auto-enrolment, minimum wage)? The formula offers tasks
   rather than assigning them; is that enough?
7. **Promotion, specifically:** since October 2023, promoting qualifying cryptoassets to UK
   persons falls under s.21 FSMA. What can the site and the launch copy say?
8. VAT on subscription income received in MO.

## Build order (after sign-off)

1. Devnet: mint, transfer fee, fee withdrawal, merkle claim, subscription payment.
2. Rewards ledger on pooter.world (points, caps, payouts) running against devnet.
3. Security review of the scripts and the claim snapshot.
4. Mainnet mint, authorities revoked, liquidity, first claim epoch.
