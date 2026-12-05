# MO token tooling (devnet only)

Scripts for MO on Solana (Token-2022) and the ZEC rewards payouts. Design and open legal
questions: [`docs/MO_TOKEN_SPEC.md`](../docs/MO_TOKEN_SPEC.md).

**Nothing here touches mainnet.** `lib/config.mjs` refuses any Solana cluster but devnet/localnet,
and `lib/zcash-rpc.mjs` refuses to send unless the Zcash wallet reports `test` or `regtest`.
Devnet keys are generated into `.keys/` (git-ignored, mode 0600).

## Flow

```
legacy credits ──05──► claim tree (root + proofs) ──► distributor program (later)

treasury ──01──► MO mint (Token-2022, 3% transfer fee, no freeze, mint authority revocable)
          ──03──► trades withhold fees in holders' accounts
          ──04──► keeper withdraws fees → swaps MO→ZEC (devnet: stand-in ZEC from 02) → split
                     rewards 50% ─┐   treasury 40%   liquidity 10%
site points ledger ──────────────┴─06──► weekly batch ──► z_sendmany (shielded ZEC, testnet)
/markets payment ──07──► check treasury received the price net of fee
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
npm run payouts -- examples/week.sample.json 0.5       # dry run → out/rewards-2026-W49.json
```

ZEC payouts on testnet (`--send`): run a zcashd-compatible wallet (zallet or zcashd) on testnet,
fund a shielded address in it with testnet ZEC, then set `ZCASH_RPC_URL`, `ZCASH_RPC_USER`,
`ZCASH_RPC_PASSWORD` and `ZCASH_FROM` (that shielded address) and add `--send`. The wallet keeps
the keys; these scripts only ask it to send.

## Rewards rules (lib/rewards.mjs)

- Points only for checked actions in the published table; unknown actions earn nothing.
- Caps: 200 points per person per week; source ratings at most 30 of those.
- Pay is pro-rata by points, at most 10% of the week's pool per person, minimum 0.0001 ZEC;
  anything unpaid rolls over.
- **MO balance plays no part in the amount.** It may gate taking part (anti-spam), never pay.
- Two accounts with the same payout address are both held for review.
- The published batch lists account, points and amount; payout addresses are not published.

## Placeholders

Supply, fee, split, points values, subscription price, the credit→MO ratio, and the mainnet ZEC
route on Solana are all placeholders until the whitepaper figures and legal review are in.
The claim-leaf encoding must be matched to the distributor program chosen before mainnet.
