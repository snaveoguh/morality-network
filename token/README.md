# MO token tooling (devnet only)

Scripts for MO on Solana (Token-2022) and the ZEC rewards payouts. Design and open legal
questions: [`docs/MO_TOKEN_SPEC.md`](../docs/MO_TOKEN_SPEC.md).

**Nothing here touches mainnet.** `lib/config.mjs` refuses any Solana cluster but devnet/localnet,
and `lib/zcash-rpc.mjs` refuses to send unless the Zcash wallet reports `test` or `regtest`.
Devnet keys are generated into `.keys/` (git-ignored, mode 0600).

## Flow

```
legacy credits ──05──► claim tree (frozen snapshot → root + proofs) ──► distributor program (later)

treasury ──01──► MO mint (Token-2022, 2% transfer fee, no freeze, mint authority revocable)
          ──03──► trades withhold fees in holders' accounts
          ──04──► keeper withdraws fees and splits them: rewards pool 50% / treasury 40% / liquidity 10%
site tasks ──06──► weekly: points × 1 MO → MO paid from the pool (+ reconciliation record)
                    └─ ZEC opt-ins queued ──08──► monthly: one rate, z_sendmany (shielded, testnet)
/markets payment ──07──► check the treasury received the price net of fee
```

## Run

```bash
npm install
npm test                      # offline: fees, split, claim tree, rewards, RPC, subscription
```

Devnet (the public RPC no longer airdrops to scripts):

1. `npm run mint` once: it creates `.keys/treasury.json`, prints its address and fails asking for SOL.
2. Send 2–5 devnet SOL to that address at https://faucet.solana.com.
3. `npm run mint`, `npm run zec`, `npm run trade`, `npm run harvest`. Each writes state to
   `.keys/devnet-state.json`; `harvest` publishes `out/harvest-*.json`.

Offline:

```bash
npm run claims  -- examples/balances.sample.json 1     # → out/claims-epoch-1.json
npm run payouts -- examples/week.sample.json           # dry run → out/rewards-2026-W49.json
```

ZEC opt-in batch on testnet (`npm run zec-batch -- <zatPerMo> <accounts.json> --send`): run a
zcashd-compatible wallet (zallet or zcashd) on testnet, fund a shielded address in it with testnet
ZEC, then set `ZCASH_RPC_URL`, `ZCASH_RPC_USER`, `ZCASH_RPC_PASSWORD` and `ZCASH_FROM`. The wallet
keeps the keys; these scripts only ask it to send.

## Rewards rules

Published in `docs/MO_REWARDS_FORMULA.md` and `docs/MO_ABUSE_POLICY.md`; the numbers live in
`lib/rewards.mjs` (`POINTS`, `RULES`). In short: 1 MO per point; 50 points a week for the first
8 paid weeks, 200 after; subscribers only (250 MO/month, more than a new account can earn);
20,000 points a week in total (fees budgeted separately); owed-but-unpaid carries forward; new points pause when the pool is
under 4 weeks of runway; 25% of all pay held as a bond up to 100 MO; CI fails if the stake invariant breaks. MO balance plays no part.

## Placeholders

Supply, fee, split, points values, subscription price, the credit→MO ratio, and the mainnet ZEC
route on Solana are all placeholders until the whitepaper figures and legal review are in.
The claim-leaf encoding must be matched to the distributor program chosen before mainnet.
