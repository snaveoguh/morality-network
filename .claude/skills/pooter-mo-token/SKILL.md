---
name: pooter-mo-token
description: Rules for the MO token on pooter.world: the five soundness rules, the UK FSMA / FCA financial-promotion limits (no profit share, no promotion to buy), and the legacy claim flow via `MoClaimDistributor`. Load before writing any code, copy, UI, tokenomics, contract or post that mentions MO, balances, claims, airdrops, rewards or the token's price.
---

# pooter.world: MO token

## The five soundness rules
1. **Fixed supply.** Minted once to the treasury Safe. No mint function, no owner, no inflation.
2. **Every MO is the price of one thing.** MO is spent on something specific on the platform; it is not a share of anything.
3. **No discretionary levers.** No buybacks, burns, rate changes or supply tweaks decided by anyone.
4. **Pro-rata liability.** Whatever MO is owed is owed pro rata to holders; no one gets a preferred claim.
5. **Yield only for verifiable work.** MO is earned only for work that can be checked (for example a reviewed claim). Never for holding, staking or waiting.

If a proposal breaks one of these, say so and stop.

## UK law (FSMA / FCA crypto financial promotions)
- MO is very likely a qualifying cryptoasset. pooter.world is not authorised to promote it.
- No profit share, revenue share, dividend or "returns" language.
- Nothing that invites or induces anyone to buy, sell or hold MO: no "buy MO", price-up copy, "earn X MO" incentives, or links to exchanges.
- Mobile app v1 carries no MO at all (see `docs/appstore-readiness.md` §5.1).
- Describing what exists (a balance, a claim) is fine; selling it is not.

## Claim flow (legacy balances)
- Contracts: `contracts/src/MoToken.sol` (fixed-supply ERC-20), `contracts/src/MoClaimDistributor.sol` (Merkle claim per epoch; root set only by the Safe; claimed bitmap; recover-to-Safe). Deploy script `contracts/script/DeployMoClaim.s.sol`.
- DB: migration `012_mo_claims.sql` (`pooter.mo_claim_epochs`, `pooter.mo_claim_leaves`); balances in `pooter.mo_ledger`.
- Snapshot: `web/scripts/build-claim-snapshot.mjs` builds an OZ standard Merkle tree from `mo_ledger` balances x primary linked wallets.
- API: `/api/account/claim-proof`, then `/api/account/claim-confirm` (verifies the `Claimed` event on-chain and appends one idempotent `onchain_claim` debit).
- UI: `MoClaimPanel` on /account, hidden until `NEXT_PUBLIC_MO_CLAIM_DISTRIBUTOR` is set and the account has a leaf.
- Epochs: set the new root and retire the previous one in ONE Safe batch, because trees are built from live balances.
- Only signature-proven linked wallets can claim (see `pooter-wallet-identity`).
- Token address is env-driven (`NEXT_PUBLIC_MO_TOKEN_ADDRESS`); the old Base MO in CLAUDE.md is the legacy token.
