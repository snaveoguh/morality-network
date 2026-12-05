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
| ZEC payouts | **For taking part only. No payouts for holding.** | Pro-rata payouts to holders funded by trading fees resemble profit-sharing, the core of a security. Rewards for work done on the site are payment for a service. To be confirmed by the solicitor. |

## Built around ZEC

1. **MO/ZEC is the main pool.** Liquidity pairs MO against ZEC on Solana (as ZCAT does on
   StonkFun), not SOL or USDC, so MO's price tracks ZEC and fee conversion is one swap.
2. **Fees become ZEC.** A keeper (Railway, beside the trader) harvests withheld transfer fees on
   a schedule, swaps MO → ZEC through that pool and splits the ZEC: rewards pool / treasury.
   Every batch is published.
3. **Rewards are paid in native, shielded ZEC** on Zcash, to an address the person gives:
   "earn private ZEC for holding politicians to account". Not tied to MO held.
4. **Treasury holds shielded ZEC.** The `/markets` subscription is priced in MO and may also
   accept ZEC sent to a shielded address.
5. **Native MO on Zcash later.** If Zcash Shielded Assets reach mainnet, MO is issued there and
   swapped 1:1. Supply and allocation are fixed now so that move is clean.

To confirm before building: which ZEC representation on Solana has real liquidity (reports
mention a "Zolana" bridge backed by NEAR Intents), and the route from it to native shielded ZEC
(NEAR Intents is the likely one). Devnet uses a stand-in ZEC token.

## Token

- Standard: SPL Token-2022, 9 decimals (to confirm), fixed supply minted once.
- Mint authority **revoked** after mint; freeze authority **revoked**. No upgrade path.
- Supply: `[PLACEHOLDER: total supply, from the whitepaper]`.
- Allocation: `[PLACEHOLDER: legacy credit holders %, liquidity %, treasury %, rewards pool %]`.
- Transfer fee (Token-2022 extension): `[PLACEHOLDER: e.g. 3%]`, with a maximum fee per transfer.
  Collected fees are withdrawn by a withdraw authority held by the treasury multisig.

## Where the fee goes

1. **Rewards pool (ZEC):** a share is swapped to ZEC and paid to people for taking part.
2. **Treasury:** a share funds the site.
3. **Liquidity:** optional share added to the MO pool.

Split: `[PLACEHOLDER: e.g. 50 / 40 / 10]`. Swaps and payouts run on a schedule, not per trade,
and every batch is published (amounts, recipients' public addresses, transaction ids).

## ZEC rewards: who earns what

Paid for actions that are checked, not for holding MO. Candidates:

- reviewing a Claim Ledger verdict that a second reviewer confirms;
- flagging a ministerial correction that is then matched to the record;
- rating sources, weighted and capped per person per week.

Rules: a published points table, a weekly cap per person, sybil checks (one linked identity per
person), payouts to a shielded or transparent ZEC address the person gives. Holding MO may be
required to take part (to resist spam) but **the payout does not scale with MO held**.

## Legacy credits

- Snapshot of reconciled morality.network balances → Merkle tree → Solana merkle-distributor
  program (an existing audited one, e.g. the Jito/Saber distributor), one epoch at a time.
- Same rules as the Base `MoClaimDistributor`: each new epoch retires the previous one, so no
  balance can be claimed twice; unclaimed tokens return to the treasury after `[PLACEHOLDER]`.

## Subscription

The `/markets` terminal subscription becomes a monthly payment in MO (today it only checks a
held balance). Price: `[PLACEHOLDER: MO per month]`. The transfer fee applies to the payment.

## Questions for the solicitor

1. Is a token with a trading fee that funds ZEC rewards for site activity (not for holding) a
   security or a regulated cryptoasset in the UK and the US? What changes would make it not one?
2. How can it be promoted to UK users under the FCA financial-promotion rules for cryptoassets,
   if at all? Do we need to block the UK or US from the token sale or the rewards?
3. Do ZEC rewards to individuals create tax-reporting or KYC duties for us?
4. Does migrating morality.network credits create obligations to the original credit holders?
5. Is a ZCAT-style holder payout ever acceptable for a named, UK-based operator? (Current
   design says no.)

## Build order (after sign-off)

1. Devnet: mint, transfer fee, fee withdrawal, merkle claim, subscription payment.
2. Rewards ledger on pooter.world (points, caps, payouts) running against devnet.
3. Security review of the scripts and the claim snapshot.
4. Mainnet mint, authorities revoked, liquidity, first claim epoch.
