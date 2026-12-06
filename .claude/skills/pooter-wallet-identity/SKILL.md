---
name: pooter-wallet-identity
description: pooter.world identity contract v1 (one identity across SIWE, email login and API tokens) and the non-custodial wallet rules. Load before touching auth, sessions, login, API tokens, `getAuthContext`, linked wallets, `WalletSetup`, or anything that handles keys, mnemonics or signatures.
---

# pooter.world: wallet and identity

## Identity contract v1
- One helper: `getAuthContext(request)` in `web/src/lib/auth-context.ts`. Use it in every route; do not read the session or bearer header yourself.
- It accepts `Authorization: Bearer pat_…` (`web/src/lib/api-tokens.ts`, migration 011) or the iron-session cookie, and returns `{ accountId?, address?, scopes, via }` either way, so routes work for web, extension and mobile alike.
- Joining rule: a wallet address in `pooter.account_wallets` resolves to that account (`findAccountIdByAddress` in `web/src/lib/account-wallets.ts`). A SIWE login and an email login by the same person are one identity.
- The join is best-effort: if Postgres is down the session identity still comes back without `accountId`. Don't make it fatal.
- Accounts and MO balances: `web/src/lib/accounts.ts` (migration 006). Wallets: migration 007.

## Wallets are self-custody
- The server NEVER sees, generates, stores, logs or receives a private key or mnemonic. Not in a route, a worker, a script, a log line or a test fixture with real values.
- Wallets are generated in the browser (BIP-39, `WalletSetup.tsx`); the mnemonic never leaves the device.
- The server stores only the address and a signature proving control at link time (`/api/account/wallet/{nonce,link}`, nonces expire after 15 minutes).
- Never add server-side recovery, "backup your phrase to us", or custody of user funds.
- Server-held keys that do exist are operator keys (trader agent, LedgerAnchor operator) and live only in Railway env vars. Never print, commit or copy them.

## Gotchas
- `siwe` exports `generateNonce` (not `generateSiweNonce`) and needs `ethers` as a peer dependency.
- iron-session v8 has no `IronSessionData` export; define your own interface.
