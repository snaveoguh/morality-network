# 🍇 GRAPEVINE — pooter.world

The vine grows **up only**. Every change is a **node** added at the top.
Never edit or delete a node below it — the past is immutable; you only add.

To check out or roll back a past change: climb down to its node, run its `rollback`.

Each node carries: **when · what · why · where · rollback**.

---

## ▲ node 122 · prod memory crash: shared archive caches, container-sized heap, no restart cap

**when** — 2026-12-29
**what** — draft PR into `dev`, four fixes (one commit each).
- `web/railway.json`: `restartPolicyType` `ALWAYS`, no retry cap. `start.mjs` waits 30 s before exiting when Next dies within a minute of starting, so an endless boot loop stays slow.
- `lib/memory.ts` `processFileCache`: one parsed copy per process of `article-archive.json`, `editorial-archive.json` and `illustrations.json`, one load at a time, freed after its TTL. Before, each route bundle kept its own copy for ever (up to 11 bundles for editorials, 8 for cover images) and simultaneous requests each parsed the file.
- `/archive` lists the newest 40 stories per section instead of all 5,000 (23 MB page → 1.5 MB).
- `scripts/heap-limit.mjs`: `--max-old-space-size` is half the container's memory limit; a larger platform `NODE_OPTIONS` value is lowered to it. 2 GB → 1024 MB. No limit found → 2048 as before.
**why** — prod (2 GB) was SIGKILLed 11 times from 19 to 26 December, then stayed down about 40 hours when the 10 retries ran out. Reproduced in Docker at 2 GB with 4096 set and 14 synthetic days of covers: the old code was OOM-killed under load; the new code served the same load with a 494 MB container peak. The ceiling alone is not enough: the old code at 1024 dies with a V8 out-of-memory abort instead.
**checked, not the cause** — AgentBus queue (stops at 500 messages) and Next's in-memory cache (bounded). **left alone** — share images: one very large article photo leaves about 170 MB of WebAssembly memory allocated until restart.
**where** — branch `fix/prod-memory`; `web/` and this file. No migrations, no new dependencies, no trader changes, Railway not touched. Not on prod.
**rollback** — `git revert` the commit concerned. Revert the heap commit together with (or before) the cache commit, never the cache commit alone.

## ▲ node 120 · finds-first front page, feed moved to /news, pw wordmark

**when** — 2026-12-24
**what** — PR 40 into `dev`.
- `/` is a new page: lead find, sign-up form, finds grid, live Claim Ledger figures, a "send a lead" form (`#dig`) and a dated trader panel linking to `/markets`. The previous front page moved to `/news`.
- Finds live in `web/src/data/finds.ts` (5 so far; a `leadOn` date picks the day's lead).
- New routes: `POST /api/finds/subscribe` and `POST /api/leads` (`GET` is operator only). Both save to Upstash (`finds:subscribers`, `finds:leads`) and need `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`.
- Masthead is a plain blackletter "pw"; nav is Today / Finds / Ledger / Send a lead. The header stays at the top (`overflow-x: clip`), and section links clear it.
- No email sender yet: sign-ups are only stored.
**why** — uncovering forgotten stories is the product and the Claim Ledger is the evidence behind it. Hugo approved the mockup on 2026-12-22.
**where** — branch `feat/uncovered-front`; `web/` and this file. No migrations, no new dependencies, no trader changes. Not on prod.
**rollback** — `git revert -m 1` the PR 40 merge commit. Saved sign-ups and leads stay in Upstash.

## ▲ node 119 · Railway bill cut: dead services stopped, dev sleeps when idle, prod restored

**when** — 2026-12-18
**what** — Railway's $100 hard limit removed every deployment at 07:03 UTC (usage $101.92 for Nov 19 – Dec 19; previous invoices $224 / $170 / $103). Hugo raised the hard limit to $120 around 22:00 UTC, and Railway redeployed every service, including the dead ones. Those were then removed again with `railway down` (reversible, nothing deleted):
- faithful-purpose / `radiant-liberation` (builds the dev branch inside the prod project; unknown purpose). `disciplined-serenity` stays off (its redeploy failed to build).
- earnest-love / the stray **production** environment: `morality-network` and `polypooter`. dev.pooter.world runs from the **dev** environment, which stays up.
- spirited-flexibility: app + `Postgres` (not pooter's; owner/purpose of nounirl-bot to confirm).
Dev (`earnest-love / dev / morality-network`): `sleepApplication=true` and `WARM_CACHES=false`. Warm crawls every 4 min would keep it awake; the watchdog pings loopback only.
Running now: prod web, pooter-indexer `Postgres` (the one database shared by dev and prod, TCP proxy `ballast`, 80 GB volume), `pooter-agent-worker` (trader), `pooter1`, dev web (sleeping when idle).
**why** — about $100/month on Railway for one site with a staging copy. Target: under the $20 that the Pro plan already includes.
**where** — Railway only; no code change.
**rollback** — redeploy any removed service from its last deployment (dashboard → Deployments → Redeploy, or the MCP `redeploy`). For dev: `sleepApplication=false`, delete `WARM_CACHES`.

## ▲ node 118 · anonymous comments, web side (Phase 1): seed, handles, PoW, relay route, queue, batch submitter, thread UI

**when** — 2026-12-14
**what** — the web half of `docs/PRIVACY_SPEC.md` Phase 1, all OFF unless `NEXT_PUBLIC_ANON_COMMENTS_ADDRESS` is set (no switch, no reads, no routes, no tick without it).
- `web/src/lib/anon-comments-abi.ts`: the `AnonComments` ABI (`postSigned`, reads, `usedNonce`, `AnonCommentCreated`), coded against the interface on `feat/anon-comments-contract`.
- `web/src/lib/anon/`: `config.ts` (every §6 env var with its default), `typed-data.ts` (§2a `AnonIdentity` and the `AnonPost` EIP-712 type; hand-built digest pinned to viem's `hashTypedData` in a test), `handle.ts` (§2b thread key, word handle + colour), `pow.ts` + `pow.worker.ts` + `pow-client.ts` (§2h sync sha256 from `@noble/hashes/sha2`, mined in a Web Worker on submit; one `verifyPow` for client and server), `validate.ts` (1..2000 bytes, deadline ≥ now + 2 ticks, PoW, signer == handle), `rate-limit.ts` (limit/budget maths), `ip-hash.ts`, `relay-store.ts` (Postgres), `relay-submitter.ts` (batch tick), `seed.ts` (sign twice → PRF passkey → random seed + forced backup file), `store.ts` (IndexedDB: seed, switch, pending payloads, visited threads), `compose.ts`, `merge.ts`.
- Routes: `POST /api/relay/comment` (no session/cookies, no request logging, 202 queued / 429 plain message), `GET /api/relay/pow` (current bits = base + floor(4 × spent/cap) + slow mode), `GET /api/cron/anon-relay` (CRON_SECRET, one batch by hand).
- Tick: `web/src/instrumentation.ts` runs `runRelayBatch` every `RELAYER_BATCH_INTERVAL_MS` (30 s) in the web process, only when the address, `RELAYER_PRIVATE_KEY` and `DATABASE_URL` are all set. A Postgres advisory lock stops replicas double-sending. Random order, `eth_call` simulate, reserve gas × maxFee (+ L1 fee) against the daily cap before sending, reconcile to the receipt, delete on landing, drop on a used nonce.
- `web/migrations/019_anon_relay.sql`: `pooter.relay_queue` (payload only, no IP, no accept time), `relay_daily_spend`, `relay_rate_counters`, `relay_slow_mode`. **Not run anywhere.**
- UI: "Post anonymously" switch in `CommentThread.tsx`; new parts in `web/src/components/entity/anon/` (explainer + seed flow, form with PoW progress, posting state that resends the stored body verbatim and re-signs only after the deadline, on confirm; anon posts with handle, dot, "unverified handle", "you", no tip/vote). Wallet and anon comments merged in time order.
- Also fixes a pre-existing lint error in `CommentThread.tsx` (`LinkifyText` mutated a module-level regex during render), because CI lints changed files.
- Tests: `web/src/lib/anon/__tests__/anon.test.ts` (29: handles, typed-data vs viem, PoW, validation, rate-limit maths, merge).
**why** — Phase 1 of the privacy spec: take the wallet off the record of who said what. The contract is being built in parallel; this side ships dark until it's deployed.
**where** — branch `feat/anon-comments-web` off `dev`; touches only `web/` and this file. Out of scope: Phase 2 proofs, the /account "Your anonymous posts" panel (TODO at §2g in `useAnon.ts`; visited threads are already recorded locally), moderation UI (`/api/anon/hidden`, report link).
**rollback** — `git revert` the merge. Nothing is live until `NEXT_PUBLIC_ANON_COMMENTS_ADDRESS` is set; unsetting it turns everything off again. If migration 019 was applied, `DROP TABLE pooter.relay_queue, pooter.relay_daily_spend, pooter.relay_rate_counters, pooter.relay_slow_mode;`.

## ▲ node 117 · Ask works with the indexer down: AI spend meter moves to the web Postgres; private Ask (Tier A) behind a flag

**when** — 2026-12-14
**what** — The AI spend meter (the source for every `AI_BUDGET_*` cap) now reads and writes `pooter.ai_spend_events` in the web app's own Postgres (new migration `web/migrations/020_ai_spend_meter.sql`, code in `web/src/lib/server/ai-meter.ts`, wired in `ai-telemetry.ts` `fetchAIUsageSummary` / `recordAIUsage`). A service without `DATABASE_URL` still uses the indexer meter, and the indexer still gets a best-effort copy of every row. When the meter can't be read, the last good reading plus this instance's own calls since then are used for up to `AI_BUDGET_METER_MAX_STALE_MS` (default 5 min, max 30). After that, or when there has been no good reading since boot, paid providers fail closed exactly as before. Caps, `AI_BUDGET_FAIL_OPEN` and `AI_DISABLED_PROVIDERS` are unchanged.
New `POST /api/ask/private` (privacy spec §5 Tier A), off unless `PRIVATE_ASK_ENABLED=true` (404 otherwise). It gives the same answers as the Ask box but stores and logs no question text: the route logs one `{ts,status,provider,latencyMs}` line, `ai-provider.ts` writes no log lines inside a private call (`server/ai-private.ts`), and the meter row carries no error text. Nothing from the visitor's request is forwarded. Limits are per IP via a daily-salted hash (`lib/private-ask.ts`, `pooter.private_ask_counters`; env `PRIVATE_ASK_DAILY_PER_IP`=20, `PRIVATE_ASK_DAILY_CAP`=1000, `PRIVATE_ASK_IP_SALT`). Not MO-gated. Spend goes on the same meter. Tier B (browser-direct Venice key) is not built.
**why** — From 2026-11-10 `pooter-indexer` had no deployment, so every meter read returned `Indexer 404: Application not found` (`ai-telemetry.ts:102` via `indexer-backend.ts:59`). `ai-provider.ts:407-430` turned that into "budget meter unavailable" for anthropic and openai, both capped. The free routes were failing too: the hub got Groq 429s and Venice was overloaded (429). So `/api/brief/chat` returned 502 on every question. Prod log 2026-12-14 17:38Z: `anthropic skipped: budget meter unavailable` … `[brief-chat] failed: Error: openai skipped: budget meter unavailable`. Postgres was online the whole time.
**where** — branch `fix/ask-meter` off `dev`, PR into `dev`. Tests: `web/src/lib/__tests__/ai-meter.test.ts`, `ask-private-route.test.ts`.
**ops** — run migration 020 (`node web/scripts/migrate.js`) on the prod DB **before** this deploys. Without the table, every meter read fails and paid AI stays fail-closed (safe, but Ask stays down). With Postgres down too: up to 5 min on the last reading plus local spend, then fail closed.
**rollback** — `git revert` the merge. `pooter.ai_spend_events` / `pooter.private_ask_counters` can stay (unused) or be dropped. No env changes are needed to roll back.

## ▲ node 116 · post.circom: anonymous member post circuit, Merkle template moved to circuits/lib, both circuits compiled

**when** — 2026-12-14
**what** — new `circuits/post/post.circom`, `Post(20, 5)` per `docs/PRIVACY_SPEC.md` §3b: commitment + Merkle inclusion, `pseudonym = Poseidon(1, idNullifier, entityExt)`, `postNullifier = Poseidon(2, idNullifier, entityExt, postIndex)`, `Num2Bits(5)` on `postIndex`, `contentHash` squaring marked SECURITY-CRITICAL. Public order `[root, pseudonym, postNullifier, entityExt, contentHash, postIndex]` = `AnonComments.postProven pub[0..5]`. `MerkleInclusion` moved unchanged from `vote.circom` to `circuits/lib/merkle.circom`; `vote.r1cs` byte-identical before/after (sha256 `c6457608…`). First real constraint counts: post 12,265 (5,733 non-linear), vote 11,441 (5,410), default `--O1`, 2^14 ptau; `--O2` would give 5,658 / 5,343. Witness + Groth16 tests in `circuits/post/test/` (17 pass): range check incl. p-1/p-32, wrong pseudonym/nullifier/root/member, tamper `pub[4]`/`pub[5]` fails. `build.sh` documents the ceremony (published ptau blake2b check, 3 contributions, beacon, `zkey verify`, export `PostVerifier.sol`); nothing generated is committed (`circuits/.gitignore`).
**finding** — with the squaring removed, a tampered `pub[4]` still fails under snarkjs: `groth16 setup` adds one constraint per public input. The squaring is kept as defence in depth; spec §3b now says so. Also: both published URLs for `powersOfTau28_hez_final_14.ptau` return 403/404 today.
**why** — Phase 2 needs a circuit before `PostVerifier` and the `AnonComments` proven path can be deployed; spec §3b asked for measured constraint numbers and the vote r1cs check.
**where** — `circuits/lib/merkle.circom`, `circuits/vote/vote.circom` (include only), `circuits/post/*`, `circuits/.gitignore`, `docs/PRIVACY_SPEC.md` §3b; branch `feat/post-circuit` off `dev`. Nothing deployed, no zkey or verifier generated.
**rollback** — `git revert` the commit. Circuits and docs only.

## ▲ node 115 · AnonComments contract: signed-handle posts (Phase 1) and proven-member posts (Phase 2, off until a verifier is set)

**when** — 2026-12-14
**what** — new `contracts/src/AnonComments.sol` (UUPS: Initializable, UUPSUpgradeable, OwnableUpgradeable, EIP712Upgradeable; OZ v5.6.1), per `docs/PRIVACY_SPEC.md` §2d and §3c. All state is in one ERC-7201 namespace `pooter.storage.AnonComments` (slot `0x3ad43f6c…68ae00`, asserted in a test). `postSigned` (relayer only): deadline, unordered `usedNonce[handle][nonce]`, EIP-712 signature by the handle (domain `AnonComments`/`1`, type `AnonPost(bytes32 entityHash,bytes32 contentHash,uint256 parentId,uint256 nonce,uint256 deadline)`), stores mode 1, postIndex 0. `postProven` (anyone): reverts `ProvenPostingDisabled` while `postVerifier` is unset; otherwise runs the §3c checks in order: root, entityExt = `keccak256(abi.encode(entityHash)) % p`, the security-critical content binding `keccak256(abi.encode(entityHash, parentId, content)) % p`, content/parent, `pub[5] < 32`, per-entity nullifier, proof. Both write through one `_store` (1..2000 bytes, parent in the same entity). `setRelayer`/`setPostVerifier`/`setMembership`/`setRootMaxAge` are owner-only and emit events. Reads match `MoralityComments` (`getComment`, `getEntityComments`, `getEntityCommentCount`). Also `contracts/test/AnonComments.t.sol` (42 tests behind an ERC1967Proxy: every contract-level item in §2f and the §3c checks with a mock verifier and registry) and `contracts/script/DeployAnonComments.s.sol` (implementation + proxy, owner/relayer from env; not run).
**gap** — `MembershipRegistry` keeps `knownRoot` but no time per root, so `ROOT_MAX_AGE` can't be checked against it directly. AnonComments stamps a root the first time it sees it as the registry's current root (permissionless `syncRoot()`, or any `postProven` against it). The current root is always accepted. An older root is accepted for `rootMaxAge` after its stamp. A root that was replaced before anyone stamped it is rejected. The operator should call `syncRoot()` after each `setRoot`. The registry is unchanged; a per-root timestamp there would remove this.
**why** — Phase 1 of the privacy spec: anonymous comments with no wallet onchain. Phase 2's entry point ships now so the web relay and circuit can target a fixed ABI.
**where** — branch `feat/anon-comments-contract` off `dev`. `contracts/` only. Nothing deployed.
**rollback** — `git revert` the commit. No deployment, env or data changes.

---


## ▲ node 114 · CI: type-check, test and lint every PR into dev/main; forge build + test when contracts change

**when** — 2026-12-12
**what** — new `.github/workflows/pr-checks.yml`, on `pull_request` to `dev` and `main`. Job `web`: `npm ci --legacy-peer-deps` (npm cache on `web/package-lock.json`, Node 22), `npm run typecheck` (`tsconfig.json`), `tsc -p tsconfig.worker.json --noEmit`, `vitest run`, then `eslint` on the web JS/TS files the PR changes (batched through `xargs`). Job `contracts`: only when `contracts/**` changes, checkout with submodules (OpenZeppelin, OZ upgradeable, forge-std are git submodules under `contracts/lib/`), `foundry-rs/foundry-toolchain@v1` pinned to Foundry v1.10.1, `forge build`, `forge test`. A `changes` job diffs the PR against its merge base to decide; edits to the workflow file itself run both jobs, and a failed merge-base runs both too. Also re-points the `contracts/lib/openzeppelin-contracts` gitlink from a local-only commit to upstream v5.6.1; existing clones need `git submodule update --init`. The existing cron workflows (crons, pooter1, pregenerate, prod-smoke, trader-cycle) are untouched.
Turning on the tests surfaced two stale tests on `dev`, both fixed here to match deliberate code changes: `test_stakeRequiresMarketExists` → `test_stakeAutoCreatesMarket` (stake auto-creates since 53ba38ca) and `agent-bus.test.ts` expecting `POST` where `bus.ts` sends `PUT` (Ponder 0.7 maps `post()` to `put()`).
Also runs on direct pushes to `dev` as a backstop (a push can't be blocked, but it shows red), because nodes 101–114 all landed as direct pushes. `forge test` does the build itself; the lint step is skipped when no web JS/TS changed.
**why** — nothing type-checked a PR. The only gate was the husky pre-commit `tsc`, which fails without `node_modules` and is skipped with `--no-verify` (PRs #25, #26); Railway's `next build` only type-checks after a merge to `dev`/`main`. `docs/PRIVACY_SPEC.md` §8 makes a typecheck + `forge build` PR check a precondition for merging Phase 1 (anonymous comments).
**where** — `.github/workflows/pr-checks.yml`, branch `chore/pr-checks` off `dev`. Required vs advisory: set in GitHub branch protection, not in this file; see the PR for the first run's result.
**rollback** — `git revert` the commit (or delete the workflow file). CI only; nothing deployed, no env or data changes.

## ▲ node 113 · privacy spec revised after review: contract checks, circuit range check, ZEC scanner, spam, UI

**when** — 2026-12-12
**what** — `docs/PRIVACY_SPEC.md` revised after Venice AI's review of the
merged file. AnonComments: 1..2000-byte content, parent must exist in the
same entity, `mode` constant per function, `postIndex` stored as a hint,
UI always relays proofs. post.circom: `Num2Bits(5)` replaces `LessThan(6)`
(field wraparound let p-1..p-32 through). The `contentHash` squaring is kept
and marked security-critical, with a test (the review's "dead weight" call was
declined: an unconstrained Groth16 public input isn't bound). ZEC: Rust
scanner vendoring zcash_client_backend, phase 3–4 weeks, totals can go
down, payouts only from final credits, dust minimum. New §2g UI and §2h
spam (20-bit PoW, reports, UI-only hiding). Seed fallback: PRF passkey on
pooter.world before a backup file. Risk recorded: no CI runs tsc on PRs.
Full table in the spec's §9b.
**second pass** (same day, same PR) — after Venice's review of the revision:
unordered nonces (`usedNonce[handle][nonce]`) because batches submit in random
order; Postgres relay queue + client resubmit; `setRelayer`; ERC-7201 storage;
`postIndex` made public input `pub[5]` (`uint[6]`); `Post(levels, LOG_MAX_POSTS)`;
PoW 18 bits, sync hash in a Web Worker, mined on submit, scaled with spend, 5%
cap share per IP-hash; "your posts" panel reads visited threads instead of
querying logs by handle; ZEC finality by scanned block height. Logged in §9c.
**why** — the contract-level gaps would have been built into Phase 1 if left
in the file.
**where** — `docs/PRIVACY_SPEC.md`, branch `docs/privacy-spec`, PR into `dev`.
**rollback** — `git revert` the commit; docs only.

## ▲ node 112 · privacy spec: anonymous posting, ZEC donations, private Ask (docs only)

**when** — 2026-12-11
**what** — new `docs/PRIVACY_SPEC.md`: threat model, Phase 0 gates, Phase 1
pseudonymous handles (EIP-712 seed, per-thread signing key, new
`AnonComments` contract, relayer), Phase 2 ZK member posting
(`circuits/post/post.circom`, pseudonym + post nullifier, domain-separated
from `vote.circom`), Phase 3 shielded ZEC donations (viewing-key daemon,
memo join key, reorg window), Phase 4 private Ask (browser-direct Venice
key), relayer spend cap, env vars, acceptance tests, open risks. README:
stale "dev is broken" line replaced (dev auto-deploys from GitHub `dev`,
last good build 2026-12-08 at 1e1700e); spec linked from the docs index.
**why** — every comment, vote, rating and tip is `msg.sender` on Base, so
posts link to wallets. First draft by Venice AI; facts checked against code
and Railway, and corrections listed in the spec's §9 (comments read from the
contract not the indexer, so Phase 1 is not indexer-gated; indexer down
since 2026-11-10, not July; unsigned pseudonyms replaced with a per-thread
key; tip `anonymous` flag dropped because tx.from is public).
**where** — `docs/PRIVACY_SPEC.md`, `README.md`, branch `docs/privacy-spec` off `dev`.
**rollback** — `git revert` the commit; docs only, nothing deployed.

## ▲ node 110 · home: "Your day" topic chips answer at once instead of hanging on a cold AI brief
- **when** — 2026-12-06
- **what** — `/api/brief` now calls `getDayBriefFast`: if a topic's AI brief isn't ready within 2.5s it returns the plain headlines for that topic (marked `pending`, `no-store`) while generation finishes in the background. `DayBrief.tsx` ignores late responses from an earlier chip click, remembers fetched topics for the visit, and re-asks every 6s (up to 4 times) while a stand-in is showing, swapping in the AI rundown when it lands.
- **why** — only `all` is warmed at boot, so the first click on UK politics / World / etc. per server life blocked on a full LLM generation (measured 11.7s for Environment; longer when providers fall back) while the old Everything brief sat at 50% opacity, so the chips looked dead. Out-of-order responses could also leave the wrong topic's brief under the selected chip. No extra LLM calls: topics still generate only when someone asks.
- **also** — World chip no longer takes Westminster stories (Guardian Politics, Guido): `politics`-category items that `politicsReach` calls `uk`/`uk-actor` stay under UK politics only; and when a chip's fetch fails with nothing cached, the brief says "Couldn't load X just now. Showing Y instead." with a Try again link instead of silently showing the old topic.
- **where** — `fix/day-brief-tabs` off `dev`. `web/src/lib/day-brief.ts`, `web/src/lib/day-brief-types.ts`, `web/src/app/api/brief/route.ts`, `web/src/components/brief/DayBrief.tsx`. tsc, eslint and the day-brief vitest suite run green in a cloud session; merged to `dev` for dev.pooter.world, not on `main`.
- **rollback** — `git revert` the commit. No data or schema changes.

## ▲ node 109 · trader: price stop widened 2% → 4%, trail and TP widened, positions back to $65
- **when** — 2026-12-08 ~17:26 UTC
- **what** — env only, on `pooter-indexer / production / pooter-agent-worker` (redeploy `34f9ea56`): `TRADER_STOP_PRICE_PCT` 0.02 → 0.04, `TRADER_TRAIL_ACTIVATION_PRICE_PCT` 0.01 → 0.025, `TRADER_TRAIL_PRICE_PCT` 0.015 → 0.02, `TRADER_TP_PRICE_PCT` unset (0.067) → 0.08, `TRADER_MAX_POSITION_USD` 100 → 65. `TRADER_STOPS_MODE=price` and 5x leverage are unchanged (the 4% stop allows up to 8x under `genericOrderLeverage`). No code change.
- **why** — every losing trade lost the same ~$2: a 2% price stop on a $100 position, whatever the leverage. Since sizing went to $100 on Dec 6, the record was 7 wins / 15 losses, −$16.08 plus $4.90 fees (HL fills, main wallet `0x6Fe2…1e42`). A replay of all 73 entries since Dec 4 on HL 5m candles reproduced the live result (−$14.54 vs −$16.08 real). On the 22 trades since the move to $100, 4 / 2.5 / 2 / 8% was the best of eight settings at −$9.01, a small edge on a small sample. Wider stops trade 2% losses on ZEC/BTC for recoveries on SOL/XRP/TAO/HYPE; they do not make the entries profitable in this chop, and the entry signals are the real problem. The $65 size keeps the loss per stop near $2.66 (65 × 4.09% incl. fees).
- **where** — Railway env only. Positions opened before the change keep their stored stop/trail/TP; per node 108 note (b), the new 2.5% trail activation applies to them too. Backtest script was a scratch file (HL `candleSnapshot` 5m, adverse-first within a bar, 36h time stop, 0.09% round-trip fees).
- **rollback** — `railway variables --service pooter-agent-worker --environment production --set TRADER_STOP_PRICE_PCT=0.02 --set TRADER_TRAIL_ACTIVATION_PRICE_PCT=0.01 --set TRADER_TRAIL_PRICE_PCT=0.015 --set TRADER_MAX_POSITION_USD=100` and `railway variables --remove TRADER_TP_PRICE_PCT` (from a dir whose `railway status` shows that service)

## ▲ node 108 · trader: price-space stops (opt-in) with a liquidation-safe, per-market leverage cap
- **when** — 2026-12-06
- **what** — new `TRADER_STOPS_MODE=price` (default `leveraged` = no change). With it on, ordinary (non-conviction) entries use stops that are PRICE moves at any leverage: `TRADER_STOP_PRICE_PCT` 0.027, `TRADER_TP_PRICE_PCT` 0.067, `TRADER_TRAIL_PRICE_PCT` 0.02, `TRADER_TRAIL_ACTIVATION_PRICE_PCT` 0.013. They are stored × leverage on the position, so the exit loop's divide-by-leverage lands on the intended price distance. Ordinary-entry leverage now goes through `genericOrderLeverage` (new `web/src/lib/trading/leverage.ts`): capped by `TRADER_MAX_LEVERAGE` and, in both modes, by the market's own HL max leverage. In price mode it is also capped at `1 / (3 × stop)` so the rough isolated liquidation distance is at least 1.5× the stop (2.7% stop → 12x, 1% → 33x). A log line explains any reduction.
- **why** — leveraged-PnL stops shrink as leverage rises (8% PnL is 2.7% of price at 3x but 0.16% at 50x), so raising leverage via env would put stops inside noise, or past liquidation. Price-space stops keep the stop distance fixed and cap leverage to fit it.
- **where** — `fix/trader-breaker-doge-size`, separate commit after node 107. NOT on `dev` yet: waiting for Hugo's go-ahead. `web/src/lib/trading/{leverage,config,engine,types}.ts`, tests in `web/src/lib/__tests__/trader-breaker-size.test.ts`. Same checks as node 107: both `tsc` configs clean, no new lint errors, knip clean, vitest 520 pass (only the existing `agent-bus` failure). Notes: (a) the HL market-max cap applies in both modes, so a market whose HL max is below the configured leverage now gets that max instead of the configured value. (b) In price mode the trailing activation threshold applies to every open position, conviction ones and those opened before the switch included. (c) Kelly sizing still divides by the leveraged `TRADER_STOP_LOSS_PCT`, not the price stop. Not deployed.
- **rollback** — unset `TRADER_STOPS_MODE` (or set `leveraged`) and restart the worker for behaviour as before, except for the HL market-max cap. For a full rollback, `git revert` the feat commit and redeploy. No data or schema changes.

## ▲ node 107 · trader: DOGE sizes no longer lose a zero; circuit breaker stops re-pausing every hour
- **when** — 2026-12-06
- **what** — (1) `formatDecimal` and `normalizeDecimalString` in `web/src/lib/trading/hyperliquid.ts` now trim trailing zeros only after a decimal point (new exported `stripFractionZeros`). (2) The circuit breaker in `web/src/lib/trading/engine.ts` treats a pause that has run its course as a reset: it records the pause end in `circuitBreakerServedAt`, and `consecutiveLosses(journal, sinceMs)` in `kelly.ts` counts only losses closed after it. Previously the "pause expired" branch came after the breaker check, so it never ran while the old losses were still in the journal.
- **why** — (1) stripping `/\.?0+$/` from a whole number turned `"680"` into `"68"`, so coins with szDecimals 0 (DOGE) showed at a tenth of their size on /markets (DOGE looked 10x its price), and orders sized through the same helper would be 10x too small. (2) The breaker recounted the whole journal after each 1h pause, found the same 3+ losses and paused again. The live trader (`pooter-agent-worker`) has opened nothing since 2026-12-05 14:37 UTC.
- **where** — `fix/trader-breaker-doge-size` (off `dev`), fast-forwarded to `dev`; `web/src/lib/trading/{hyperliquid,engine,kelly}.ts`, `web/src/lib/__tests__/trader-breaker-size.test.ts`. Checked with `tsc --noEmit` (`tsconfig.json` and `tsconfig.worker.json`), eslint on the changed files (no errors), knip (new exports not flagged), vitest (518 pass; the one failure, `agent-bus.test.ts` expecting POST but getting PUT, also fails on `dev` without this change). Nothing else in `web/src` strips `/\.?0+$/` from strings that can be whole numbers. Not deployed from here: the worker goes out with `railway up` from a separate session.
- **rollback** — `git revert` the fix commit and redeploy the worker. No data, schema or env changes. Breaker state is in memory, so a restart also clears it.

## ▲ node 106 · pooter1 editorials move to the Argument register: one story, first person, a link on every claim
- **when** — 2026-11-24
- **what** — new third register in `docs/STYLE_GUIDE.md` (§4 Argument; enforcement is now §5), for pooter1 editorials only. News and Record are unchanged. pooter1 now writes one story at 450–900 words in the first person, links every factual claim to a source URL it was given, and block-quotes the reporting word for word. `checkArgument` (new `agents/pooter1/src/argument-style.ts`, regexes only) removes links to URLs that were not supplied and blocks a draft with a non-verbatim block quote, personal abuse, or fewer than two linked sources; a blocked draft gets one rewrite, then the run publishes nothing. The writer now sees each story's URL and 6,000 characters of the top five (was 2,500) and asks for 5,000 tokens (was 1,500). On the site, published article bodies render `[words](https://…)` as links and `> ` lines as block quotes, with the outlets cited listed underneath (`PublishedBody`, `parseArticleBody`). `/api/articles/publish` body limit 10,000 → 16,000 characters to leave room for the links.
- **why** — Hugo asked for editorials closer to a heavily linked, argued newsletter essay he was sent (about 90 links in about 3,000 words). We took the sourcing density, the quote-then-argue shape, the first person and the length. We did not take the name-calling or allegations stated as fact: pooter publishes in the UK and the Claim Ledger depends on never describing motive. Before this, editorials named sources but could not link them (the body was rendered as plain text) and covered 2–3 stories in 3–5 paragraphs.
- **where** — `feat/argument-register` (off `dev` at `4166e54`); `agents/pooter1/src/argument-style.ts`, `agents/pooter1/src/tasks/write-editorial.ts`, `web/src/lib/argument-body.ts`, `web/src/components/article/PublishedBody.tsx`, `web/src/app/article/[hash]/page.tsx`, `web/src/app/api/articles/publish/route.ts`, `web/src/lib/__tests__/argument-body.test.ts`, `docs/STYLE_GUIDE.md`. Checked with `tsc --noEmit` (web, and the two pooter1 files), eslint on the new web files (no new problems), vitest on `argument-body.test.ts` (6 pass), and a plain-Node run of `checkArgument` (link stripping, verbatim quotes, abuse). NOT run: `next build`, or the article page in a browser. No editorial has been generated with the new prompt yet. pooter1 changes only take effect on a `railway up` redeploy, which also runs an on-chain comment pass. Token use per editorial rises roughly threefold.
- **rollback** — `git revert` the commit and redeploy pooter1. Old plain-text bodies render as before. An editorial already published with markdown links would show the raw `[words](url)` text after a web rollback. No data, schema or env changes.

## ▲ node 105 · pooter1 comments stop going on-chain cut off: token headroom + unfinished-sentence check
- **when** — 2026-11-09
- **what** — pooter1's comment calls now ask for `maxTokens` 1500 (was 300, new `COMMENT_MAX_TOKENS` in `tasks/comment.ts`). `lintComment` gains an `unfinished` rule: a comment must end in `.`, `?` or `!` (closing quotes/brackets allowed), and a trailing `...`/`…` counts as cut off. A failing draft gets the existing one retry with the complaint; if the retry fails too, the article is skipped rather than posted.
- **why** — the 2026-11-09 redeploy (`3431d458`) proved the full-text reader works, but the Agent Hub model reasons in a `<think>` block that spends the same token budget before `llm.ts` strips it. At 300 tokens one comment went on-chain cut off mid-sentence (tx `0x36ccda15…`, 84 bytes, ending "while only about 20%") and another came back empty. Same failure mode as node 104's Ask box.
- **where** — `fix/pooter1-comment-tokens`; `agents/pooter1/src/tasks/comment.ts`, `agents/pooter1/src/comment-style.ts`. Checked with `tsc --noEmit` on both files and a tsx run of the lint (finished, question, quoted, cut-off, ellipsis and empty cases). Takes effect only when pooter1 is redeployed (`railway up` from a `git archive` export; no GitHub integration), and a redeploy runs a comment pass that posts on-chain.
- **rollback** — `git revert` the fix commit and redeploy pooter1. No data, schema or env changes. The truncated comment from 2026-11-09 stays on-chain.

## ▲ node 104 · Ask box answers again: reasoning-model headroom, full provider chain, no JSON debris
- **when** — 2026-11-09
- **what** — `answerBriefQuestion` (the "Ask" box, `POST /api/brief/chat`) now asks for `maxTokens` 1200 (was 400), lets every configured provider try (dropped `maxAttempts: 2`) with a 20s timeout each (was 30s), and parses replies through the new `chatAnswerFromReply`: a reply cut off mid-JSON keeps its answer text (with "…" when it stops mid-sentence), and JSON debris such as `{"` or an empty reply is now an error ("try again") instead of being shown as the answer. The Agent Hub logs when it returns no text instead of falling through silently.
- **why** — on dev the Ask box failed or answered `{"`. The chain for `briefChat` is hub (Groq `openai/gpt-oss-120b`) → venice → openai → anthropic. gpt-oss is a reasoning model and its hidden reasoning spends the same token budget: on a full day of headlines (~3,070 input tokens) it used 285–387 of the 400 output tokens, so replies were sometimes cut to `{"` or came back empty. When the hub missed (empty text, or the hub's own 502), Venice was budget-blocked (`AI_BUDGET_VENICE_USD=0`), OpenAI returned `401` (dead `OPENAI_API_KEY` on dev), and `maxAttempts: 2` stopped the chain before Anthropic, so the route returned 502 "The assistant could not answer just now". Logs: `venice skipped for briefChat: venice budget exhausted`, `openai failed for briefChat: openai 401`, `[brief-chat] failed: Error: openai 401`. The Ask box is not on prod (`main`) yet.
- **where** — `fix/ask-box`; `web/src/lib/day-brief.ts`, `web/src/lib/ai-provider.ts`, `web/src/lib/__tests__/day-brief.test.ts`. Config still to fix (not changed): dev `OPENAI_API_KEY` returns 401.
- **rollback** — `git revert` the fix commit. No data, schema or env changes.

## ▲ node 103 · dev OOM fixed: cached feed items no longer pin whole RSS documents
- **when** — 2026-11-03
- **what** — `fetchFeed` (and the Reddit scraper) now return items copied into fresh strings (`detachStrings`, new `web/src/lib/memory.ts`). The default-feed cache and its in-flight crawl live on `globalThis` (`processGlobal`), so the 17 server chunks that bundle `rss.ts`, plus the `instrumentation.ts` warmer, share one cache and one crawl instead of one each; governance and day-brief ttl caches are shared the same way, so the warmed values are the ones pages read. Unread error bodies on non-OK feed responses are cancelled. Behaviour is otherwise unchanged (same feeds, TTLs, stale-while-revalidate).
- **why** — dev (earnest-love) hit `JavaScript heap out of memory` at 2047 MB (once at 823 s uptime, once ~25 s after a restart) and 502'd while `start.mjs` restarted `next`. The heap flag in effect is 2048 (start.mjs appends it only when `NODE_OPTIONS` sets none). Heap snapshots under local load: rss-parser and the Reddit regex return V8 sliced strings, so each cached item's `id`/`link`/`pubDate` held its entire feed XML (up to 1.4 MB); with a cache per chunk, and the 4-minute warmer from `5c052f0` refreshing them, retained XML went 83 → 118 MB in 7 min and kept climbing (post-GC heap 289 → 363 MB). After: 0.4 MB of XML retained; post-GC heap flat at ~235–254 MB over 11 min / 18k requests across every page route, 60 article pages, `/coops/sussex` and the feed APIs.
- **where** — `fix/dev-oom`; `web/src/lib/{memory,rss,scrapers,governance,day-brief}.ts`, `web/src/lib/__tests__/memory.test.ts`. Checked with `tsc --noEmit`, eslint (governance.ts keeps its 17 existing `no-explicit-any` problems), vitest, `next build`, and `next start` with heap snapshots before and after.
- **rollback** — `git revert` the fix commit (`ffebda0`). No data or schema changes. If dev still OOMs, set `WARM_CACHES=false` on the dev service to stop the background warmer.

## ▲ node 102 · co-op tracker goes UK-wide; directory search finds societies anywhere
- **when** — 2026-11-03
- **what** — every area is now a filtered view of one UK register snapshot (`web/src/data/coops/uk.json`, 10,434 societies, columnar; `sussex.json` removed, `postcodeAreas` dropped from areas). `lib/coops/economy.ts` is server-only, expands the rows once and filters by an area's districts; an area with no districts covers everything. New `/coops/uk` ("UK co-operatives": 8,593 active, 12 of 12 regions and nations, region panel, binned dot map of 617 squares instead of 8,593 circles, no society list shipped). `/coops/sussex` still shows 274 societies, 238 active. New `GET /api/coops/search?q=&exclude=<area>` (active societies, name or sector, max 20, 60/min per IP). Area directories filter their own list locally and, from 3 characters, show "Elsewhere in the UK" from the API with district and region; searching "morality" on Sussex finds Morality Co-operative Limited (Westminster, London). The UK directory searches the API only. Area pages link to each other and say who runs the tracker (Morality Co-operative Ltd, FCA no. 4621, linked to its register page). Town labels moved into `areas.json`. `listPublicCoops("uk")` returns every area's public co-ops; `/coops/start` offers the UK for co-ops outside a local area. `/api/coops/<area>` JSON/CSV now include region and country. Fixed: `lib/db/coop-pipeline.ts` built its column list with `sql` at module load, which threw without `DATABASE_URL` (area pages returned 500 and `next build` failed); it is now built per query.
- **why** — Co-operatives UK's £10m Co-operative Development Programme is national; one area page alone hid societies registered elsewhere, including Morality itself (registered in London, not Sussex).
- **where** — `feat/sussex-coops`; `web/src/lib/coops/{economy,types}.ts`, `web/src/data/coops/areas.json`, `web/src/app/coops/{page,[area]/page,start/page}.tsx`, `web/src/app/api/coops/{[area],search}/route.ts`, `web/src/components/coops/{DotMap,SocietyDirectory}.tsx`, `web/src/lib/db/coop-pipeline.ts`. Checked with `tsc`, eslint, `next build` and `next dev` without `DATABASE_URL` (curl and Playwright). Before the `coop-pipeline.ts` fix, `next build` without `DATABASE_URL` failed while collecting `/api/coops/pipeline`.
- **rollback** — `git revert` this commit; restore `web/src/data/coops/sussex.json` from `9a2e7c9`. No data or schema changes.

## ▲ node 101 · co-op tracker on dev; migration 017 applied alone
- **when** — 2026-11-03
- **what** — `dev` fast-forwarded to `e967356` (node 100); `dev.pooter.world/coops/sussex` serves 200 with the pipeline connected (0 co-ops), `/coops/kent` 404s, the operator API answers 401 unauthenticated. Migration `017_coop_tracker.sql` applied to the earnest-love/dev database (`ballast.proxy.rlwy.net`) on its own, recorded in `pooter.schema_migrations` with checksum `a34e9585`, via a one-file runner that mirrors `scripts/migrate.js`.
- **why** — that database still has 013–016 pending, so `scripts/migrate.js` would have applied all five. Whether dev's database is the same one prod uses was not checked (prod config reads were blocked); 017 only adds two empty tables, so it is safe either way.
- **where** — earnest-love / dev / morality-network (GitHub `dev` auto-deploy); dev DB `pooter.coop_pipeline`, `pooter.coop_pipeline_events`. Dev has `GOD_MODE_ADDRESSES` but no `OPERATOR_ADDRESSES`; either list unlocks `/coops/admin`.
- **rollback** — redeploy the previous dev commit `9418efc`; `DROP TABLE pooter.coop_pipeline_events, pooter.coop_pipeline; DELETE FROM pooter.schema_migrations WHERE filename = '017_coop_tracker.sql';`

## ▲ node 100 · co-op tracker: Sussex register, new co-op pipeline, start-a-co-op
- **when** — 2026-11-02
- **what** — new `/coops` section. (1) `/coops/sussex`: every co-operative, community benefit society and credit union with a registered office in the 13 Sussex districts, from the FCA Mutuals Public Register CSV, placed by postcode via postcodes.io (`scripts/build-coop-economy.mjs`, `npm run coops:snapshot -- sussex`; snapshot committed at `src/data/coops/sussex.json`: 274 societies, 238 active). Figures, dot map, district/sector/type/decade panels, searchable directory, method note, open JSON/CSV at `/api/coops/sussex`. (2) A pipeline of new co-ops (migration `017_coop_tracker.sql`: `pooter.coop_pipeline` + append-only `coop_pipeline_events`), staged Idea → Forming → Registered → Trading → Reporting, with members, jobs and programme support; hidden until an operator publishes it at `/coops/admin`; contact email never served publicly. (3) `/coops/start`: five-step flow (who owns it → founders → money → plan → join the tracker) giving a model, legal form, staged checklist, founding meeting agenda and adviser questions, routing to Co-operatives UK's own advice and registration; draft kept in localStorage. Linked from `/coop` and More. Areas are config (`src/data/coops/areas.json`) so another authority is one entry plus a snapshot run.
- **why** — Co-ops UK (James Dady) introduced Hugo to Petra Morris about the £10m Co-operative Development Programme delivered with strategic authorities; Morality offered Sussex (no mayor until 2028) digital tools for starting co-ops and a public dashboard tracking how each new co-op does. Hugo: "screw a demo we build the thing mvp".
- **where** — `feat/sussex-coops` off `dev`; `web/src/app/coops/**`, `web/src/app/api/coops/**`, `web/src/components/coops/*`, `web/src/lib/coops/*`, `web/src/lib/db/coop-pipeline.ts`, `web/migrations/017_coop_tracker.sql`, `web/scripts/build-coop-economy.mjs`. Verified locally against PGlite (repo assertions, submit → hidden → publish → public page + history, validation, honeypot, CSV); not yet run against Railway Postgres. Data notes: the FCA stops classifying societies once deregistered, so no survival rate is published; uk.coop open data sits behind a Cloudflare bot check and is not used. The FCA lists Morality Co-operative Ltd (no. 4621) as a worker co-op.
- **rollback** — `git revert` the commit. The migration only adds two tables; drop `pooter.coop_pipeline_events` then `pooter.coop_pipeline` if wanted.

## ▲ node 99 · pooter1 reads the article; voice no longer sardonic by default
- **when** — 2026-11-01
- **what** — new `agents/pooter1/src/article-text.ts` fetches the article body (JSON-LD `articleBody`, else `<p>`s inside `<article>`/`<main>`; null when blocked or paywalled). Comments get the full text (up to 6k chars) or the feed summary marked as unread; editorials get the top 5 stories in full (2.5k each). `COMMENT_STYLE_PROMPT` now lets the model choose the kind of point (key detail, why it matters, a link, an open question, a weak spot) and criticise only with a reason from the article. `DEFAULT_VOICE_PROFILE` is even-handed (Cooke and Levine replace Thompson and Taibbi) and the voice is read from the new Redis key `pooter1:voice-profile:v2`, so the weekly learner's drift no longer overrides it. `learn.ts` is told not to sharpen the tone to chase engagement. On 20 live feed links, 13 came back in full; the misses were 401/403s (MarketWatch, SCMP, The Hill), Press TV refusing the connection and Google News redirect pages.
- **why** — Hugo, 2026-11-01: pooter1 was "constantly shitting on stuff". It commented from a headline plus a 300-character blurb while being told to "highlight what's missing from the coverage" in a sardonic voice; from a blurb nearly everything is missing.
- **where** — `67d1632` on `fix/pooter1-full-articles`; `agents/pooter1/src/{article-text,comment-style,config,memory}.ts`, `agents/pooter1/src/tasks/{comment,write-editorial,learn}.ts`. Comment generation with the new prompts was not run locally (LLM calls need the Agent Hub secret).
- **rollback** — `git revert` this commit and `67d1632`. The old voice profile is still in Redis at `pooter1:voice-profile`; reverting `memory.ts` reads it again.

## ▲ node 98 · politics slider at the top; search dropdown back; BBC and Guardian images
- **when** — 2026-10-31
- **what** — (1) `PoliticsSlider` above the Accountability record band: 3 to 6 stories with images, UK politics or global politics relevant to the UK (`lib/politics-slider.ts`, 45 tests; markets, crypto, sport, celebrity and state media left out), from `/api/front/slider` (cached 2 min), polled every 2.5 min, swipe on phone, auto-advance off under reduced motion, renders nothing under 3 stories. (2) `HeaderSearch` replaces the plain desktop search form: live dropdown after 2 characters, at most two results per outlet, keyboard and Escape, "See all results" to `/search?q=`; the unused `SearchBar.tsx` is deleted. (3) `rss.ts` reads `media:content` (widest) and `media:thumbnail`, so BBC and Guardian items carry images site-wide for the first time; adds BBC Politics and Guardian Politics feeds; concurrent default-feed crawls on a cold cache share one crawl.
- **why** — Hugo, 2026-10-31: a slider "would bring the page to life", strictly UK politics or global politics relevant to the UK; and the old search dropdown with a See all button was better than the bare box. Building the slider showed prod had no images for any UK outlet.
- **where** — merges of `feat/search-dropdown` (`c1f76ea`, `b5c486e`) and `feat/politics-slider` (`90a3912`); `web/src/lib/rss.ts`, `web/src/app/page.tsx`, `web/src/components/layout/{Header,HeaderSearch}.tsx`, `web/src/components/feed/{PoliticsSlider,AsyncPoliticsSlider}.tsx`, `web/src/app/api/front/slider/route.ts`, `.claude/skills/pooter-brand/SKILL.md`.
- **rollback** — `git revert -m 1` the two merge commits and this commit. No data or schema changes.

## ▲ node 97 · headings site-wide in Newsreader
- **when** — 2026-10-31
- **what** — `.font-headline` and `.font-masthead` in `web/src/app/globals.css` now set Newsreader 500 (same as `news-head`, plus `text-wrap: balance`) instead of Archivo Black. About 100 pages use them, so every heading follows direction C at once. The /ledger h1 breaks after "This Week's".
- **why** — Hugo spotted the Claim Ledger page still in the retired Archivo Black (pooter-brand: Newsreader for headlines) and asked for the other pages too.
- **where** — `web/src/app/globals.css`, `web/src/app/ledger/page.tsx`.
- **rollback** — `git revert` this commit and `f05694f`.

## ▲ node 96 · front page leads with the record; crypto and markets off the top
- **when** — 2026-10-30
- **what** — new `RecordBand` (`web/src/components/ledger/RecordBand.tsx`) opens the home page above the grid: corrections on record, median days to correct, share over 30 days, departments, this week's checkable PMQs claims and pledges tracked, each linking to its ledger page, with live DB figures and seed fallbacks (PMQs figure capped at 4s, blank rather than zero). On phone the Claim Ledger cards follow the band. Home meta description is now the record line. New `web/src/lib/front-filter.ts` keeps crypto, market and trading stories out of the header ticker (`rankFrontStories`, politics fallback so it is never blank), the Trending row (`topTags`; Search still shows them) and the masthead lead (a market lead is used only if nothing else exists). The feed orders them after the rest and drops them from newsroom-pick priority; nothing is removed from the data. 42 Vitest cases.
- **why** — Hugo, 2026-10-30: pooter world is "a record with news", a global public information source to make people better informed about politics and help them vote and get involved. Funders (JRRT outline sent the same day) and new readers judge it by the first screen. The brand skill rule "a feed first" is replaced accordingly.
- **where** — merges of `feat/record-band` (`dae23bd`) and `feat/front-filter` (`55e7444`, `e289ee8`); `web/src/app/page.tsx`, `AsyncFeed.tsx`, `AsyncMasthead.tsx`, `lib/front.ts`, `lib/impact.ts`, `app/api/ticker/route.ts`, `app/search/page.tsx`, `.claude/skills/pooter-brand/SKILL.md`.
- **rollback** — `git revert -m 1` the two merge commits. No data or schema changes.

## ▲ node 95 · music pick: 147 verified tracks, no KEXP every day
- **when** — 2026-10-30
- **what** — `UNDERGROUND_PLAYLIST` grows from 12 tracks (10 of them KEXP) to 147 across ten sources, none over 15%: official artist/label videos 21, KEXP 18, NPR Tiny Desk 18, Cercle 17, COLORS 16, Audiotree 16, Boiler Room 15, KCRW 10, BBC 6 Music 9, La Blogothèque 7. Includes artists from Niger, Mali, Ghana, Nigeria, Turkey, Azerbaijan, Morocco, Thailand, Japan, Korea, Brazil, Mexico, Chile, Argentina, Cuba and elsewhere. Every track has a new `source` field; the unverified `duration` field is gone (nothing read it). `getDailyTrack(date?)` now counts UTC days from 2026-01-01 and deals seeded shuffles of the whole list, taking each day the next track whose source and artist both differ from yesterday's. `npm run music:verify` re-checks every ID against YouTube oEmbed (200, artist in title or channel, title in video title, session tracks on the session's own channel). Vitest: no duplicate IDs, every entry has artist/title/source, no source over 15%, no repeated source/artist on consecutive days over six years, every track plays within a year.
- **why** — Hugo asked why the daily edition's music pick is always KEXP: the list was 12 tracks, 10 KEXP, repeating every 12 days. All 147 IDs were found through YouTube search and checked against oEmbed on 2026-10-30 (147/147 pass); candidates whose title or channel did not match were dropped.
- **where** — `web/src/lib/music.ts`, `web/src/lib/__tests__/music.test.ts`, `web/scripts/verify-music-playlist.ts`, `web/package.json` (`music:verify`).
- **rollback** — `git revert` this commit. No data stored; the pick is chosen when the edition is generated.

## ▲ node 94 · editorials keep their original date when re-saved
- **when** — 2026-10-30
- **what** — `saveEditorial` keeps a `generatedAt` that the caller passes (archived records carry one) instead of stamping the save time. `/api/editorial/edit` keeps the record's date and accepts a `generatedAt` correction.
- **why** — the 29 Oct opium edition's illustration broke after it was edited: its edition/illustration number is derived from `generatedAt`, which the edit re-stamped to 30 Oct (#599, no image) instead of 29 Oct (#598). The same re-stamp happened whenever the article page hydrated a cached editorial, the daily-illustration cron re-saved an edition, or the illustration backfill ran. It would also have re-dated all 72 editions in the fact audit.
- **where** — `web/src/lib/editorial-archive.ts`, `web/src/app/api/editorial/edit/route.ts`. The opium edition's date is restored through the edit route after deploy.
- **rollback** — `git revert` this commit.

## ▲ node 93 · trader key rotation: keep the track record across accounts
- **when** — 2026-10-30
- **what** — `TRADER_ARCHIVED_WALLETS` (comma list): `/api/trading/metrics-v2` now reads closed trades (`getRecentClosedForWallets`) and Hyperliquid close fills for the live account plus every archived one; live positions and balance still come from the live account only. A trade-only Hyperliquid API (agent) key was generated on the Mac at `~/.pooter-hl-agent.key` (address `0xAbf67A13a5974cD67958dFB34589E09f73A1f4aa`); the trader already supports signing for a separate account via `HYPERLIQUID_ACCOUNT_ADDRESS`.
- **why** — the trader key `AGENT_PRIVATE_KEY` (`0x3850…764d`) sat in Railway during the October breach (node 73) and was still the live key, with the trader switched on. The new setup keeps funds in a wallet whose key is never on Railway; the key on Railway can trade but cannot withdraw. Without this change the /markets record would have gone blank on the switch.
- **where** — `web/src/app/api/trading/metrics-v2/route.ts`, `web/src/lib/db/trade-decisions.ts`. Railway variables are set once the owner's main wallet has approved the agent.
- **rollback** — `git revert` this commit; unset `TRADER_ARCHIVED_WALLETS`.

## ▲ node 92 · daily edition: no invented reporting; edit route syncs source text
- **when** — 2026-10-30
- **what** — the daily-edition writer now gets each story's feed summary (240 chars) as well as its headline, is told those are all the reporting it has, and must not write any name, number, quote, date or place that is not in them; the "identifiable victim / lead with the human" instruction now applies only when a summary names someone. `/api/editorial/edit` keeps `primary.description` in step with the subheadline when they matched (daily editions show it as "Original Source Text").
- **why** — the 29 Oct edition (Afghan opium lead) was written from 25 bare headlines and invented a farmer, a deputy minister and a dead teacher with their families, a 40% patrol cut, $3bn capex cuts, an Anthropic 15%-of-profits pledge, 4.1% eurozone inflation and five November dates, as well as the stale crypto prices (node 84).
- **where** — `web/src/lib/daily-edition.ts`, `web/src/app/api/editorial/edit/route.ts`. The 29 Oct edition was rewritten by hand from its 25 source headlines through the edit route.
- **rollback** — `git revert` this commit.

## ▲ node 91 · Bearometer: supply chain goes global (by region)
- **when** — 2026-10-29
- **what** — The `/signals` supply-chain panel is now **Supply chain — global**: eight regions (global shipping and food, Middle East and Red Sea, Europe, Americas, East Asia, South and Southeast Asia, Africa, Black Sea), 27 data indicators and 8 regional news sweeps. The China critical-minerals cards sit unchanged inside East Asia. Data comes from free, keyless sources checked live on 2026-10-29: IMF PortWatch daily chokepoint transits (Hormuz, Bab el-Mandeb, Suez, Panama, Taiwan, Korea, Malacca, Cape, Bosporus), Yahoo Finance closes (BDRY, BWET, Brent, TTF, Henry Hub, copper, wheat, LIT), OECD manufacturing confidence (stands in for PMIs, which are not free), the FAO Food Price Index and the EIA's weekly SPR stocks. Every reading is scored −1…+1 by `tanh(polarity × change / scale)` against its own baseline. A region is the plain mean of its readings. Each indicator lists the Bearometer assets it may bear on, tagged documented, plausible or speculative. Readings are recorded in new tables (migration 016, not applied). No LLM calls: news direction is regex only, and `BEAROMETER_LLM_CLASSIFY` still covers only the China layer.
- **why** — Hugo: "supply chain isnt only china right, we should get supply chain stuff from all over the globe and how it may affect stuff". Untested, like node 80: shown as signals and data and never traded on.
- **where** — `web/src/lib/bearometer/global-supply*.ts`, `web/src/components/bearometer/GlobalSupplyChainPanel.tsx`, `web/src/components/bearometer/SupplyChainPanel.tsx` (China body exported for reuse), `web/src/app/signals/page.tsx`, `web/src/app/api/bearometer/global-supply-chain/route.ts`, `web/src/app/coop/page.tsx`, `web/migrations/016_bearometer_global_supply.sql`, `web/src/lib/__tests__/bearometer-global-supply.test.ts`, `docs/BEAROMETER_SUPPLY_CHAIN.md`.
- **rollback** — `git revert` this commit. `/signals` goes back to the China-only panel. Once 016 has run: `DROP TABLE pooter.bearometer_global_readings, pooter.bearometer_global_items`.

## ▲ node 90 · article pages in the direction C type
- **when** — 2026-10-29
- **what** — Shared `article-*` utilities in `globals.css` (`article-title`, `article-dek`, `article-kicker`, `article-byline`, `article-body`, `article-section`, `article-section-head`, `article-link-head`) built on the front page's Newsreader headline. The article reader (`ArticleTemplate` + its section components), the `/article/[hash]` fallback states, `/entity/[hash]`, `/originals` and `/archive` now use them: the h1 is Newsreader 500 (32px phone, 44px desktop) in place of Archivo Black, the standfirst is a roman serif, section heads are serif labels under a 4px double rule, and related-story links are serif. Red category kickers, red "What's missing" rule and red hovers are now ink.
- **why** — Hugo: "when u click into articles it doesnt actually maintain the style? h1 is still old ones rather than the new serif font".
- **where** — `web/src/app/globals.css`, `web/src/components/article/*`, `web/src/app/{article,entity}/[hash]/*`, `web/src/app/{originals,archive}/*`, `web/src/components/archive/AsyncArchiveList.tsx`, `web/src/components/entity/EntityProfile.tsx`; branch `feat/article-style` off `dev`.
- **rollback** — `git revert` the commit.

## ▲ node 89 · header: dated notice line + impact-ranked news ticker
- **when** — 2026-10-29
- **what** — Header reads "Accountability record · Thu 29 Oct" (London date, set on the client) with a strip below it: the day's top 8 stories, scrolling right to left, each linking to its `/article/<hash>` page. Stories touching a Bearometer asset carry the asset in small mono ("BTC", "Gold", "DXY", "Supply chain"). Ranking is `web/src/lib/impact.ts`: title-overlap clusters scored by outlets × recency (8h half-life) × source tier × category × 1.35 signal boost; no model call, memoised per cached feed. Served by `/api/ticker`. CSS-only animation; pauses on hover, stops on keyboard focus, static first story under `prefers-reduced-motion`. `rss.ts` now exports `getSourceTier`/`SourceTier`.
- **why** — Hugo: the static tagline should become a dated notice of the day's most important news, weighted for what matters to signals.
- **where** — `web/src/lib/impact.ts` (+ `__tests__/impact.test.ts`), `web/src/app/api/ticker/route.ts`, `web/src/components/layout/{Header,HeaderTicker}.tsx`, `web/src/app/globals.css` (`.ticker*`).
- **rollback** — `git revert` this commit.

## ▲ node 88 · /markets: estimated liquidation map (crypto + stock perps)
- **when** — 2026-10-30
- **what** — New "Liquidation map" section on `/markets`. For 8 crypto perps (BTC, ETH, SOL, HYPE, XRP, ZEC, BNB, DOGE) and 8 HIP-3 stock/index perps on Hyperliquid's `xyz` dex (S&P 500, XYZ100, NVDA, GOOGL, AAPL, META, MSFT, TSLA) it estimates where longs and shorts would be liquidated: open interest spread over 7 days of volume-weighted 1h entry prices and an assumed leverage mix (5x 30%, 10x 30%, 25x 25%, 50x 10%, 100x 5%, clamped to each asset's max), liquidation prices with maintenance margin = 1/(2 × max leverage), positions already wiped since entry dropped. Bars by price bucket, current-price marker, asset picker, biggest-cluster callouts. Support and resistance from swing highs/lows in the same candles (a turn = high/low beyond the 6 hours either side; turns within 0.6% merged; top 2 by turns per side), drawn as dashed lines and listed in plain text (`price-levels.ts`, vitest). Pure maths in `liquidation-map.ts` (vitest), Hyperliquid fetch + 5-min in-memory cache in `liquidation-map-data.ts`. No LLM calls, no keys.
- **why** — Hugo asked for a liquidation map on the markets page. Every number comes from live Hyperliquid data; the page says it is an estimate. Binance/Bybit block US hosts (451/403) so they are not used.
- **where** — `web/src/lib/liquidation-map.ts`, `web/src/lib/liquidation-map-data.ts`, `web/src/lib/price-levels.ts`, `web/src/lib/__tests__/{liquidation-map,price-levels}.test.ts`, `web/src/components/markets/LiquidationMap.tsx`, `web/src/app/markets/page.tsx`; branch `feat/liquidation-map` off `dev`.
- **rollback** — `git revert` this commit. No data stored.

## ▲ node 84 · daily edition: live prices only, price guard
- **when** — 2026-10-29
- **what** — `fetchMarketData` keeps CoinGecko's USD price (was discarded) and adds solana. The daily-edition writer gets a CURRENT PRICES block and is told never to quote a price from memory. Council debates older than 36h are left out. New `web/src/lib/price-guard.ts` cuts any body sentence giving a BTC/ETH/SOL price more than 10% from the live one (or with no live price); tests in `price-guard.test.ts`.
- **why** — the 2026-10-29 edition (Afghan opium lead) said Bitcoin was "hovering around $31,800" and Ethereum "near $1,950": mid-2023 prices from the model's memory. The prompt demanded "a specific market figure" but gave it no prices.
- **where** — `web/src/lib/sentiment.ts`, `web/src/lib/daily-edition.ts`, `web/src/lib/price-guard.ts`. Takes effect from the next edition; the 29 Oct edition is already stored.
- **rollback** — `git revert` this commit.

## ▲ node 83 · pooter1 comments to house style; mobile mascot removed
- **when** — 2026-10-29
- **what** — `agents/pooter1/src/comment-style.ts`: regex lint + prompt block for on-chain comments (invented vignettes, "X watches Y while Z", stock phrases, over 60 words, more than one dash). `tasks/comment.ts` adds the prompt, retries once with the lint's complaints, and skips the article if the retry still fails. `PooterMascot` now renders only at ≥1024px.
- **why** — pooter1's comments went onto the front page ("pooter1 on the news") on 2026-10-28 and read as purple AI prose ("A mother in Detroit watches her grocery bill climb while…"). Node 79's lint only covered headlines and standfirsts. The mobile mascot covered content and did little.
- **where** — `agents/pooter1/src/comment-style.ts`, `agents/pooter1/src/tasks/comment.ts`, `web/src/components/notifications/PooterMascot.tsx`. pooter1 deploys separately (pooter-indexer / pooter1).
- **rollback** — `git revert` this commit; comments already on-chain stay.

## ▲ node 82 · trending tags filter the front page; Close on search + menu

**when** — 2026-10-29
**what** — The Trending row moved into `NewsSection` (client): a tag now
filters the front-page news in place (photo cards + list), sets `?tag=` via
`replaceState`, scrolls to the news, and shows "Health · n stories / Show
all ×". `FrontFeed.newsItems` also keeps up to 60 stories per trending tag
so the filter isn't starved by the per-category cap. Header: on `/search`
and `/more` the right-hand control becomes Close (× on phone, "× Close" on
desktop) — `router.back()` if we arrived from another in-site page, else `/`.
**why** — Hugo: tags dumped you on /search, and neither /search nor the
Menu page had an obvious way back.
**where** — `web/src/components/feed/{NewsSection,FrontFeed}.tsx`,
`web/src/components/layout/Header.tsx`; branch `fix/feed-tag-filter` off `dev`
**rollback** — `git revert` the commit

## ▲ node 81 · own-models plan + disabled "analyst" provider

**when** — 2026-10-28
**what** — `docs/own-models-plan.md`: how LLM calls route today (hub →
provider chain → budget/price/cooldown/meter), four analyst jobs (TA, supply
chain, PM, person/MP), base models, hosting costs, retrieval vs fine-tune per
job, phased path. Commit `b86c6d6` adds the `analyst` provider (four models
on any OpenAI-compatible endpoint, off unless `ANALYST_ENABLED` and
`ANALYST_BASE_URL` are set; obeys `AI_DISABLED_PROVIDERS=analyst`, budget,
built-in $0.90/1M price). Conclusion: current spend ≈ $55/mo; an always-on
GPU is ≥ $600/mo, so Phase 1 is retrieval (pgvector, CPU embeddings) on
serverless open-weight APIs through the stub; LoRA served serverless next;
own GPU only above ~50M tokens/day. Found: hub calls answered by
groq/together are metered as `ollama` at $0; `entity-scorer.ts` uses the
old `ai-router.ts` and bypasses budget and meter.
**why** — Hugo wants own open-weight models; the North Star means they must
cost less than they save.
**where** — `docs/own-models-plan.md`, `web/src/lib/{ai-models,ai-provider,ai-budget}.ts`,
`web/src/lib/__tests__/ai-analyst.test.ts`. Branch `feat/own-models-plan`;
not merged or deployed.
**rollback** — `git revert` both commits; with no `ANALYST_*` vars set the
stub is already inert.
## ▲ node 80 · Bearometer: China supply-chain indicators (branch only)

**when**: 2026-10-28
**what**: The signals page is renamed **Bearometer** (route stays `/signals`;
`/bearometer` redirects). It gains a "Supply chain — China" panel. Sources:
MOFCOM, GACC, Xinhua, Global Times, China Daily, SCMP and Caixin, plus six
per-group wire sweeps, all via Google News RSS through `fetchFeed()`, with
`BIAS_DATABASE` labels. Headlines are tagged by regex into six component
groups (rare earths → magnets, gallium/germanium → chips, graphite → anodes,
antimony/tungsten → defence, lithium → batteries, legacy chips). Each group
gets a tightening/easing pressure score, shown against ex-China and exposed
ticker watchlists. Every snapshot is recorded with timestamps
(`pooter.bearometer_supply_*`, migration 015) for scoring later. An optional
LLM fallback for neutral headlines is off by default.
**why**: Matt/Hugo: Chinese notices and press on critical minerals reach
component makers before Western earnings do. The indicator is untested
(the arena backtest found only trend-following profitable), so it is recorded
and shown as signals and data, never traded on or framed as advice.
**where**: `web/src/lib/bearometer/`, `web/src/components/bearometer/`,
`web/src/app/api/bearometer/supply-chain/`, `web/src/app/signals/page.tsx`,
`web/src/app/bearometer/`, `web/src/lib/bias.ts`,
`web/migrations/015_bearometer_supply_chain.sql`,
`docs/BEAROMETER_SUPPLY_CHAIN.md`. On `feat/bearometer-supply-chain` only:
not merged, not deployed, migration not applied.
**rollback**: do not merge the branch. Once merged, revert its commits; the
migration only adds tables (`DROP TABLE pooter.bearometer_supply_items,
pooter.bearometer_supply_indicators`).
## ▲ node 79 · house style + AI-tell lint for generated copy

**when** — 2026-10-28
**what** — branch `chore/house-style`, merged to `dev` (not on `main`). It was numbered
76 on the branch and renumbered to 78 at merge, because dev already had 76 and 77.
New `docs/STYLE_GUIDE.md` sets the house style in two registers: Record (Claim
Ledger and MP pages, written to the Commons Library standard) and News (feed and
editions, written to the Reuters and BBC standard). The old visual guide moves
to `docs/DESIGN_SYSTEM.md`. New `docs/writing-research.md` holds the research,
with sources and a teardown of the 28 Oct front-page lead. New
`web/src/lib/house-style.ts` is a regex and phrase-list lint with tests and
makes no LLM call. It is wired into `daily-edition.ts` and `claude-editorial.ts`
(it picks between text we already have and logs `[house-style]` on failure),
and into `/api/articles/publish` (`styleLint: "enforce"` returns a 422). pooter1
now asks for three headline candidates in one call and tries each in turn. The
writer prompts lose "slightly unhinged", "make it cut", the forced
juxtapositions and the crypto angle in standfirsts.
**why** — the AI copy read as AI ("A Spanish train wreck leaves a mother's
lullaby on the tracks while…"). pooter's figures have to be quotable in
Parliament.
**where** — `docs/STYLE_GUIDE.md`, `docs/DESIGN_SYSTEM.md`,
`docs/writing-research.md`, `web/src/lib/house-style.ts` and its test,
`web/src/lib/daily-edition.ts`, `web/src/lib/claude-editorial.ts`,
`web/src/app/api/articles/publish/route.ts`,
`agents/pooter1/src/tasks/write-editorial.ts`, `README.md`, `docs/README.md`,
`docs/style-guide.html`.
**rollback** — `git revert` the branch's commits. The lint only chooses
between copy we already have, so reverting just the prompt commits restores
the old voice.

## ▲ node 78 · direction C: mobile-first serif broadsheet front end

**when** — 2026-10-28 (branch `claude/broadsheet-c-mobile-deaef4`, cut from
`dev`; NOT merged, NOT deployed — Hugo reviews first)
**what** — the front end rebuilt as "direction C" from the Design canvas
(HomeC / TabletC / Search / More), following `.claude/skills/pooter-brand`
(committed on this branch). Newsreader headlines, Inter body, blackletter only
for the wordmark and "pw" mark, no red text or rules on black (`--brand-teal`
is plain ink now), 4px double rules. Slim header (pw · wordmark · search;
inline search + Menu at ≥1024), tagline "Accountability record", one plain
Trending row, phone tab bar Feed / Search / Ledger / Signals / More. Front
page: lead illustration above a serif headline, two secondaries, Claim Ledger
as scroll-snap cards (right rail at ≥1024, speaker → quote → quiet status,
no stamps), Bearometer card, cream feed-mix chart, plain Latest list. New
`/search` (trending hashtags, collapsed Section / Region / Bias / Source rows,
plus `/api/search` across the archive) and `/more` (every old nav and
logo-menu link, wallet, chain, theme, translate, price row). `/signals` is
titled Bearometer.
**why** — Hugo: the site was too much and clunky; it should be a feed with
the rest one tap away, mobile first.
**where** — `web/src/app/{globals.css,layout.tsx,page.tsx,loading.tsx}`,
`web/src/app/{search,more}/page.tsx`, `web/src/components/layout/*`,
`web/src/components/feed/{AsyncFeed,FrontFeed,FeedSkeleton}.tsx`,
`web/src/components/ledger/LedgerStrip.tsx`, `web/src/components/search/`,
`web/src/lib/front.ts`, notification offsets. The front page no longer calls
`generateBiasDigest` (one less AI call per render, see node 70) or fetches
casts / proposals / videos; `TileFeed` and `BiasBar` stay in the repo unused.
**rollback** — don't merge the branch; once merged, `git revert` the
direction C commits (brand skill commit can stay).
## ▲ node 77 · MP Record: token-gated staging preview (review fixes)

**when** — 2026-10-28
**what** — review of node 76 before merge. `MP_RECORD_PREVIEW=true` alone made
the unreviewed record reachable by anyone on dev.pooter.world, and the
client-only reply page had no gate. The gate now runs in `middleware.ts` for
every `/mp` and `/api/mp` route: staging also needs `MP_RECORD_PREVIEW_TOKEN`
(≥24 chars), granted once via `?preview=<token>` into an httpOnly cookie; no
token = 404 (fail closed). `/api/mp/*` responses are `private, no-store` until
sign-off so a CDN can't replay a preview response. Also: the `mp_ties` view and
`/api/mp/*/ties` now carry `payment_regularity` for register category 1.2 —
a live ingest showed a £52,000 *yearly* salary listed as a bare £52,000.
Verified: all 14 migrations apply on PGlite, live ingest of 5028/5122/4366,
a re-run writes nothing, UPDATE/DELETE are rejected by the triggers.
**why** — a public staging URL is arguably publication; the record must not be
reachable before the solicitor signs off.
**where** — `web/src/lib/mp-record/launch-gate.ts`, `web/src/middleware.ts`,
`web/src/lib/mp-record/api.ts`, launch-gate tests, `docs/MP_RECORD_SPEC.md`,
`docs/API_REFERENCE.md`, `web/migrations/014_mp_record.sql` (ties view; 014
has not been applied to any shared database), `web/src/lib/db/mp-record.ts`,
`web/src/app/mp/[memberId]/page.tsx`, `web/src/app/api/mp/[memberId]/ties/route.ts`.
**rollback** — `git revert` this commit (restores the env-flag-only preview).

## ▲ node 76 · MP Record: per-MP register database (pre-launch, legal review open)

**when** — 2026-10-28
**what** — branch `feat/mp-ties-db` (not merged, not deployed). Spec
`docs/MP_RECORD_SPEC.md`; migration `014_mp_record.sql` (append-only versioned
`pooter.mp_*` tables with a trigger rejecting UPDATE/DELETE, raw API bodies in
`mp_raw_fetches`, human-reviewed identity links, `mp_ties` view);
`web/src/lib/mp-record/` (parsers, differ, rate-limited resumable ingest,
reproducible stats with permalinks and citations); `npm run mp:ingest`;
CORS read API `/api/mp/*`; sober page `/mp/[memberId]` with no ticker, wallet
or chain controls. Built: Members API, Register of Interests, Electoral
Commission export. Stubbed: Companies House (needs API key), APPGs.
**why** — a per-MP dataset good enough to be cited in Parliament: every number
traceable to a register entry and reproducible for any as-of date.
**where** — `docs/MP_RECORD_SPEC.md`, `docs/API_REFERENCE.md`,
`web/migrations/014_mp_record.sql`, `web/src/lib/mp-record/`,
`web/src/lib/db/mp-record.ts`, `web/scripts/mp-ingest.ts`, `web/src/app/mp/`,
`web/src/app/api/mp/`, `web/src/components/mp/`, `web/src/app/layout.tsx`,
`web/src/components/layout/{Header,HideOnSoberRoutes}.tsx`.
**gate** — production 404s `/mp/*` and `/api/mp/*` until
`MP_RECORD_LEGAL_SIGNOFF` holds the solicitor's sign-off reference; set
`MP_RECORD_PREVIEW=true` on dev only. No migration has been run on any
shared database.
**rollback** — `git revert` the branch's commits. If 014 was applied, the
`pooter.mp_*` objects are new and unused elsewhere; drop them only after
exporting `mp_raw_fetches`.

## ▲ node 75 · build: allow 180s per prerendered page

**when** — 2026-10-23
**what** — `staticPageGenerationTimeout: 180` in `web/next.config.ts`. The dev
build after node 74 failed: during Railway's incident recovery the builder's
outbound fetches (RSS, Google fonts, AI digests) were slow, and `/`,
`/opengraph-image`, `/originals`, `/archive`, `/discuss` and
`/ledger/corrections` each hit Next's default 60s prerender limit three times.
**why** — one slow upstream should not fail the whole deploy.
**where** — `web/next.config.ts`.
**rollback** — remove the line.

## ▲ node 74 · co-op docs: review fixes before funders see them

**when** — 2026-10-23
**what** — fixes to the co-op conversion pack (`coop/01`–`05`) and the SBSA
toolkit (`coop/toolkit/`) from an independent review: the rules-based asset
lock is no longer described as making a sale impossible; the entrenchment
rule now matches rule 9.4 everywhere; the worker-bonus surplus line is gone
(no distributions to members); `04` no longer publishes key-custody details
(addresses, where keys live) and states policy only; match-funding
applications are conditional, not claimed; the toolkit's declared interest
says plainly that the Pledge Ledger tracks SBSA's pledges and adds an
outside-reviewer check; unsourced authority dates now cite the Devolution
Priority Programme page; FSCS/FOS wording corrected in the start-up guide.
Numbering note: dev already carries node 71 (Pledge Ledger) and node 72
(corrections register); `feat/agent-arena` (unpushed) also wrote a node 71,
so renumber that one to the next free number when it merges. Past nodes are
not edited.
**why** — these documents go to JRRT, NLnet, Co-operatives UK and the Sussex
& Brighton Strategic Authority; overclaims and security detail had to go first.
**where** — `coop/*.md`, `coop/toolkit/*`.
**rollback** — `git revert` this commit.

## ▲ node 73 · Railway breach response: trader key retired, proxies to the Safe

**when** — 2026-10-22 00:00–01:00 UTC
**what** — Railway disclosed on 21 Oct that customer environment variables
were accessed and some decrypted. Every production secret lives there, so all
are treated as stolen. Done so far: the Hyperliquid trading account
(`0x3850…764d`) was closed out (5 positions) and its $354.56 sent to
`0xae47…5fed` (a nocguild Safe owner); both prediction-market proxies
(Base `0x71b2…12a`, Ethereum `0x2ea7…608`) had `transferOwnership` to the
nocguild Safe `0xada3…8617`, verified onchain. The trader key is retired.
Still to do: sweep dust off the trader and LedgerAnchor operator keys, revoke
and replace every other Railway secret at its provider (AI keys first, then
Cloudflare, database, AWS, Resend, Neynar, app secrets), and deploy a new
LedgerAnchor with a fresh operator (the operator is immutable). The trader
stays off until Railway's post-mortem.
**why** — a stolen trader key could withdraw funds and upgrade both proxies.
**where** — onchain and Hyperliquid; runbook in
`reports/security/railway-incident-runbook.md` (local, not committed).
**rollback** — none; ownership now sits with the Safe.

## ▲ node 72 · corrections register prototype: how long ministers take to correct the record

**when** — 2026-10-20 ~21:30 UTC (branch `feat/corrections-register`, not deployed)
**what** — a prototype `/ledger/corrections` for the JRRT bid (evidence for a
time-limited duty to correct). `lib/ledger/corrections.ts` reads three public
sources with no auth and no AI: corrected written answers
(questions-statements-api `correctedWhenFrom`: original answer date,
correction date, original and corrected text); written statements titled
"Correction …" (the `CorrectedStatement` link or an embedded Hansard link gives
the original date; the Lords `JointStatement` copy is folded into the Commons
one); and point-of-order oral self-corrections from Hansard contribution
search. Oral hits are candidates only (strict first-person heuristic, interest
rectifications excluded), always `needsReview`, and kept out of every figure.
`corrections-match.ts` proposes correction↔claim matches: same speaker is
required, then date, word overlap and shared figures. Every match is a
proposal for review and never sets a verdict. "Corrections owed" lists only
claims with a published false/partial verdict that has a human reviewer, and
shows an empty state without a DB.
Backfill `npm run ledger:backfill-corrections` (jiti) wrote
`src/data/ledger-corrections-seed.json`, so the page renders without
DATABASE_URL. Window 20 Oct 2025 – 20 Oct 2026: 195 corrections (183 written
answers, 12 correction statements), median 12 days from statement to
correction (written answers 11, statements 50), 29% over 30 days, longest
1,443 days (PPE procurement); 8 oral candidates awaiting review.
Migration `013_ministerial_corrections.sql` adds `ministerial_corrections` +
`correction_claim_matches` (status proposed/confirmed/rejected).
**why** — the Ministerial Code says "at the earliest opportunity"; nobody
measured it. Prototype before the 2 Nov 2026 JRRT outline deadline.
**where** — `web/src/lib/ledger/{corrections,corrections-match,corrections-service}.ts`,
`web/src/lib/db/ledger-corrections.ts`, `web/src/app/ledger/corrections/page.tsx`,
`web/scripts/backfill-corrections.ts`, `web/migrations/013_ministerial_corrections.sql`,
hub card in `web/src/app/ledger/page.tsx`. Renumbered 71 → 72 at
merge into dev (pledge ledger took 71).
**rollback** — `git revert` the branch commits; if 013 was applied,
`DROP TABLE pooter.correction_claim_matches, pooter.ministerial_corrections;`.

## ▲ node 71 · Pledge Ledger prototype: public-money pledges at /ledger/pledges

**when** — 2026-10-20 ~21:30 UTC
**what** — new `/ledger/pledges` list + `/ledger/pledges/[id]` detail pages
recording what government and strategic authorities pledge with public money:
amount, owner, date announced, verbatim quote + source URL, delivery status
(announced / allocated / spent / delivered / unknown), evidence links,
last-checked date. Seeded from `web/src/lib/ledger/sources/pledges.json` (12
pledges): the MHCLG £210m high-streets package of 25 Sep 2026 and its four
lines (£125m Derelict Buildings Fund, £65m community rescue, £10m High Street
Rental Auctions, £10m Co-operative Development Programme), and Sussex &
Brighton commitments (£1.14bn fund, £30.4m pre-election release, £9.0m
capacity — status unknown, other releases say £4.5m — £117m four-year budget,
£564k DfT bus appraisal, ~£455m transport plan / ~£100m buses). Every quote was
checked verbatim against the fetched source on 2026-10-20; corrections to the
brief are in the notes (the £65m names pubs and sports clubs, not shops; the
£10m HSRA figure is derived from "£20 million … split equally"; the £210m is
existing earmarked MHCLG money). Pledge states are hashed (domain-prefixed
"pledge" leaves) into the same daily Merkle root as claims, on the day each is
checked: `computeLedgerDayRoot` in `merkle.ts`, used by the
`ledger-anchor` cron; `claim_count` now carries the total leaf count. No
migration — the page renders from the seed with no `DATABASE_URL`. Declared-
interest note on every pledge page: Morality Co-operative may apply to
programmes it tracks. Nothing posted onchain; not deployed.
**why** — demo for the JRRT / NLnet / SBSA pitches: a ledger of what is
promised with public money and whether it is delivered, built on the Claim
Ledger's verbatim-quote + daily-anchor discipline.
**where** — `web/src/lib/ledger/{pledges.ts,sources/pledges.json,merkle.ts}`,
`web/src/app/ledger/pledges/`, `web/src/app/ledger/page.tsx` (hub card),
`web/src/app/api/cron/ledger-anchor/route.ts`; branch `feat/pledge-ledger`.
Node number may renumber at merge (corrections register lands in parallel).
**rollback** — `git revert` the feat/pledge-ledger commits. Days anchored while
it was live include pledge leaves; their roots stay valid (recompute from the
seed at that commit).

## ▲ node 70 · Anthropic balance drained: unmetered trader calls + per-render bias digest

**when** — 2026-09-19 ~17:30 UTC
**what** — the shared prod Anthropic key hit "credit balance is too low" at
10:05 UTC. Two burners. (1) The trader worker (`pooter-agent-worker`) got the
key in node 68 but had no `AI_PRICE_*` vars, so the meter priced every call
at $0 and its $3/day cap never fired; `detectPatterns` re-asked the LLM on
every 60s tick per directional symbol against 15m candles (~670 calls/day,
~1.6k in / 360 out tokens each, ≈$0.90/day at Haiku rates) plus council
deliberations (≈$0.40/day), and everything before node 69 (Sep 15) was billed
but never recorded. (2) The front page's bias digest was keyed on the
headline list, which churns every RSS refresh, so the node-68 30m cache
rarely hit: 15,612 digest calls in 30 days. Fixes in `web/src/lib`:
`pattern-detector.ts` caches one verdict per symbol+direction for
`TRADER_PATTERN_CACHE_MS` (15m; failures 5m) with single-flight;
`bias-digest.ts` keys on source mix + 6h UTC bucket, single-flight, and
remembers a failed provider for 10m; `ai-budget.ts` ships built-in list
prices (Haiku 1/5, Sonnet 3/15, Opus 5/25, gpt-4o 2.5/10, mini 0.15/0.6,
Venice 0.2) so a service with no price vars can no longer meter at $0;
`ai-provider.ts` fails closed for anthropic/openai when a cap is configured
but the meter is unreachable (`AI_BUDGET_FAIL_OPEN=true` overrides);
`ai-models.ts` adds the `AI_DISABLED_PROVIDERS` kill switch. Railway: per-model
`AI_PRICE_ANTHROPIC_CLAUDE_{HAIKU_4_5,SONNET_4_6}_*` set on pooter-agent-worker,
morality-network (prod), disciplined-serenity and dev; dev's retired
`claude-3-haiku-20240307` / `claude-sonnet-4-20250514` ids (the 404s in the
meter) replaced with `claude-haiku-4-5` / `claude-sonnet-4-6`.
**why** — the key was being "maxed out": ≈$1.75/day real spend with the
worker invisible to its own cap, on a balance sized for cents.
**where** — `web/src/lib/{ai-budget,ai-models,ai-provider,bias-digest}.ts`,
`web/src/lib/trading/pattern-detector.ts`; Railway vars on four services.
**rollback** — `git revert` this commit; unset the `AI_PRICE_ANTHROPIC_CLAUDE_*`
vars (the built-in prices then still apply — that is the point).

## ▲ node 69 · worker LLM calls were billed then discarded: Next `after()` outside a request

**when** — 2026-09-15 ~16:30 UTC
**what** — after node 68 gave the worker a Claude key, its composites still
read `pat=neutral` and the meter had never seen a trading task. Reproduced
under the worker env: every `generateTextForTask` threw "`after` was called
outside a request scope". `recordAIUsageSafely` in `ai-provider.ts` wrapped
the usage write in Next's `after()`, which only works inside a request. On
the worker it threw on the SUCCESS path too, so each Anthropic (and before
that Venice) call completed, was billed, then surfaced as a failure and was
never recorded. That is why pattern detection, council and web intelligence
have been dead on the worker for as long as that helper has existed. Fix:
try `after()`, fall back to persisting immediately when it throws. Verified
with the worker env: both trading tasks return via claude-haiku-4-5.
**why** — the trader's LLM legs were never running; the meter could not
show it because the same bug hid the calls.
**where** — web (main) + worker (`railway up` from the clone).
**verify** — worker composites show `pat=long|short` and `wi=` values;
usage summary gains tradingPatternDetection / councilDeliberation rows.
**rollback** — `git revert` this node's commit.

## ▲ node 68 · the $0.21 burn was a $0.20 cap: digest cache, provider cooldown, worker gets Claude

**when** — 2026-09-15 ~10:00 UTC
**what** — Hugo asked why inference burn read $0.21/day. Indexer usage
summary: 1,673 calls in 24h, 72 succeeded (Haiku bias digests, $0.21),
1,601 `budget-blocked` — the web service had `AI_BUDGET_TOTAL_USD=0.20`
per 24h, so the "burn" was the cap. The front page regenerated the bias
digest on every render (8,754 calls/week, one per ~70s despite 15-min
ISR). The worker had only a Venice key with `AI_BUDGET_VENICE_USD=0` and
Anthropic second in its order with no key, so pattern detection, council
and web intelligence never ran: every composite in its log was
`pat=neutral wi=n/a` — the trader has been technicals + regex news at $0.
Code: `bias-digest.ts` caches AI digests 30 min keyed by source mix +
headlines (`BIAS_DIGEST_CACHE_TTL_MS`); `ai-provider.ts` skips a provider
for 10 min after 3 consecutive thrown errors (budget refusals don't count;
`AI_PROVIDER_COOLDOWN_AFTER/_MS`).
Env (via `railway variables --set`, values never printed): web
`AI_BUDGET_TOTAL_USD=2`, `AI_BUDGET_ANTHROPIC_USD=2`; worker
`ANTHROPIC_API_KEY` copied from the web service through a shell pipe,
`AI_FAST/PREMIUM_PROVIDER_ORDER=anthropic,venice`,
`AI_BUDGET_TOTAL_USD=3`, `AI_BUDGET_ANTHROPIC_USD=3`.
Not fixed: the Agent Hub (heartfelt-flow) still reports a retired
`claude-3-haiku-20240307` model (429 failed hub calls/week).
**why** — the Hyperstructure panel's 10.77× "self-funding" divided profit
by a burn that excluded the inference the trader is supposed to do.
**where** — web (main) + worker (`railway up` from the clone).
**verify** — /api/hyperstructure burn rises toward the caps; worker
composites start showing `pat=long|short` and `wi=` values; usage summary
tasks include tradingPatternDetection / councilDeliberation.
**rollback** — `git revert`; reset the env vars (web total back to 0.20).

## ▲ node 67 · cover ranker: edition tags vs candidate titles, factuality weight

**when** — 2026-09-13 ~20:00 UTC
**what** — first forced re-pick of #552 under node 66 chose a New York
Post crime photo over SCMP's Iran/Hormuz story by 0.02: the edition
(generated before node 66) has no sourceRefs, edition tags are entities
("iran", "us military") while feed auto-tags are themes ("war"), so nothing
matched. `cover-image-rank.ts` now scores an edition tag token appearing in
a candidate's title +4 each, reads 4 body paragraphs, and weights source
factuality (very-high/high +1, mixed −2, low/very-low −4). Same candidates
now rank SCMP 6.0 > AFP 2.0 > NY Post −1.0 > Defiant −12.0.
**why** — the entity in the headline is the story; a tabloid with a
"World" category label is not a wire photo.
**where** — web; `?force=1` re-pick of #552 run after deploy.
**rollback** — `git revert` this node's commit.

## ▲ node 66 · daily cover image: story-relevant pick, not "newest feed item"

**when** — 2026-09-13 ~19:30 UTC
**what** — Editions #546–#552 (bar #549, hand-uploaded) all served The
Defiant's "Revolut starts EURR rollout with Bridge" banknote illustration,
byte-identical (md5 7ab617b5…). Chain: the daily edition saved
`relatedSources: []` and a synthetic primary with no image, so the
illustration cron's story-linked steps were always empty → fallback to
`fetchAllFeeds()` newest-first → The Defiant stamps its pinned items with
the fetch time so they always sort newest → first image that downloads wins.
Fixes: (1) `rss.ts` `markFetchStampedDates` flags 2+ items in one feed
sharing a pubDate within 15 min of now as `datedAtFetch`; `fetchAllFeeds`
sorts those after every dated item. (2) `ArticleContent.sourceRefs` (new,
optional): the daily edition stores slim copies of the 25 stories the LLM
was shown, with imageUrl/tags — separate from `relatedSources` so the
article page layout is untouched. (3) `lib/cover-image-rank.ts` scores
candidates by title-token and tag overlap with the headline/subheadline/body,
+in-edition, +photo categories, −Crypto on a non-crypto edition,
−marketing-art sources (The Defiant, Cointelegraph, Decrypt), −fetch-stamped.
The cron ranks sourceRefs → relatedSources → primary, falls back to the
ranked live feed, logs the top 3 with reasons, and returns them in the
response. (4) cron accepts `?date=YYYY-MM-DD` and `?force=1` to re-pick.
**why** — the cover is the first thing on the front page and it has been
a DeFi press image on Iran/Yemen editions for a week.
**where** — web (auto-deploy from `main`); worker redeployed for the feed
sort. Past editions keep their bridge unless re-picked with `?date&force`.
**verify** — tomorrow's cron log shows `N candidates; top: …` with a World
source; `/api/edition/553/illustration` should not be md5 7ab617b5…
**rollback** — `git revert` this node's commit.

## ▲ node 65 · gold regex false positive: bare "conflict" mapped sports to PAXG

**when** — 2026-09-13 ~17:00 UTC
**what** — first worker cycle on node 64 logged `safe-haven flip PAXG:
bearish→bullish` on "Trinity Rodman set to miss … due to NWSL conflict".
The swarm macro-proxy regex mapped bare `conflict` / `uncertainty` to PAXG,
so a sports story became a gold signal and the new flip changed its sign.
Proxy pattern now `war|armed conflict|geopolitical|sanctions|safe haven`;
the safe-haven bid terms drop bare `conflict`, `tension`, `uncertainty`,
`strike` and add `drone(s)`. Zaporizhzhia and Yemen still flip to bullish.
**why** — a wrong-sign gold signal is worse than none.
**where** — `web/src/lib/trading/swarm-signals.ts`; worker redeployed.
**rollback** — `git revert` this node's commit.

## ▲ node 64 · gold hedged against itself: underlying-aware dedupe, safe-haven polarity, lone-source cap

**when** — 2026-09-13 ~10:30 UTC
**what** — /markets showed PAXG SHORT (opened 13 Sep) next to xyz:GOLD LONG
(opened 11 Sep): the same metal both ways, ~$65 each at 3x, fees paid twice
for zero exposure. Four causes, four fixes:
(1) `engine-symbol.ts` gains `UNDERLYING_GROUPS` (PAXG + xyz:GOLD → gold,
xyz:SILVER → silver, the xyz equities) with `underlyingOf` / `sameUnderlying`
/ `isSafeHavenSymbol`. The engine entry loop's open-position, scalper,
cooldown and performance-gate checks now compare underlyings instead of the
raw `marketSymbol` string; the scalper's two cross-system checks do the same.
(2) News only ever mapped to PAXG, so xyz:GOLD traded blind on technicals.
`newsSignalFor(symbol)` in the engine falls back to any news signal on the
same underlying; the coverage log counts by underlying too.
(3) The swarm bag-of-words polarity has war/attack/escalation in the
BEARISH list, so Zaporizhzhia nuclear-plant headlines shorted gold.
`adjustPolarityForSymbol` in `swarm-signals.ts` flips bearish→bullish on
conflict/crisis terms and bullish→bearish on ceasefire/de-escalation terms
for safe-haven symbols only; flips are logged.
(4) `composite-signal.ts`: a lone source auto-passed the agreement check
and technical "confidence" (share of indicators agreeing) came out 1.00 on
a 0.23-strength signal, opening a full-size warm-Kelly xyz:GOLD long.
Single-source composites are now capped at that source's strength, so a
weak lone technical falls under `TRADER_MIN_SIGNAL_CONFIDENCE` (0.82) and
goes neutral; a strong one still trades.
**why** — the two gold legs were structurally guaranteed by the exact-string
dedupe plus two different information sets per ticker. They would recur.
**where** — `web/src/lib/trading/{engine-symbol,engine,scalper,swarm-signals,composite-signal}.ts`.
Worker code: needs `railway up` from the clone's web/ subdir after syncing.
The existing PAXG/xyz:GOLD pair is NOT auto-closed; the fix stops the next one.
**verify** — worker log should show `already have open position on same
underlying via …` and `safe-haven flip PAXG: bearish→bullish` lines; no new
opposite-side positions on one underlying; single-source entries only when
strength ≥ 0.82.
**rollback** — `git revert` this node's commit; redeploy worker from prior clone commit.

## ▲ node 63 · honest PnL: net after exchange fees; every close records pnlUsd; hub calls priced

**when** — 2026-09-06 ~11:30 UTC
**what** — Hugo asked how Net PnL could be $27.55 with $19.51 of fees on the
same row, and why the Hyperstructure panel showed $0.00 realized / 0 closes
while the dashboard listed 4 closes today. Three causes, three fixes:
(1) `netPnlAfterFeeUsd` was `gross − performance fee` in metrics-v2, the
dashboard's client recompute and the engine report; the code comment assumed
HL closedPnl is net of fees — it is not (fees are a separate fill field, and
exit pnl uses HL unrealizedPnl). Now `gross − est. exchange fees − perf fee`;
label "Net PnL (after fees)". Today's row goes ~$27.5 → ~$8.
(2) `/api/hyperstructure` sums `exit_rationale.pnlUsd`, but the engine's
`buildExitRationale` never wrote it — only backfill scripts did (102 of 552
closed rows). Engine closes now record `pnlUsd` + `pnlSource` (hl-close-fill
→ hl-unrealized → computed); the endpoint also reports `unpricedCloses` and
the panel prints "· N unpriced" so the gap is visible instead of silent.
Historical rows still need `enrich-closes-from-fills.mjs` to backfill.
(3) Agent Hub results were stamped provider "ollama" (priced $0), so every
hub-routed Claude call was free in the inference meter — the $0.21/day burn
is mostly the direct OpenAI/Anthropic calls. Hub results now carry the
provider the hub reports when it is anthropic/openai/venice; others stay
ollama (free tier). Side effect: the ledger's public verdict stamp stops
reading `agent:ollama/claude-sonnet-4-6`.
**why** — the /markets numbers are the investor-facing scoreboard; two of
the three were flattering by construction.
**where** — web (`main`) + worker (`railway up` from the clone).
**verify** — /markets "Net PnL (after fees)" ≈ gross − fees − perf;
Hyperstructure "N closes" should match the dashboard's 24h closes once new
closes land; inference burn should rise once hub calls are priced.
**rollback** — `git revert` this node's commit; redeploy worker from prior clone commit.

## ▲ node 62 · reviewer sign-in on /ledger/review

**when** — 2026-09-06 ~10:45 UTC
**what** — `web/src/components/ledger/ReviewerSignIn.tsx` (new): connect →
SIWE nonce → sign → `/api/auth/verify`, plus sign-out. `/ledger/review` now
reads the queue's auth outcome: 401 → "Verdicts are approved by named
reviewers" panel with the sign-in button; 403 → "this wallet is not on the
reviewer list" with sign-out; queue + propose form render only when
authorised. `operator-auth.ts` `verifyOperatorAuth` returns 403 +
`reason:"not-reviewer"` for a signed-in non-allowlisted address and 401 +
`reason:"signin"` otherwise (error string unchanged).
**why** — the only way to create the operator session was the "Hold 100k MO
For Full Access" button in the /markets bot terminal, and anonymous
visitors saw a raw red "Unauthorized" box (site audit P0-7). Hugo needs to
approve 5 "true" verdicts waiting since 11 Jul.
**where** — web; dev auto-deploys; promote to main after checking
dev.pooter.world/ledger/review anonymous + signed-in.
**rollback** — `git revert` this node's commit.

## ▲ node 61 · node-60 promoted to prod + worker · branch protection · ownership-migration script

**when** — 2026-09-06 ~09:40 UTC
**what** — (1) `main` fast-forwarded to `587ed4e` (node 60) — prod web
auto-deployed: news-signal fix + `/terms` page, beta toast gone.
(2) `pooter-agent-worker` redeployed via `railway up` from the clone's
`web/` (clone synced to origin/main 587ed4e, tree clean; Railway project
62fffe08 / service dc970b4f verified). First cycles on the new build:
`[swarm-signals] postgres feed: 107 rows → 5 symbols (0 outside window,
19 unmapped) [OIL PAXG DXY BTC ETH]` and `[trader] news coverage: 2/17
watch markets [BTC,PAXG] | news for untraded symbols: [OIL,DXY]` — news
now reaches the composite. (3) GitHub branch protection: `main` requires a
PR for non-admins, no force-push/deletion; `dev` no force-push/deletion.
Admin pushes still work (enforce_admins=false) so the dev→main
fast-forward flow is unchanged. (4) `contracts/script/TransferOwnershipToSafe.s.sol`
— moves owner() of all 9 Base proxies (+ L1 market) off the trader hot
key; dry-run against Base passes (9 targets, ~421k gas). NOT broadcast:
the nocguild Safe is 1-of-4 with three unidentified owners, so the target
must be a fresh ≥2-of-3 Safe Hugo creates.
**why** — Hugo: "u are the architect… make the decisions". Audit pack
2026-09-06 (~/Downloads/pooter-diligence-2026-09-06) ranks the hot-key
ownership as finding #1.
**where** — GitHub repo settings; Railway pooter-indexer/pooter-agent-worker;
`contracts/script/`.
**rollback** — worker: redeploy the clone at `3fa3965`; prod web: revert
node-60 commits on main; branch protection: `gh api -X DELETE
repos/snaveoguh/morality-network/branches/{main,dev}/protection`.

## ▲ node 60 · news signals reach the engine · High-Risk Beta toast retired → /terms

**when** — 2026-09-06 ~08:30 UTC
**what** — branch `fix/news-signal-reach` → `dev`, commits `946af08` + `63eb020`.
(1) `web/src/lib/trading/engine-symbol.ts` is now the ONE ticker/asset →
engine-symbol resolver. `persistEditorialSignals` (editorial-archive.ts)
wrote rows with the LLM's raw ticker (`GOLD`, `XAU`, `CL`…) and the trader
looked up `newsSignalMap.get("PAXG")` — never matched. It now writes engine
symbols (`PAXG`, `xyz:SILVER`, `xyz:TSLA`…) and logs unmapped tickers.
`fetchAggregatedNewsSignalsFromPostgres` used a flat 2h window: editorials
are generated once a day (05:00 UTC), so they were invisible ~22h/day and
the feed was 2 swarm rows per cycle (worker logs: "[signals] using postgres:
2 signals"). Now producer-aware: editorial rows eligible for their 48h TTL
with an 18h half-life decay, swarm rows keep 2h; legacy raw symbols are
normalised on read; bullish/bearish weights are merged per symbol
(contradiction-damped) instead of first-row-wins. Engine logs
`[trader] news coverage: k/n watch markets` each cycle — the number to
watch. (2) `BetaToast` removed from the layout; its risk wording lives in
the new `/terms` page (Terms & Risk), linked from the logo menu.
**why** — Hugo: "u sure about this? i wana fix that immediately." Node 59
already recorded that news mapped only BTC; every open position today has
`compositeReasons: ["Technical: …"]` only. The toast: Hugo asked to retire
it and keep the disclosure in T&Cs.
**where** — web (auto-deploys to dev.pooter.world on push); the WORKER
(pooter-agent-worker) needs a `railway up` from the clone's web/ after
syncing to this commit — NOT done in this node, awaiting Hugo's go.
**verify** — worker logs should show `[swarm-signals] postgres feed: N rows
→ M symbols […]` and `news coverage: k/17` with k > 1 after the 05:00 UTC
editorial run.
**rollback** — `git revert 63eb020 946af08`; redeploy worker from the prior
clone commit.

## ▲ node 59 · conviction DISARMED — composite "confidence" is not what it claims

**when** — 2026-09-04 ~00:05 UTC
**what** — `TRADER_CONVICTION_SYMBOLS=OFF` on pooter-agent-worker (Railway
ignores an empty value, so a sentinel that matches no market). Reason: I
told Hugo a 0.90 bar "will fire rarely" because BTC scored 0.52. Wrong —
BTC is the outlier. From the recorded entry rationales: 138 of 383 entries
fired at ≥0.90; Sep so far 9 of 12; today xyz:GOLD short fired at
confidence 1.00 with technical strength 0.23. How it's computed
(`composite-signal.ts` + `technical.ts`): composite confidence is the
weight-normalised MEAN of each source's own confidence; the technical
source's confidence is `agreeingWeight / totalWeight` where an indicator
with NO opinion (vote 0) counts as agreeing. With news mapping only BTC
(everything else is technical-only), confidence collapses to "no indicator
disagreed" — abstentions included — and ignores strength entirely. When a
second source IS present (BTC news) its confidence is `score/2` (~0.2), so
more information LOWERS confidence: BTC 0.52 vs ZEC 0.90 on the same day.
The "agreement boost" in the comment was never implemented. Net: as armed,
the rule would have sized ~$1,560 at 10x on routine ZEC technical signals.
Also merged `fix/scaled-tp-min-notional` (node 58, other session) into
dev → main, worker deploy `76cbc786` (+ this env change redeploys again).
**why** — don't let a 10x rule key off a number that is mostly "nothing
objected".
**where** — worker env. Code untouched; conviction rule remains available.
**rollback** — re-arm with `--set TRADER_CONVICTION_SYMBOLS=BTC,ZEC` once a
real conviction score exists (proposal: strength × agreement over
non-abstaining indicators, news as a multiplier not an average).

## ▲ node 58 · scaled take-profit respects HL's $10 minimum order value

**when** — 2026-09-03
**what** — `web/src/lib/trading/engine.ts` @ `4d9887c` (branch
`fix/scaled-tp-min-notional` off `dev`, NOT yet on dev/main, worker NOT
redeployed). The scaled take-profit (TP1/TP2/TP3 = 25% slices, TP-FULL) and
the dynamic-TP path both submitted 25% reduce-only slices blind; on the
$40-65 positions the worker actually runs, a slice is $10-16 and after price
movement often lands under Hyperliquid's $10 minimum, so HL rejected it every
cycle (`partial close failed: Order 0: Order must have minimum value of $10.
asset=12`, node 56) and the position never scaled out. New
`planHyperliquidPartialClose()` + `planPartialClose()` pre-flight each slice
against `computeHyperliquidMinOrderNotionalUsd(price, szDecimals)`:
slice ≥ min and remainder ≥ min → partial close as before; slice < min but
remainder ≥ min → **skip** the tier (logged) and ride to the next tier /
TP-FULL (dynamic-TP also consumes the skipped level so it doesn't re-fire);
remainder < min → **full close** via the existing `closePosition` path,
which is unchanged. No price → skip, never guess. `tsc --noEmit` clean.
**why** — Hugo: tiers silently fail and the position never scales out; the
log in node 56 showed the rejection on every exit cycle.
**where** — code only; nothing deployed. To ship: merge to `dev`, then
`main`, then `railway up` the worker from the Downloads clone's `web/`
(node 56 procedure).
**rollback** — `git revert 4d9887c`.
## ▲ node 57 · feed generating again; indexer revived (serve-only); conviction ARMED

**when** — 2026-09-03 22:50–23:15 UTC
**what** — Hugo: "sort all out". Four live changes:
(1) faithful-purpose/morality-network env: `AI_PREMIUM_PROVIDER_ORDER=
anthropic,openai,venice,ollama`, `AI_FAST_PROVIDER_ORDER=anthropic,ollama,
venice,openai` (was venice/ollama first; both dead). Redeployed. Anthropic
key + models (claude-sonnet-4-6 / claude-haiku-4-5) verified working
directly. Still failed: the writer's 40s AbortSignal (sized for Vercel's
55s cap; we run on Railway) cut Sonnet off mid-editorial.
(2) Commit `eb06340`: WRITER_TIMEOUT_MS 40s→180s, EXTRACTOR 10s→45s,
ai-provider default 30s→120s. Manual `/api/cron/daily-edition` after
deploy `c542b10d`: **200 "generated"** in 67s — "STATIC ON ALL CHANNELS /
America is hemorrhaging women and nobody in power is embarrassed."
(hash 0x051ccc…5530). The 05:30 UTC GitHub cron should now work daily.
(3) Commit `4cc5642` + `railway up` from `indexer/` → pooter-indexer/
production/pooter-indexer deploy `fc4f2bd7`: `indexer/railway.json`
startCommand `npx ponder serve --port $PORT` — API + editorial archive
back on `pooter-indexer-production.up.railway.app` with NO chain sync (the
free-RPC crash loop is why it had been dead since Jul 27). Store holds 49
editorials, newest 2026-06-06 — the March bundle (105) and Redis hold the
rest; history is fragmented across three stores. Onchain indexing
(ratings/comments/tips) stays OFF until a paid archive RPC is set and the
start command goes back to `ponder start`.
(4) pooter-indexer/production/pooter-agent-worker env — CONVICTION ARMED:
`TRADER_CONVICTION_SYMBOLS=BTC,ZEC`, `MIN_CONFIDENCE=0.90`, `LEVERAGE=10`,
`MARGIN_FRACTION=0.5`, `STOP_PRICE_PCT=0.02`, `TRAIL_PRICE_PCT=0.05`,
`TP_PRICE_PCT=0`, `DIRECTION=long`. Worker redeployed (`b9251de0`). On
today's $312 (main $244 + xyz $68): ~$156 margin → ~$1,560 notional at
10x, 2% stop ≈ −$31, isolated liq ≈ 5% away. Note main-dex withdrawable
was $164, so 0.5 is near the ceiling for a main-dex BTC order.
**why** — front page stuck on a March story; Hugo wants size on
high-confidence BTC/ZEC.
**where** — prod web env + `main`; indexer service; worker env.
**rollback** — feed: revert `eb06340` / restore old provider order (don't).
Indexer: delete `indexer/railway.json` and redeploy (returns to dead).
Conviction: `railway variables --set TRADER_CONVICTION_SYMBOLS= -s
pooter-agent-worker` (instant disarm, no code change).

## ▲ node 56 · worker redeployed (nodes 54+55 live); feed outage diagnosed

**when** — 2026-09-03 ~18:00 UTC
**what** — pooter-agent-worker deploy `3448b127` (SUCCESS) via `railway up`
from the Downloads clone's `web/`, clone hard-synced to `main` @ `e3a314b`.
Trader booted `WORKER_TASKS=trader,swarm`; conviction rule dormant
(`TRADER_CONVICTION_SYMBOLS` unset). Prod web at `e3a314b` too (/pipe reads
metrics-v2, +$23.95 / 537 trades, matches /markets). Seen in boot log:
`partial close failed: Order must have minimum value of $10` — the scaled
take-profit's 25% partial closes are under HL's $10 minimum at current
sizing; pre-existing, unfixed. Also ran `/api/cron/daily-edition` by hand
against prod (with CRON_SECRET) to diagnose the stale front page: 200
`{"status":"skipped"}` after 43s — no content written. Findings (no code
change): (1) `pooter-indexer` has had NO deployment since 2026-07-27 —
public URL returns Railway "Application not found"; the web falls back to
the bundled March `editorial-archive.json`, hence "FROM THE ARCHIVE" +
/originals showing only March. (2) Every AI provider fails: Agent Hub
groq models `llama-3.3-70b-versatile`/`llama-3.1-8b-instant` no longer
exist (key now sees `openai/gpt-oss-120b`, `qwen/qwen3.6-27b`, …),
together 402, venice 402, openai 429 insufficient_quota; anthropic is LAST
in `AI_PREMIUM_PROVIDER_ORDER=venice,ollama,openai,anthropic` and hits the
55s route timeout. The GitHub cron shows green because "skipped" is a 200.
**why** — Hugo: "main feed isn't generating stories / stuck on an old story".
**where** — pooter-indexer/production/pooter-agent-worker (deploy);
faithful-purpose/morality-network env (diagnosis only — nothing changed).
**rollback** — worker: redeploy previous image `afe91fbe`-era or
`git revert e3a314b 4e54e66` + `railway up`. Nothing to roll back on prod env.

## ▲ node 55 · conviction override — per-symbol size-up rule, OFF by default

**when** — 2026-09-03
**what** — Hugo wants the bot able to go in big on BTC/ZEC when a signal is
exceptional (his own hand-trading ran $60→$2k at 40x). Live account read
from HL: $244.07 (withdrawable $164.56, 4 positions at 3x). Built
`TRADER_CONVICTION_*` (config.ts, types.ts `TraderConvictionConfig`,
engine.ts `resolveConviction()`): when a listed symbol's composite
confidence ≥ MIN_CONFIDENCE (default 0.90) and the direction is allowed
(default long), the entry ignores Kelly (incl. a Kelly "no edge" skip),
maxPositionUsd, maxPortfolioUsd and TRADER_MAX_LEVERAGE and sizes as
account × MARGIN_FRACTION (0.5) × LEVERAGE (10, clamped to the HL
market max: BTC 40 / ETH 25 / SOL 20 / ZEC+HYPE 10), optional
MAX_NOTIONAL_USD ceiling. Stops are PRICE moves — STOP_PRICE_PCT 0.02,
TRAIL_PRICE_PCT 0.05, TP_PRICE_PCT 0 (= no scaled TP tiers; trail
decides) — stored on the position as pct × leverage because the exit
loop divides by leverage. Entry rationale carries
`convictionOverride`/`convictionReason`; worker logs `[trader]
CONVICTION …` with the sizing and a rough isolated-liquidation distance.
**Also fixed:** the HL re-sync path rebuilt every open position with the
CONFIG stops each cycle, discarding the position's own
stop/TP/trail — now `existing?.… ?? config`. Without this a conviction
position's 2% price stop would have collapsed to 8%/lev on the next sync.
/pipe: derive win rate from closed rows (metrics-v2 totals have none).
**why** — "don't miss the next pump, need size" — but leverage doesn't
multiply PnL (see node 54), notional does, and the generic 8% stop is a
0.2% price move at 40x. This rule makes size + leverage + price-space
stops one explicit, per-symbol decision instead of a global cap.
**where** — code on `dev`→`main`; worker via `railway up` from the
Downloads clone. NOT ARMED: `TRADER_CONVICTION_SYMBOLS` is unset on
pooter-agent-worker, so behaviour is unchanged until Hugo sets it.
**rollback** — unset `TRADER_CONVICTION_SYMBOLS` (instant, no deploy), or
`git revert` the commit. Positions already open keep their stored stops.

## ▲ node 54 · closed PnL was leverage-inflated — /pipe and /markets now agree

**when** — 2026-09-03
**what** — Hugo spotted the ZEC long (826.94→937.93, 0.06 ZEC, $49.62
notional) showing +$19.94 on /pipe but +$6.66 on /markets. /markets was
right: it reads `metrics-v2` (Postgres rows reconciled against HL close
fills); /pipe read the engine's v1 report, whose closed-position loop did
`entryNotionalUsd × priceMove × leverage` — but notional is already the
full position size, so the ×3 tripled every HL close. HL's own figure
sat in the same row (`hlUnrealizedPnlUsd: 6.6594`). Same multiplier in
`positionToJournalEntry`, which is what Kelly stats, self-learning,
autoresearch and the node-53 performance gate consume. Headline /pipe
realised PnL was ~$102 vs ~$24 real. Commit `4e54e66`: engine + journal
now prefer `hlUnrealizedPnlUsd` captured at close, else notional × move
(minus est. fees in the engine) — no leverage; journal `pnlPct` stays
return-on-margin; `symbolGateNetLossUsd` default 6 → 2 (journal is cash
now, gate behaves the same); /pipe fetches `metrics-v2` like /markets.
Worker env still has no TRADER_SYMBOL_GATE_* override, so the new default
applies. Also noted: public `config.dryRun: true` on the metrics payload
comes from the web service's own env, not the worker (worker has
TRADER_DRY_RUN=false) — cosmetic, unfixed.
**why** — the dashboard, and every learning loop behind it, were scoring
the book at 3× its real edge.
**where** — `web/src/lib/trading/{engine,trade-journal,config}.ts`,
`web/src/app/pipe/page.tsx`. Web via `dev` → `main` (GitHub auto-deploy);
worker via `railway up` from the Downloads clone's `web/` after syncing
it to `main` (pooter-indexer / production / pooter-agent-worker).
**rollback** — `git revert 4e54e66`, redeploy web + worker. Reverting
restores the tripled numbers, so don't unless the fix itself misbehaves.

## ▲ node 53 · per-symbol performance gate live on the worker

**when** — 2026-09-01
**what** — PnL audit (90d, HL-reconciled): +$16.60 realized on ~$383
deployed, 54% wins, avg win +$1.24 vs avg loss −$1.20 → net edge ~$0.11
per trade; ETH (−$6.30/11), HYPE (−$4.83/15), TAO (−$4.21/13) burned
~$15.30 — nearly the whole edge — while DOGE/SOL/ZEC/XRP/GOLD earned
+$26.60. Nearly all profit is one hot month (Aug: +$16.40; last 7d:
−$2.48). Shipped commit `fed845f`: `gatedSymbols()` in trade-journal.ts —
a symbol whose last 5 closes are net ≤ −$6 journal-USD (~−$2 cash; journal
pnl is leverage-inflated ~3x, pre-existing bug, spawn-task filed) OR end
in a 3-loss streak is benched for 48h from its last close, then gets one
probe trade; a losing probe re-arms the gate. Engine checks it in the
composite entry loop next to the 10-min cooldown; skips log as
`performance gate (...)`. Tunables: TRADER_SYMBOL_GATE_{LOOKBACK,
MIN_TRADES,NET_LOSS_USD,LOSS_STREAK,COOLDOWN_MS}. Dry-run vs live book
would currently gate ETH/HYPE/TRUMP/AAPL/TSLA/BTC (all cooldowns already
served → each gets a probe first). Deployed to pooter-agent-worker via
`railway up` from the Downloads clone — which was first HARD-SYNCED to
origin/main `fed845f` (its uncommitted trade-decisions.ts patch was
byte-identical to committed main, so nothing lost; clone is no longer
stale, node_modules reinstalled). Boot clean, cycles running; no gate
lines yet because all 6 position slots are full — the entry loop (where
the gate sits) short-circuits at TRADER_MAX_OPEN_POSITIONS until a slot
frees.
**why** — three symbols were erasing the book's entire profit a dollar at
a time; benching them roughly doubles net on paper.
**where** — web/src/lib/trading/{trade-journal,engine,config,types}.ts;
dev+main; worker deploy from ~/Downloads/morality-network-latest/web.
**rollback** — `git revert fed845f` + redeploy worker; or instant
kill-switch without deploy: `TRADER_SYMBOL_GATE_MIN_TRADES=999` on
pooter-agent-worker (gate can never trigger).

## ▲ node 52 · closed-position entry prices no longer $0.00

**when** — 2026-08-31
**what** — every row in /markets' closed-positions table showed ENTRY as
$0.00. Not data loss: `trade_decisions` has never had an entry-price column
("HL is the source of truth for prices"), and `EntryRationale` carried no
price field either, so metrics-v2 defaulted `entryPriceUsd` to 0 and the
dashboard rendered it. Commit `eb1c874`, two parts: (1) metrics-v2 derives
entry for historical rows from exit price + realized PnL — since
notional = entryPx × qty, entry = exit / (1 ± pnl/notional) — preferring a
recorded fill price when present; uses HL's net closedPnl so derived values
are within fees of the true fill. Verified against market prices (NVDA
short 225.78→220.44 = the +2.37% shown). (2) engine persists
`order.fillPriceUsd` into `entry_rationale` at open (JSONB, no migration),
so new rows carry the exact fill. Covers 109/527 rows — the rest lack exit
px/PnL entirely (old backfills, phantoms; their EXIT shows `--` too) and
honestly stay $0. Bonus finding: dev.pooter.world auto-deploy from `dev` is
now CONFIRMED (earnest-love picked up the push unaided, ~3min).
**why** — the public book showed nonsense entries on every closed trade.
**where** — web/src/app/api/trading/metrics-v2/route.ts,
web/src/lib/trading/{engine,types}.ts; dev + main (auto-deploy), verified
live on both. NOTE: the engine half only takes effect on pooter-agent-worker
after its next `railway up` from the stale clone's web/ — until then new
rows keep deriving (which works).
**rollback** — `git revert eb1c874`

## ▲ node 51 · trade recording deadlock broken + retired-model purge

**when** — 2026-08-27
**what** — /markets was missing every trade since Aug 22 (19 closes, net
−$7.53 — Hugo's "missing $10"). Root cause: the node-45/50 backfills seeded
Postgres rows onto the deterministic base ids (`hl:{symbol}:{marketId}`),
which PG — unlike the Redis store — never archive-renames on close. Every
open since then died on duplicate-pkey (logged but unseen), so every close
matched nothing ("CLOSE NOT RECORDED"). Fixed three ways: (1) code, commit
`89386bf` — createTradeDecision archive-renames any row occupying the id
before insert; close-matching goes cloid → wallet+symbol+openedAt (now
case-insensitive; both wallet casings exist) → latest-open-row fallback;
reads case-insensitive so lowercase backfill rows render. Deployed to
pooter-agent-worker (`railway up` from the stale clone's web/, deploy
`afe91fbe`). (2) DB surgery — closed 2 stale-open rows (NVDA, old GOLD long)
from HL fills, renamed 25 base-id closed rows (11 were duplicate imports of
already-archived twins, suffixed `:dup`), seeded open rows for the 5 live
positions PG had lost, ran enrich-closes-from-fills since Aug 22 → 16
synthetic close rows. (3) commit `e614a19` — replaced retired Anthropic
model ids (claude-3-haiku-20240307, claude-sonnet-4-20250514, ~1k failing
req/day per Anthropic's emails; also the never-valid claude-haiku-4-20250414)
with claude-haiku-4-5 / claude-sonnet-4-6, in code AND Railway env on
morality-network + disciplined-serenity. Sonnet-4-6 not sonnet-5: the router
sends `temperature`, which sonnet-5 rejects.
**why** — the public book must not contradict the exchange, and prod must
not burn ~1k dead API calls a day.
**where** — web/src/lib/db/trade-decisions.ts; pooter.trade_decisions;
web/src/lib/{ai-models,ai-router,terminal-llm}.ts,
web/scripts/generate-editorials.mjs; Railway env faithful-purpose ×2.
**rollback** — `git revert 89386bf e614a19`; DB renames are suffix-appends
(strip `:closed:{ms}`/`:dup` to restore); synthetic rows are
`backfill-fill:*`/seeded rows deletable by id; env vars back to the retired
ids (pointless — the models are gone).

## ▲ node 50 · phantom-close stragglers — live positions' records resurrected

**when** — 2026-08-25
**what** — Hugo spotted /markets listing xyz:GOLD/NVDA/SILVER as "closed
8/22 19:28 UTC" while the same positions sat OPEN in the open-positions table.
They were signal-sourced phantom rows the node-46 purge deliberately kept
(real composite entries, fake "disappeared from HL" closes from the same mass
sweep — GOLD's "exit" was literally its entry price). DB surgery (archived
first): cleared the fake close on the 3 rows matching live HL positions —
restoring them as PG open rows WITH their composite signal metadata (PG had
ZERO open rows before this) — and deleted 1 duplicate NVDA row (engine's
`:closed:` archive-suffix copy; its plain-"manual" trigger twin is why the
purge filter missed it). Left alone: old AAPL short (different position than
the current 8/23 short), TSLA + old SILVER rows (positions genuinely gone).
Closed table 477→473. NOTE: `hl:<sym>:<id>` base ids are REUSED across
position lifecycles — never assume a base id is free.
**why** — the public book must not contradict the exchange.
**where** — pooter.trade_decisions (indexer Postgres); copies in
trade_decisions_phantom_archive. No code change.
**rollback** — restore the 4 archived rows from the archive table.

## ▲ node 49 · MO claim stack built — Phase 1 of the token integration

**when** — 2026-08-25
**what** — full legacy-MO onchain claim stack on branch `feat/mo-claim`:
`MoToken.sol` (fixed-supply OZ ERC-20, minted once to the treasury Safe, no
owner/mint), `MoClaimDistributor.sol` (Merkle claim per epoch, root set only
by the Safe, claimed-bitmap, recover-to-Safe; 9/9 forge tests),
`DeployMoClaim.s.sol`, migration 012 (`mo_claim_epochs` + `mo_claim_leaves`,
APPLIED to the indexer DB), `scripts/build-claim-snapshot.mjs` (OZ standard
Merkle tree from `mo_ledger` balances × primary wallets; JS↔Solidity leaf
encoding verified byte-identical), `/api/account/claim-proof` +
`/api/account/claim-confirm` (verifies the Claimed event onchain, appends the
`onchain_claim` mo_ledger debit idempotently), and `MoClaimPanel` on /account
(wagmi claim tx; hidden until `NEXT_PUBLIC_MO_CLAIM_DISTRIBUTOR` is set and
the account has a leaf). Epoch discipline: new epoch root + retire previous
root in ONE Safe batch (trees are built from live balances).
**why** — Phase 1 of the MO integration memo: honour the 2.81M reconciled
legacy balances as onchain claims to signature-proven wallets.
**where** — contracts/, web/migrations, web/scripts, web/src/app/api/account,
web/src/components/account. DB fact at build time: 202 funded accounts, ZERO
have linked a wallet yet — wallet-linking uptake is the gating step, not code.
Onchain audit: old Base MO 0x8729…746C = 100B supply, founder wallet holds
15.66B, no owner() — memo recommends clean fixed-supply redeploy (token
address is env-swappable via NEXT_PUBLIC_MO_TOKEN_ADDRESS).
**rollback** — code: revert the merge. DB: migration 012 is additive
(DROP TABLE pooter.mo_claim_leaves, pooter.mo_claim_epochs to unwind).
Nothing is deployed onchain yet; no envs set.

## ▲ node 48 · /markets was blind to xyz builder-dex positions

**when** — 2026-08-25
**what** — prod web (faithful-purpose/morality-network) had no
`HYPERLIQUID_BUILDER_DEXES` env var, so `/markets` queried only the main-dex
clearinghouse: the 4 open xyz positions (GOLD/SILVER/TSLA/NVDA) and the ~$60
of collateral on the xyz ledger were invisible in the UI — Hugo had no idea
the positions existed. Set `HYPERLIQUID_BUILDER_DEXES=xyz` on the prod web
service (env-only, auto-redeploy). The worker already had it; only the
read-side was blind.
**why** — the public terminal must reflect the whole book, not one ledger.
**where** — Railway env on faithful-purpose/production/morality-network. No
code change. NOTE dev web (earnest-love) likely needs the same var.
**rollback** — unset the var (returns /markets to main-dex-only view).

## ▲ node 47 · spot→perp auto-sweep + caps raised for the $120 top-up

**when** — 2026-08-25
**what** — new `sweepSpotUsdcToPerp` (hyperliquid.ts): at the start of every
live trader cycle, idle spot USDC ≥$2 is moved to the perp ledger via
`usdClassTransfer`, so deposits sent to the account's spot balance become
margin without logging in. (The existing insufficient-margin top-up only fired
when an order bounced — Hugo's $1 + $120 sends landed spot-side and sat
invisible to Kelly sizing.) Non-fatal on failure. Alongside: sizing caps raised
`TRADER_MAX_POSITION_USD` 40→65, `TRADER_MAX_PORTFOLIO_USD` 240→390 (6 slots
kept) to match ~$296 equity post-sweep — same ~1.35× notional/equity ratio as
before.
**why** — $122 idle in spot is dead capital; the caps were exactly saturated at
6×$40=$240 so new money couldn't size up.
**where** — `web/src/lib/trading/hyperliquid.ts`, `web/src/lib/trading/engine.ts`
(dev), cherry-picked to the worker clone; env on
pooter-indexer/production/pooter-agent-worker.
**rollback** — revert the commit; env: set caps back to 40/240. Sweep kill:
revert (no env flag — it's guarded by `!dryRun` + hyperliquid-perp venue).

## ▲ node 46 · phantom "disappeared from HL" churn — root-caused, fixed, purged

**when** — 2026-08-24
**what** — 968 of 1,286 closed rows in `pooter.trade_decisions` (75%) were fake:
a failed builder-dex `clearinghouseState` fetch (timeout/429 → silent `null` in
`fetchClearinghouseStateRaw`) read as "no positions", so the engine mass-closed
real open positions as `manual (disappeared from HL)` and re-adopted them next
poll — the xyz:GOLD/SILVER/TSLA/NVDA lockstep batches on /markets. Three fixes:
(1) `fetchHyperliquidLivePositionsSnapshot` now reports `failedDexes`, and the
engine skips the disappeared-sweep for symbols on a failed dex; (2) without a
confirming close fill, a position is only declared gone after 3 consecutive
misses spanning ≥5 min; (3) NEW `scripts/purge-phantom-closes.mjs` archived +
deleted the 787 adopted-and-vanished rows (signal_source IS NULL) →
`pooter.trade_decisions_phantom_archive`; table now 499 rows. Signal-sourced
rows (181) kept. Side finding: true lifetime HL PnL from fills = −$54 net, but
−$69 of that is Mar–Apr fee churn; Jun+Jul+Aug = **+$24.6 net, three green
months**.
**why** — the phantom churn poisoned /markets closed history and could
double-count realized PnL (stale-fill re-matching); worse, each flap risked the
book losing real position state.
**where** — `web/src/lib/trading/hyperliquid.ts`, `web/src/lib/trading/engine.ts`,
`web/scripts/purge-phantom-closes.mjs`; DB surgery on the indexer Postgres.
NOTE: env today says the executing trader is pooter-agent-worker
(`TRADER_EXECUTION_MODE=worker`, dry_run=false, BUILDER_DEXES=xyz) and
disciplined-serenity is disabled — node 45's executor note is stale.
**rollback** — code: revert the commit. DB: `INSERT INTO pooter.trade_decisions
SELECT * FROM pooter.trade_decisions_phantom_archive;`

## ▲ node 45 · trade recording restored — worker had no DATABASE_URL since ~Aug 3

**when** — 2026-08-23
**what** — the executing HL worker (faithful-purpose/disciplined-serenity) was
trading daily but writing nothing: `DATABASE_URL is not set` on every cycle
since ~Aug 3. Fixed: env var copied from prod web (value never displayed),
worker rebooted 21:28 UTC (positions safe in Redis pooter:v5), writes verified
(14 signal rows within minutes). History restored two ways: (a)
backfill-decisions.mjs now scans pooter:v5 — 174 rows inserted, 1,083 skipped;
(b) NEW scripts/enrich-closes-from-fills.mjs — HL userFills is the PnL
authority: enriched 55 rows w/ pnlUsd/feeUsd, reconstructed 22 closes that
existed nowhere (id=backfill-fill:*). Final reconcile: HL 17.0623 = DB 17.0623,
zero gap. NOTE: the "bot only loses" story was wrong — the unrecorded Aug 4-22
stretch was +$17.06 realized.
**why** — can't kill losing strategies or fund winning ones on a blind book.
**where** — worker env (Railway), web/scripts/{backfill-decisions,
enrich-closes-from-fills,reconcile-hl-fills}.mjs. Two workers exist: 
pooter-agent-worker (pooter-indexer, has DB, entries 0) and disciplined-serenity
(faithful-purpose, executes on HL). STILL SICK: the indexer API app 502s on
every scanner/swarm/state/bridge call — next repair.
**rollback** — `DELETE FROM pooter.trade_decisions WHERE id LIKE 'backfill-fill:%';`
and strip `pnlSource='hl-fills-backfill'` keys; unset DATABASE_URL on the worker
to restore the (broken) prior state.

---

## ▲ node 44 · platform v1 — bearer identity, extension v1, mobile v1, compliance baseline

**when** — 2026-08-12
**what** — four parallel worktree agents, merged clean and integrated:
(a) IDENTITY: `@pooter/wallet` shared BIP-39 package (web/packages/wallet),
`POST /api/auth/token` (SIWE or session → pat_ bearer, sha256-only storage,
migration 011 APPLIED to shared Postgres), `getAuthContext` on account+review
routes, SIWE↔account join via account_wallets. (b) EXTENSION 0.2.0: Base
mainnet default (contracts verified onchain — DEPLOYMENTS.md testnet note is
stale), BIP-39 wallets w/ legacy raw-key migration, externally_connectable,
Daily Witness popup tab. (c) MOBILE: Expo SDK 57 (builds again after 4 months),
tx-confirmation modal closes the WebView drainer hole, PBKDF2 PIN, fake ZK
recovery cut, Daily Witness home, eas.json + privacy manifest. (d) COMPLIANCE:
/privacy page, docs/SECURITY_BASELINE.md + ISO27001_GAP.md +
APP_STORE_COMPLIANCE.md. Vote clients collect the written basis (>=20 chars)
the staked-review invariant requires — canonical vocab approve/reject/
more_evidence everywhere.
**why** — the app-store / SSO / extension push: one identity (BIP-39 root,
email attached), one API, three surfaces, "one simple daily action" =
witnessing a claim.
**where** — branches `feat/identity-core`, `feat/extension-v1`,
`feat/mobile-v1`, `chore/compliance-baseline`, integrated via
`feat/platform-v1-integration` → dev → main. Human-only remainders: Apple/
Google dev accounts, eas init, Chrome Web Store listing assets, solicitor
pass on /privacy.
**rollback** — revert the integration merge on dev/main; token table:
`DROP TABLE pooter.api_tokens; DELETE FROM pooter.schema_migrations WHERE
filename='011_api_tokens.sql';` Extension/mobile ship nothing until store
submission, so code revert suffices there.

---

## ▲ node 43 · feed spectrum balanced + account dashboard & peer review merged to dev/prod

**when** — 2026-08-12
**what** — (a) MERGED `feat/feed-balance` and `feat/account-dashboard` (9
commits: email login, credited legacy MO, non-custodial wallets, staked peer
review, reviewer enrolment) into `dev`, then promoted to `main`/prod. (b) FEED:
added Fox News, NY Post, Telegraph, National Review, UnHerd (right) and RT,
TASS, Sputnik, Xinhua, CGTN, Global Times, Press TV, TRT World as labelled
state media — MBFC-composite bias/factuality + `state` funding on every tile;
homepage distribution moved to 37% L / 39% C / 24% R across 76 sources.
**why** — user feedback: the feed read too left; Ground News-style breadth
instead of narrowing. And the 401 legacy holders need somewhere to log in.
**where** — `web/src/lib/rss.ts`, `web/src/lib/bias.ts`, plus everything under
nodes 41/42. Gotcha: presstv.ir unreachable — Press TV runs via
presstv.co.uk/rss.xml; RT/Sputnik need direct RSS (Google News delisted them).
**rollback** — tags `backup/prod-2026-08-12` (main) and `backup/dev-2026-08-12`
(dev) pushed to origin before the merge: `git reset --hard backup/prod-2026-08-12`
on main (or Railway dashboard → redeploy previous build). DB side per node 41/42
rollback notes.

---

## ▲ node 42 · 401 accounts loaded · non-custodial wallets · ETH sweep tooling

**when** — 2026-07-27
**what** — (a) SEEDED the legacy holders into pooter-indexer Postgres:
**401 accounts, 202 funded, 2,119,829.39543229 MO**. (b) migration 007 +
`/api/account/wallet/{nonce,link}` + `WalletSetup.tsx` — users generate a
BIP-39 wallet in-browser, mnemonic never leaves the device, server stores only
address + proof signature. (c) `web/scripts/sweep-legacy-eth.mjs`.
Commits `d8fd1d2`, `97f1197` on `feat/account-dashboard`.
**why** — standing the old holder base back up ahead of the MO redeploy.
Reconciliation rule CHANGED from node 41: now takes the HIGHER of the 2021
audited and 2024 exported figures (nobody's balance falls below what the
platform last showed them), and `hugoevans92@gmail.com` opens at ZERO — the
2021 sheet put 696,638 MO on it, which was the pre-distribution float, not a
personal balance, and would have been 24.8% of supply.
**where** — legacy custodial ETH: **0.2528 ETH across 12 of 388 wallets, all
on Ethereum mainnet, nothing on Base.** Decryption scheme recovered from the
2020 RateIt backend `BankUtility.cs`: AES-256-CBC, key AND iv from ONE
PBKDF2-HMAC-SHA1(passphrase, ascii(salt), 1000, 48) derivation, UTF-16LE
plaintext, base64. **BLOCKED: the passphrase is not on this machine** — it was
in the old Web.config (gitignored) or the `rateit-kv` Azure Key Vault.
**rollback** — `git revert 97f1197 d8fd1d2`. To unseed:
`TRUNCATE pooter.mo_ledger, pooter.account_wallets, pooter.login_tokens,
pooter.wallet_link_nonces, pooter.accounts CASCADE;`

---

## ▲ node 41 · legacy morality.network accounts recovered + MO dashboard

**when** — 2026-07-27
**what** — recovered the morality.network user list from disk (it was never in
any database) and built an email-login dashboard on it. New:
`web/migrations/006_platform_accounts.sql` (pooter.accounts, pooter.mo_ledger,
pooter.login_tokens, pooter.mo_balances view), `web/src/lib/accounts.ts`,
`/api/account/{login,callback,me,logout}`, `/account` page,
`web/scripts/build-legacy-ledger.mjs` + `seed-legacy-accounts.mjs`.
Migration 006 is APPLIED to the pooter-indexer Postgres; the seed has only
been DRY-RUN — tables are still empty.
**why** — Hugo is standing the old holder base back up ahead of the MO token
redeploy. The user list exists only as two CSVs on the Mac: `~/account_profiles.csv`
(388 accounts, Jul 2024 app export) and `~/Downloads/Telegram Desktop/
morality_balance_sheet_2_18_2021.csv` (140 rows, Feb 2021 audited). Reconciled
union = **401 accounts, 194 funded, 2,814,063.93910905 MO**. Rule: the 2021
sheet wins where it exists, the 2024 export fills the rest; MainNetAmountMo
(207,844 MO across 10 users) is NOT credited — already self-custodied.
GOTCHA: the 2021 sheet's header is MISLABELLED — real column order is
`Email, CreditAmountMo, MainNetAmountMo, EthereumAddress, AmountEth` (cols 4/5
swapped). Onchain is useless as a source: a full scan of all 11.05M Base blocks
since MO deployed found 42 transfers and 6 addresses, 3 of them the Uniswap v4
pool and treasury.
**where** — `web/migrations/006_platform_accounts.sql`, `web/src/lib/accounts.ts`,
`web/src/app/account/`, `web/src/app/api/account/`, `web/src/components/account/`,
`web/scripts/build-legacy-ledger.mjs`, `web/scripts/seed-legacy-accounts.mjs`.
Branch `feat/account-dashboard`. Deliberately non-custodial — the 388
EncryptedPrivateKey/Salt blobs in the CSV are never read or stored.
**rollback** — `git revert` the branch merge; to undo the schema:
`DROP VIEW pooter.mo_balances; DROP TABLE pooter.login_tokens, pooter.mo_ledger,
pooter.accounts; DELETE FROM pooter.schema_migrations WHERE filename =
'006_platform_accounts.sql';`

---
---

## ▲ node 41b · hyperstructure flywheel — public burn-vs-profit endpoint + /markets panel; indexer revived (RPC 403)

**when** — 2026-07-27
**what** — (a) NEW `/api/hyperstructure` (public, no auth): joins 24h inference
burn (indexer AI-usage summary) with realized agent PnL (pooter.trade_decisions
`exit_rationale.pnlUsd`) → self-funding ratio + verdict. (b) NEW
`HyperstructurePanel` on /markets above Agent Trading — INFERENCE BURN /
REALIZED PNL / FUNDING RATIO / STATUS tiles; status reads NOT SELF-FUNDING
until the ratio actually crosses 1. (c) OPS: pooter-indexer was crash-looping
— `base-rpc.publicnode.com` now returns 403 on archive `eth_getLogs` ("requires
a personal token"). Redeployed the service and added fallback
`PONDER_RPC_URL_3=https://base.drpc.org` via `railway variables --set`.
**why** — "id rather just build it into fruition than talk about it" — the
hyperstructure claim (platform funds its own inference off agent profit) is now
measured in public instead of asserted.
**where** — branch `feat/hyperstructure-flywheel` (off dev):
`web/src/app/api/hyperstructure/route.ts`,
`web/src/components/markets/HyperstructurePanel.tsx`,
`web/src/app/markets/page.tsx`. Railway `pooter-indexer` service env.
**known gaps** — (1) NO `AI_PRICE_*` env vars exist on any service → every
recorded LLM call costs $0.00; burn will read $0 until rates are set (setting
them on the worker restarts it — /tmp position store risk — deferred to Hugo).
(2) telemetry recorded 0 invocations in the 24h the indexer was down (writes
fail silently). (3) book PnL = recorded closes only (7 rows post-node-38/40);
the pre-fix 1,085-trade history has no per-trade pnlUsd.
**rollback** — revert the branch merge; `railway variables --set
PONDER_RPC_URL_3=` (empty) to drop the RPC fallback.

## ▲ node 40 · backfilled 5 lost closes + widened book to 6×$40

**when** — 2026-07-24
**what** — (a) BACKFILL: ran `/app/backfill.mjs` inside the worker container —
reconstructed the post-revival closed positions from HL fills and inserted 7
rows (the 5 close events split across partial fills) into pooter.trade_decisions,
idempotent (id=`backfill:<coin>:<openMs>`, ON CONFLICT DO NOTHING). Total
realized backfilled **-$5.8418** (matches HL exactly): TAO -4.14/-0.08, BTC
+1.43, ZEC +2.43, ETH -2.77, HYPE -0.84/-1.87. /markets realized P&L now
reflects real activity instead of the stale pre-April +$3.39. (No April→July
gap to fill — the worker was dead then, no trades.) (b) SIZING: set worker env
`TRADER_MAX_OPEN_POSITIONS=6`, `TRADER_MAX_POSITION_USD=40`,
`TRADER_MAX_PORTFOLIO_USD=240` via `railway variables --set` (redeploys the
7ec56f0 fix image + new caps). ~$80 margin at 3x on the ~$154 account. Lets
equities/silver (xyz dex, already in the watchlist + signal fires) into the
book as slots free.
**why** — user: "both good to go let it rip." Backfill so the dashboard tells
the truth; wider book so HIP-3 markets can actually take positions.
**where** — DB write via container; worker env. NOTE: current open exposure
(~$343 notional across 4 positions from the old 4/100/400 sizing) EXCEEDS the
new $240 portfolio cap, so no NEW opens until existing crypto closes below 240
— that first new open is also what verifies the recording fix end-to-end.
**rollback** — env back to 4/100/400 (or 2/150/600 defaults); delete backfill
rows via `DELETE FROM pooter.trade_decisions WHERE id LIKE 'backfill:%'`.

## ▲ node 39 · REAL root cause of the recording gap — BigInt in entry_rationale

**when** — 2026-07-24
**what** — the recording bug was never the close path (node 37/38 fixed that
but it was only half the story). Reconcile (run inside the worker container via
`railway ssh`) showed **0 open rows AND 0 closed rows since 23 Apr** — writes
stopped entirely. Ruled out (with live-DB tests): DB unreachable (reads + a
manual insert both work), schema drift (27 cols correct), wallet mismatch
(single wallet, since_may=0), missing code, indexer-routed writes (it's a
direct `sql` insert; the indexer app being down is separate telemetry). Then
reproduced the actual throw in-container: a **BigInt inside `entry_rationale`**
→ `sql.json` → `TypeError: Do not know how to serialize a BigInt`, thrown
inside `createTradeDecision`, swallowed by the caller's try/catch → no row,
every open. (A red herring en route: NaN in the integer `leverage` col also
throws 22P02, but the code can't actually produce NaN leverage — numberFromEnv
is guarded — so that wasn't it.) FIX (`web/src/lib/db/trade-decisions.ts`):
`createTradeDecision` now sanitizes at the DB boundary — `dbInt`/`dbNum` coerce
non-finite→null (leverage rounded), and `dbJson` serializes BigInt→string and
non-finite→null, never throwing. Verified the fixed path inserts cleanly
against the live DB (BigInt stored as string).
**why** — user asked to actually run the reconcile; it exposed that the fix so
far was insufficient (open write, not close, was the failure point).
**where** — trade-decisions.ts (createTradeDecision). Committed on `dev`; to be
deployed to the worker. NOT backfilled: the ~months of missing rows +
the 5 recent closes (reconcile lists them) still need a one-time backfill.
NOTE the exact BigInt field isn't whaleNetExposure (typed number) — it's
another rationale/deliberation value; the fix covers any BigInt regardless.
**rollback** — revert the commit; the insert reverts to throwing on BigInt.

## ▲ node 38 · close-recording fix DEPLOYED to prod worker (surgical patch over uncommitted HIP-3)

**when** — 2026-07-24 ~19:32 UTC
**what** — shipped node-37's trader close-recording + fee fix to the live
`pooter-agent-worker` (pooter-indexer/production, service dc970b4f) via
`railway up` from the clone `~/Downloads/morality-network-latest/web`.
DISCOVERY: that clone's "uncommitted patch" is not just the .js boot fix — it
is the ENTIRE HIP-3 builder-dex impl (config/hyperliquid/types.ts, 397 lines)
living ONLY as uncommitted edits on a stale main. A checkout/merge would have
wiped live prod code. So shipped my fix as a SURGICAL `git apply` of a 5-file
delta (trade-decisions/engine/scout/scalper/metrics-v2 + reconcile script),
disjoint from the 6 HIP-3/boot files → they stayed untouched. Verified boot-tsc
(`worker:build`) with HIP-3 + delta together before deploy; removed macOS
node_modules pre-upload.
**why** — make the close-recording fix actually run (node 37 was dev-only /
not live; the worker has NO GitHub integration, deploys manually).
**verified** — fresh boot: `worker:build` tsc clean, `Starting Container`,
`[Worker] starting {tasks:[trader,swarm]}`, `[signals] using postgres: 5
signals`. Zero downtime (old image traded through the build).
**where** — clone web/ subdir; branch `dev` @ 01e040b is the committed source.
TECH DEBT: the HIP-3 code must be committed to the repo — right now a stray
`git checkout` in the Downloads clone erases prod HIP-3.
**rollback** — redeploy the prior image from the Railway dashboard, or
`git apply -R` the delta in the clone and `railway up` again.

## ▲ node 37 · trader close-recording fix + real fee rate (dev, ledger-free branch)

**when** — 2026-07-24
**what** — three commits on `dev` (6fc3ca2, 8834b47, 6f9ee9f). (a) FIX: since
the pooter:v5 rearm, closes executed on HL stopped recording in
pooter.trade_decisions — `mirrorCloseToPg` (engine) + scalper/scout mirrors
were fire-and-forget and `UPDATE … WHERE cloid=X AND closed_at IS NULL`
matched nothing, threw nothing, logged nothing, never fell back. Now: close
writers return rows-affected; shared `recordTradeDecisionClose()` (cloid →
wallet+symbol+openedAt fallback); engine AWAITS the mirror; all three agents
LOG LOUDLY on a 0-row close. (b) FIX: /markets fee display 0.00035→0.0009
round-trip (observed 0.045%/side on real fills); engine hurdle 0.0007 flagged
as low. (c) reconcile-hl-fills.mjs (read-only HL↔PG diff).
**why** — user: /markets showed no closes since April while HL had 5 real
closes 7/21–7/23 (net −$5.84); dashboard realized stale at +$3.39 (pre-April
only). Proven from public HL fills. Kelly reads the Redis book (not PG) so its
sizing was NOT starved — the bug blinded the dashboard, not the brain.
**where** — web/src/lib/db/trade-decisions.ts, lib/trading/{engine,scout,
scalper}.ts, app/api/trading/metrics-v2/route.ts, web/scripts/reconcile-hl-fills.mjs.
Split OFF the ledger clearance-gate work (parked on branch
`feat/claim-ledger-clearance`, needs migrations 006/007 before it can ship) so
the trader fixes deploy without it. NOT backfilled: the 5 historical closes —
run reconcile script + a one-time close of orphaned rows.
**rollback** — revert the three commits; all additive, no migration.

## ▲ node 36 · 4 position slots + news→market mapping for equities & silver

**when** — 2026-07-20 ~night local
**what** — (a) env on worker: `TRADER_MAX_OPEN_POSITIONS=4`,
`TRADER_MAX_POSITION_USD=100`, `TRADER_MAX_PORTFOLIO_USD=400` — more
slots, smaller size, ~$133 total margin on the $153 account.
(b) `f286882`: news extraction emits engine-exact xyz symbols
(TSLA/NVDA/AAPL/MSTR/COIN/SILVER); killed dead GOLD/SILVER symbol
outputs in signals.ts aggregation (gold→PAXG, silver→xyz:SILVER — silver
news had been proxied to gold since before HIP-3); equity aliases added;
specific-equity patterns before the SPX catch-all. Port also upgraded
the worker's older swarm-signals (macro relay patterns + contradiction
threshold 3→5). Deploy 7a57e740 SUCCESS.
**verified live** — minutes after deploy: `composite xyz:SILVER: long
conf=0.90` (engine evaluating real silver on a 14-year-high tape) and a
third position opened at the NEW sizing: BTC long $100 @ 3x. Book: TAO
short $150, DOGE short $135, BTC long $100 — 3/4 slots, $385 deployed.
**where** — web/src/lib/trading/{signals,swarm-signals}.ts + worker env.
Wart: market-signals OI fetch doesn't know builder-dex symbols
("No OI data for xyz:SILVER") — graceful, OI signal just absent there.
**rollback** — env back to 2/150/300; revert `f286882` and redeploy
worker from the clone's web/ subdir.

## ▲ node 35 · indexer revived after 10 days down — telemetry bus flowing again

**when** — 2026-07-20 ~late evening local
**what** — deployed the `indexer/` Ponder app (repo root) to the
`pooter-indexer / pooter-indexer` service via `railway up` from the
**indexer/ subdir** — first SUCCESS since Jul 10 (deploy 4665b58b).
Root cause of the Jul-10 deaths: builds ran against the WRONG directory
(web deps compiling on Node 18 → npm ci exit 1). Correct context =
indexer/ alone; env (DATABASE_URL, PONDER_RPC_URL_*, contract addrs,
INDEXER_WORKER_SECRET) was intact on the service the whole time.
**why** — user asked why /bots Pipeline Health showed everything HUNG.
The pipeline was fine (trades placed same day); the telemetry courier was
dead. One dead service = five symptoms: health board blind, dev
.pooter.world metrics hard-error, worker trader-state persist 404,
worker swarm/latest 404, editorial-archive remote reads failing.
**verified** — /api/v1/health 200; worker logs flipped to "trader
snapshot persisted { openPositions: 2 }"; dev.pooter.world metrics
serves the WORKER's real state (dryRun:false); console event bus
flowing (emerging-event 32, trader-cycle-complete 4, swarm-snapshot 2
per 15m). Follow-up commit `77d4d49`: spectator sanitizers now also
redact readiness.account (the worker-state path exposed the trader
address there).
**warts left** — Ponder historical sync needs an archive-capable RPC
(publicnode rejects old eth_getLogs; ~37m backfill est. when healthy);
composite/mapping health boxes stay amber until a position slot frees
(evaluation skipped at 2/2 open). Anonymous /bots shows UNKNOWN — the
console API is operator-gated by design.
**rollback** — none needed; to take the indexer down again, remove the
service's active deployment. Deploy procedure: `railway link -p
pooter-indexer -s pooter-indexer` from the repo's indexer/ dir, then
`railway up`.

## ▲ node 34 · /pipe rendering error — first public open positions crashed the page

**when** — 2026-07-20 ~evening local
**what** — `7a58c41` + `a53c657` (dev+main): three defensive fixes on /pipe.
Root cause: `PositionEntry` was written for raw HL assetPosition rows
(`coin`/`szi`/`leverage.value`) but /api/trading/metrics serves engine
report rows (`{position:{...}, unrealizedPnlUsd}`). Until node 30 the
public payload NEVER contained open rows, so the component never rendered
— the moment the rearmed trader opened TAO+DOGE (node 32), every /pipe
visitor crashed on `position.leverage.value` of undefined. Also hardened:
metrics parsing no longer accepts `{error}` payloads as reports
(`payload.performance ?? payload` trap), `totals` reads optional-chained,
undefined feed sources filtered before NewsGlobe's toLowerCase.
**why** — user reported RENDERING ERROR on /pipe. Verified fixed on prod:
Active Positions renders "DOGE SHORT 3X / TAO SHORT 3X" anonymously.
**where** — web/src/app/pipe/page.tsx, web/src/components/pipe/NewsGlobe.tsx.
Known remaining cosmetic lie: header still says "DRY RUN / Account $0.00"
because the web process reads its own inert trader config + throwaway
wallet (documented pre-existing issue, not a crash).
**rollback** — revert both commits; the crash returns whenever open
positions exist publicly.

## ▲ node 33 · HIP-3 builder-dex support — equities, gold, silver tradeable

**when** — 2026-07-20 ~evening local
**what** — `42b532b` (dev+main): the trading engine can now address HL's
builder-deployed perp dexs (HIP-3). Markets named `dex:TICKER` (lowercase
case-significant prefix), asset ids `100000 + dexIndex*10000 + i`, per-dex
meta merged into the market map, case-preserving candles/fills,
isolated-margin support, per-dex clearinghouse merged into positions +
account value, and automatic USDC `sendAsset` into the builder dex's own
collateral ledger before entries. Env: `HYPERLIQUID_BUILDER_DEXES=xyz`;
watchlist now 17 markets incl. xyz:TSLA, xyz:NVDA, xyz:AAPL, xyz:GOLD,
xyz:SILVER. Ported to the worker clone and deployed (14ad4e44, SUCCESS).
Smoke test `web/scripts/smoke-builder-dex.mjs` verified live: 264 markets,
TSLA marketId 110001, real prices, technical signal computes on equities
(TSLA below red cloud at ship time).
**why** — user: "def wana do this" — wants shares + silver. Main dex has
neither; the xyz builder dex has 87 markets including both.
**where** — web/src/lib/trading/{hyperliquid,config,types}.ts. Worker
deployed from the clone's web/ subdir (node 31 procedure). NOTE: live
composite evaluation of the new markets starts when a position slot frees
(2/2 full at deploy). The one path only a real trade proves is the
sendAsset margin hop — schema-verified, logs loudly.
**rollback** — unset `HYPERLIQUID_BUILDER_DEXES` (prefixed watchlist
entries then resolve to no market and are skipped); or revert `42b532b`
and redeploy.

## ▲ node 32 · strategy widened — both directions, 12-market universe, first trade

**when** — 2026-07-20 ~evening local
**what** — env-only on `pooter-agent-worker`: `TRADER_DIRECTION_MODE=both`
(user: "sophisticated strategy"; shorts re-enabled under the node-31 tight
gates — 0.75 confidence, 2-signal agreement, ichimoku-forward), and explicit
`HYPERLIQUID_WATCH_MARKETS=BTC,ETH,SOL,ZEC,PAXG,SPX,HYPE,XRP,DOGE,LINK,AVAX,TAO`
— adds gold (PAXG) and the S&P 500 index perp (SPX) alongside crypto.
NOTE: `TRADER_WATCH_MARKETS` is dead config the engine ignores; the real
var is `HYPERLIQUID_WATCH_MARKETS`. Individual equities (TSLA/NVDA/…) and
silver exist only on HL's `xyz` builder dex (87 markets) which the deployed
engine cannot address — future feature.
**why** — user asked for a sophisticated multi-asset strategy ("shares,
silver, btc, zcash"). Archived-book data corrected the "last 4 were shorts
and won" recollection (last 4 were longs, 3 won) but trend-aligned
both-ways beats a blanket direction ban under the new gates.
**where** — Railway env, worker redeployed (deploy 22f6b59d). Minutes after
binding: first live trade of the new era — SHORT TAO $150 notional 3x,
composite 1.00, cold quarter-Kelly, entry $194.85. Verified on HL
clearinghouseState. Also verified: /markets spectator mode live on prod for
anonymous users — Closed Positions (1078) render from Postgres via
metrics-v2, wallet fields redacted.
**rollback** — `TRADER_DIRECTION_MODE=long-only` to re-restrict; kill
switch stays `TRADER_DRY_RUN=true` (needs the web/-subdir deploy path,
node 31).

## ▲ node 31 · trader rearmed — long-only probation, fresh book, ichimoku-forward

**when** — 2026-07-20 ~afternoon local
**what** — env-only change on `pooter-indexer / pooter-agent-worker` (no code
deploy; stale-clone `technical.ts` already identical to repo — Ichimoku was
already implemented at 20% of the technical vote). Set:
`TRADER_DIRECTION_MODE=long-only`,
`TRADER_POSITION_STORE_PATH=/tmp/pooter-trader-v5.json` (fresh Kelly book —
old 94-trade history archived untouched at Redis `pooter:v4`),
`SIGNAL_WEIGHT_TECHNICAL=0.40` (ichimoku-forward tilt, weights self-normalize),
caps: position $150 / portfolio $300 / 2 open / 1 entry-per-cycle / 5x max
leverage, gates: confidence 0.75 (was 0.6), agreement 2 (was 1), breaker 3
losses (was 10). Prod web `morality-network` got the matching
`TRADER_POSITION_STORE_PATH=v5` so /markets displays the new book.
Worker redeployed (same image) so env bound.
**why** — Kelly was correctly refusing to size on the old negative-edge book
(94 closed, ~41% win, last close 2026-06-09) — 0.7-weighted history kept
rawKelly < 0 forever. Fresh book → cold-start Kelly (winProb = composite
confidence, quarter-Kelly, ~$150 notional at 3x on the $154 account).
Account was flat on HL (verified) so the store move orphaned nothing.
**where** — Railway env only, both services. Trader wallet
`0x38501DEB0984E651fE5275359904C76e6F7f764d`, account value $153.95 at arm
time. Known wart: worker's trader-state persist to indexer 404s
("Application not found", non-fatal) — same dead INDEXER_BACKEND_URL as
dev.pooter.world's metrics route.
**rollback** — kill switch: `railway variables --set 'TRADER_DRY_RUN=true'`
linked to pooter-agent-worker. Old book: set both
`TRADER_POSITION_STORE_PATH` back to `/tmp/pooter-trader-v4.json`.

## ▲ node 30 · trading terminal spectator mode

**when** — 2026-07-20 ~afternoon local
**what** — `67338d4` (dev): /markets terminal open + closed position tables
now render for everyone. `sanitizePerformance` in
`web/src/app/api/trading/metrics/route.ts` no longer strips `open` rows or
cripples `closed` rows — full position telemetry is public. Still gated:
account address, funding address, readiness balances (operator/holder
only), and chat + trade execution (unchanged, MO-holder/operator).
**why** — user wants the trading terminal viewable to everyone. Position
rows contain no account identifiers (tx hashes are onchain anyway), so
spectator mode is safe; the wallet-identifying fields stay redacted.
**where** — `web/src/app/api/trading/metrics/route.ts`,
`web/src/components/markets/AgentMarketDashboard.tsx`. Via dev gate →
dev.pooter.world, then main.
**rollback** — revert `67338d4`; the old sanitizer stripped open/closed
detail for non-holders.

## ▲ node 29 · /ledger nav — card grid instead of buried text links

**when** — 2026-07-11 ~18:35 local
**what** — `f006abe`: replaced the three small underlined text links under
the /ledger intro (added in node 28) with a three-card grid — This Week's
Claims / Manifesto Commitments / Who Funds the Parties — one click each
from the hub page.
**why** — user asked "how do I get to that via clicking?" — the text links
were too easy to miss. Rather than invent a new top-nav dropdown, matched
the pattern the codebase already settled on: Header.tsx has comments
("CoopDropdown removed — Co-op is now a full page") documenting that a
hover dropdown was tried for /coop and dropped in favor of a visible card
grid on the hub page itself. Same fix here, no new precedent.
**where** — web/src/app/ledger/page.tsx only. Top nav unchanged (still one
"Ledger" link). Verified in the browser preview, light + dark mode.
**rollback** — revert the commit; the three text links still work as a
fallback pattern if reverted.

## ▲ node 28 · money map v1 — member interests + Who Funds the Parties

**when** — 2026-07-11 ~12:15–17:20 local (~18:15–23:20 UTC)
**what** — Two more parallel agents (this time Sonnet, orchestrated from the
main Fable session) on the funding scaffold from node 27. `90a3c7f` member
interests: every /ledger/member/[id] page gains a "Register of Members'
Financial Interests" section, keyed by the SAME canonical Parliament id the
page already uses — zero cross-registry name matching. Smoke-tested live
against Starmer (4514): gift entries with a stated donor (Arsenal tickets)
become edges, employment payments with no stated counterparty correctly
stay excluded. `cac3387` /ledger/funding ("Who Funds the Parties"):
trailing-12-month per-party donation totals + recent donations straight
from the EC register, every row linking its ECRef document page (1993
donations in-window live-verified: e.g. JCB->Conservatives £5,000,
Scottish Parliament->Labour £56,216). Deliberately NO party-to-MP linkage
— that needs inference the spec bans without a verified join. Linked from
/ledger. Integration verified on prod against a member WITH claims
(Cleverly, 4366 — first pick, Starmer 4514, has zero ledger claims so
notFound() correctly fired; not a bug, wrong test subject).
**where** — web/src/lib/funding/{member-profile,party-donations}.ts,
member page, new /ledger/funding page, /ledger subnav.
**rollback** — revert both commits; no schema/env changes.

## ▲ node 27 · parallel agent batch — manual verdicts, money-map scaffold, LibDem, solicitor PDF

**when** — 2026-07-11 ~11:15–12:00 local (~17:15–18:00 UTC)
**what** — Four agents run concurrently with strict file-ownership
partitions, integrated + shipped as `da6540c..96b0386` (one dev→main pass;
146 tests, only the known pre-existing agent-bus failure). (1) `96b0386`
human-proposed resolutions: operators propose verdicts on ANY claim from
/ledger/review with a validated document chain; same queue, same DB gate —
unlocks policy-outcome/spending topics the agent can't resolve; the
realistic path to the first n≥20 score. (2) `3e453d3` funding money-map
scaffold: EC donations search API + Register of Members' Financial
Interests API both live-verified unauthenticated; typed fetchers in
web/src/lib/funding/; both registries supply Companies House numbers as
join keys → no-inferred-edges holds structurally. Probe log + v1 model in
docs/FUNDING_MAP_NOTES.md. Companies House needs a free key (enrichment).
(3) `da6540c` LibDem 2024 manifesto found on party domain (117pp) —
registry complete at four. (4) Solicitor handoff delivered as 6-page PDF
(~/Downloads/pooter-ledger-solicitor-review.pdf): framework, safeguards,
s.2/s.3/s.4 mapping, the three real specimens (Darling negatives marked
HELD), five questions incl. the deceased-subject precedent question.
**where** — web lib/app + docs; no env or DB changes.
**rollback** — revert the three commits; the PDF is an artifact.

## ▲ node 26 · verdict supply unblocked + front-page strip; anchor key armed

**when** — 2026-07-11 ~08:00–10:20 local (~14:00–16:20 UTC)
**what** — (1) LEDGER_ANCHOR_PRIVATE_KEY set on prod via CLI with output
suppressed (key never in transcript; verified by deriving the address from
the Railway env — matches operator 0xd634…2933). First onchain anchor fires
at the next 06:10 UTC cron. (2) `c980a4f` — overdue predictions resolve:
predictive claims past their stated due date (or >5y old with none) are now
resolvable; previously the 2010 Budget promises could NEVER resolve. ONS
fetcher reads quarterly/annual observations (GDP is quarterly); evidence
carries annual history from 2009; registry + GDP QoQ (IHYQ/QNA). KAC3
earnings series failed verification — left out. (3) `ecc2a1d` — front-page
Claim Ledger strip (live counts, one query). (4) Resolve pass over the
widened backlog: 41 scanned (was 6), 2 proposed — BOTH 'false' against
Darling's 2010 Budget forecasts (inflation, debt path) vs ONS annual
outturns. These are the FIRST NEGATIVE verdicts: HELD in queue pending the
media-solicitor response per spec §Legal guardrails. Note: Darling d. 2023;
defamation of the deceased isn't actionable in England — lowest-risk
precedent available. (5) Holders email drafted to
~/Downloads/pooter-holders-email-claim-ledger.md.
**where** — Railway env, web lib (resolve/ons/db), LedgerStrip + page.tsx.
**rollback** — revert the two commits; unset the env vars to stop anchoring.

## ▲ node 25 · manifesto backfill live + reviewer-curated evidence (OBR lane)

**when** — 2026-07-11 ~07:30–07:45 local (~13:30–13:45 UTC)
**what** — Two commits `91932d2..284d4c1` through dev → main. (1) Manifesto
backfill: unpdf PDF ingest (page-tracked, claims deep-link to #page=N),
passages run through the unchanged extraction/validation pipeline, claims
attribute to the PARTY (member_id null), commitments extract as predictive
with the parliament as horizon. Registry: Labour/Conservative/Green 2024
(LibDem URL rotted — re-point later). Daily 17:30 UTC cron, one per run,
self-exhausting. Browse: /ledger/manifestos + per-manifesto pages. First
ingest: 81 claims from Labour 2024 ("40,000 more appointments each week",
GB Energy, etc.), persisted + verified rendering. (2) Reviewer-curated
evidence on approval: the review API accepts validated extra evidence
(new 'obr' kind; https + bounded excerpt) APPENDED to the agent's chain —
the spec's human-curated lane for OBR evaluation reports, judgments,
inquiries. No hand-entered data tables anywhere. Cost note: AI budgets cap
direct spend at $0.20/day total; hub routing carries the rest; manifesto
one-off ≈ $2-5. Real cost levers are dev env (unpaused today, was
cost-paused in node 17) + radiant-liberation (audit chip filed).
**where** — web lib/app (sources/manifestos.ts, cron, pages, review API),
crons.yml, package.json (+unpdf).
**rollback** — revert both commits; claims rows are data (delete by
debate_ext_id LIKE 'manifesto-%' if ever needed).

## ▲ node 24 · LedgerAnchor deployed to Base + pw icons + first verdict public

**when** — 2026-07-11 ~07:05–07:20 local (~13:05–13:20 UTC)
**what** — (1) Hugo published the first verdict from /ledger/review
(Cleverly voting-record claim → Resolved true, reviewer stamped). It now
displays on /ledger and /ledger/member/4366 with the division-2401 evidence
chain. (2) LedgerAnchor deployed to Base mainnet:
`0x1A55c83fb85D5d5Ab9415b016a47A56C0a54B99d` (non-upgradeable — immutability
IS the feature; operator-only, holds no funds). Fresh operator key
`0xd634…2933` generated to `~/.pooter-ledger-anchor.key` (chmod 600, never
displayed) and funded 0.002 ETH from the deployer (~2 years of daily txs);
deploy + funding via forge scripts reading env, no keys on argv. Anchor cron
now sends unanchored roots onchain (oldest first, tx_hash written back) —
ACTIVATES when Hugo pastes the key into Railway as
LEDGER_ANCHOR_PRIVATE_KEY (LEDGER_ANCHOR_ADDRESS already set). (3) pw mark
extended to favicon.ico + 192/512 PWA icons (same UnifrakturCook render;
mascot SVG untouched). (4) Verdict template is with Hugo to send to a media
solicitor.
**where** — Base mainnet, contracts/script + broadcast records, web icons,
anchor cron, prod Railway env, CLAUDE.md key-contracts list.
**rollback** — contract is immutable; to abandon it just stop anchoring
(delete the env vars). Icons: previous PNGs in git history.

## ▲ node 23 · Phase C live + pw masthead — the time machine starts

**when** — 2026-07-10 ~20:30–21:05 local (2026-07-11 ~02:30–03:05 UTC)
**what** — Eight commits `8c9940d..4e3ef9a` through dev → main. (1) Tier 2
backfill: context generalized (pmqs|budget), /api/cron/ledger-backfill
ingests one "Financial Statement" sitting per daily run oldest-first,
self-exhausting over the 20-speech 2010→now corpus; ONS registry gains PSNB
(J5II) + net debt %GDP (HF6X). First live run exposed and fixed two bugs
(4e3ef9a): 51k-char single-contribution speeches now split at sentence
boundaries (verbatim guard still checks the full original), and ingest
attempts are recorded in ledger_ingested_debates (migration 005) so
zero-claim sittings don't retry forever. Re-run: 106 claims from Darling's
2010-03-24 Budget, persisted. (2) /ledger/member/[id] entity pages with the
n≥20 score gate (score withheld, progress shown; checkability rate always
public). (3) Daily Merkle batches (migration 004, lib/ledger/merkle.ts,
06:10 UTC cron) + contracts/src/LedgerAnchor.sol (minimal, non-upgradeable,
compiles; NOT deployed — onchain anchoring awaits deploy + env). (4) Right
of reply: /ledger/dispute form → rate-limited POST, operator moderation via
PUT /api/ledger/dispute, answered disputes display inline. (5) Masthead:
molecule logo sunset, blackletter "pw" on a paper square (inverse-WaPo),
Header.tsx only — PWA icons untouched. Crons: daily backfill 16:30 UTC,
daily anchor 06:10 UTC.
**why** — Phase C per spec: the archive compounds (whoever has 3 years of
scores owns the dataset), scores stay honest (n≥20), tamper evidence
accumulates offchain until the anchor contract deploys, and right-of-reply
is the legal + product loop.
**where** — indexer Postgres (migrations 004+005, additive), web lib/app,
contracts/src, crons.yml, Header.tsx.
**rollback** — revert the eight commits; DROP the two new tables. The
retired /hcp-logo.png asset stays in public/.

## ▲ node 22 · Claim Ledger Phase B — resolution + human review gate, live

**when** — 2026-07-10 ~19:50–20:15 local (2026-07-11 ~01:50–02:15 UTC)
**what** — Five commits `fd02f0a..0820e87` through dev → main, all services
green. Migration 003 applied (ledger_resolutions with the review gate AS A
DB CONSTRAINT — false/partial cannot publish without reviewed_by; evidence
required for any published verdict except unresolved; ledger_disputes for
right-of-reply). Resolution agent (lib/ledger/resolve.ts + sources/): model
chooses among server-fetched records only (Commons divisions incl.
per-member votes; hand-verified ONS series registry), evidence assembled
server-side, unknown citations void the proposal, <0.6 confidence dropped.
Review queue /ledger/review (operator-gated) — the ONLY publication path.
Verdict chips + evidence chains on /ledger. Wednesday 15:00 UTC resolve
cron. docs/LEDGER_VERDICT_TEMPLATE.md ready for the media solicitor.
Fixed in the process (0820e87): postgres-js returns DATE columns as Date
objects — String().slice(0,10) gave "Thu Jul 08" and crashed the resolver;
isoDateOnly() normalizer + regression test. First live pass: 6 resolvable
claims scanned, 1 verdict proposed (Cleverly voting-record claim vs
division 2401), 0 published — awaiting human review, as designed.
**why** — Phase B per spec: verdicts only via document chains + human
sign-off. Solicitor template review should happen before the first
false/partial verdict is approved.
**where** — indexer Postgres (additive DDL), web lib/app, crons.yml.
**rollback** — revert the five commits; migration is additive
(DROP TABLE pooter.ledger_resolutions, ledger_disputes). Unpublishing a
verdict = UPDATE status back to 'proposed'/'rejected'.

## ▲ node 21 · ledger durability: DB + Wednesday cron + nav; worker deploy fixed

**when** — 2026-07-10 ~18:40–18:58 local (2026-07-11 ~00:40–00:58 UTC)
**what** — (1) migration 002 applied to the indexer Postgres via
`railway run node web/scripts/migrate.js` (link verified: faithful-purpose /
production / morality-network; 001 skipped as already recorded). (2) One
manual authorized hit of /api/cron/ledger-pmqs → 43 claims persisted to
pooter.ledger_claims (verified by direct count; 8 distinct member_ids).
(3) `41b3148` — Wednesday 14:00 UTC slot added to .github/workflows/crons.yml
(existing CRON_SECRET GitHub secret; idempotent endpoint) + "Ledger" nav link
after Governance. (4) `c57e706` — fix(worker): two more extensionless dynamic
imports in web/src/lib/trading/signals.ts (TS2835, same class as node 4's
a9c6297) were failing disciplined-serenity's worker:build on every deploy —
the worker had been riding its last good image. All four services green on
c57e706; dev + prod verified.
**why** — without the DB the page re-extracted live every 6h cache expiry and
claim counts drifted between runs; the cron + table make the record stable
and auditable. Worker fix unblocks all future deploys from main.
**where** — indexer Postgres (pooter schema, additive DDL only), GitHub
workflows, Header nav, signals.ts. NOTE: prod may serve the pre-migration
44-claim live snapshot until ~06:35 UTC — Railway's build cache preserves
.next/cache across deploys, so the old unstable_cache entry survives until
its 6h revalidate; it then flips to the DB-backed 43.
**rollback** — migration: `DROP TABLE pooter.ledger_claims` (additive, no
other tables touch it). Cron: remove the two crons.yml lines. Nav: remove
one line in Header.tsx. Worker fix: don't revert — the pre-fix state can't
build.

## ▲ node 20 · Claim Ledger + node-18 work promoted to prod

**when** — 2026-07-10 ~18:37 UTC
**what** — `feat/claim-ledger` fast-forwarded into `dev` (a4f003f→1601782),
validated on dev.pooter.world, then `main` fast-forwarded from `dev`
(36b138e→1601782). Prod auto-deployed via GitHub integration; all four
Railway services green. NOTE: main had never been fast-forwarded for node 18,
so this promotion also carried the rebrand + UK governance + ZK plumbing
commits into main — prod runtime already had them (manual deploy), git now
matches. Verified on pooter.world: /ledger 200 serving 44 claims from the
8 Jul 2026 PMQs (claude-sonnet-4-6 via Agent Hub), zero motive-vocabulary
violations, every claim deep-linked to Hansard; homepage + /proposals healthy.
**why** — Phase A dev gate passed: live extraction on dev produced verbatim,
sourced, verdict-free claims. No libel surface; ship and let the archive
compound.
**where** — GitHub `dev` + `main`; Railway earnest-love + faithful-purpose
(auto-deploys). No env or DB changes — migration 002 NOT yet applied, so
prod serves live-extracted (cache-refreshed 6h) claims until the cron +
DATABASE_URL land. Discovered: faithful-purpose service `radiant-liberation`
auto-builds from `dev` pushes (untracked in project map; audit chip filed).
**rollback** — `git revert` the seven ledger commits on a branch → dev → main;
or point main back to 36b138e is NOT an option (never force push). Page-level
kill: delete web/src/app/ledger + api routes in a revert commit.

## ▲ node 19 · Claim Ledger Phase A — PMQs vertical slice

**when** — 2026-07-10 ~18:20 UTC
**what** — Six commits on `feat/claim-ledger` (off `dev`, NOT yet merged):
`2077a8d` — docs/CLAIM_LEDGER_SPEC.md v0.1 committed as source of truth.
`cd3faa5` — lib/ledger Hansard client: finds "Engagements" sittings, segments
debate text into attributed contributions with hansard.parliament.uk deep
links. `982c43e` — extraction agent + `claimLedgerExtraction` AI task
(premium provider order): verbatim-substring guard (fabricated quotes are
dropped, never repaired) + motive-vocabulary guard (never "lie"). `b479b78` —
golden set hand-labeled from the real 8 Jul 2026 PMQs + 27 unit tests + live
benchmark (RUN_LEDGER_BENCHMARK=1); first run via local Agent Hub / Groq
llama-3.3-70b: 100% recall, 78% precision, invariants clean. `26563ac` —
pooter.ledger_claims migration (002), idempotent /api/cron/ledger-pmqs,
/api/ledger/claims read API; works with or without DATABASE_URL. `70c04cc` —
/ledger page: "This Week's Checkable Claims", sworn style, zero verdicts.
**why** — Phase A per spec: unresolved claims only = immediate content, zero
libel surface. UK first, PMQs slice, Tier 2 backfill is the launch strategy.
**where** — web/src/lib/ledger/*, web/src/lib/db/ledger-claims.ts,
web/migrations/002, web/src/app/ledger + api routes, ai-models.ts (new task),
vitest.config.ts (new, with server-only stub). lib/claim-extract.ts (newsroom
headline normalization) deliberately untouched.
**rollback** — branch not merged; delete `feat/claim-ledger`. Migration 002 is
additive (one table). Known quirk: hub-routed extractions stamp provider
"ollama" (pre-existing ai-provider labeling; background task filed).

## ▲ node 18 · insurgent rebrand + live UK governance + ZK voting plumbing

**when** — 2026-07-10 ~09:15 UTC
**what** — Three commits on `feat/uk-governance` → prod:
`dad1447` — full palette rebrand: black ink / warm newsprint / union red
(#c8102e), Archivo Black headlines, dark theme as punk inversion. Kills the
navy+teal "healthcare" look. `e8cdafc` — Phase 0 of the governance plan:
live UK petitions + bills in /proposals with signature progress bars, stage
labels, durable by-ID permalinks, momentum ranking; fixed the "everything says
ENDED" bug (stale actives with expired endTime now demote; UK civic sources
lead the live tier). `ec57b4c` — Phase 2A plumbing: MembershipRegistry.sol +
PrivateBallot.sol (compile clean, NOT deployed) + circuits/vote/vote.circom —
anonymous member voting scaffold (Semaphore-style, reuses the Groth16 stack).
**why** — the political-party push: pooter as a UK-governance engagement PWA
(stealth mode — party framing not public yet). User chose "insurgent
broadsheet" direction + Phase 0 & 2A-plumbing scope.
**where** — web tokens/layout, web/src/lib/governance.ts + proposals UI,
contracts/src, circuits/vote. PWA manifest colors synced.
**rollback** — revert the three commits individually; contracts/circuit are
inert until a proving setup + deploy exist.

---

## ▲ node 17 · cost cuts — duplicate agent stopped, dev re-paused

**when** — 2026-07-10 ~08:10 UTC
**what** — (1) Stopped `radiant-liberation` (faithful-purpose/production): it was a
SECOND copy of the pooter1 agent, deployed 2026-05-25, error-looping on
nextCommentId — the working pooter1 lives in pooter-indexer (running since
March, actively commenting onchain). Duplicate = wasted memory + double-post
risk. (2) Re-paused earnest-love/dev/morality-network after the staging gate was
used — restores the 2026-06-23 cost pause; any push to `dev` redeploys it
automatically. Prod verified 200 after both.
**why** — user asked for drastic cost reduction; these two were safe unilateral
cuts (~$20–25/mo). Bigger levers (nouns stack ~$45–50/mo, Netlify Pro $19/mo)
left as user decisions.
**where** — Railway `railway down` on faithful-purpose/radiant-liberation and
earnest-love(dev)/morality-network. No code changes.
**rollback** — push to `dev` (revives dev web); redeploy radiant-liberation from
its Railway dashboard if the second pooter1 was intentional (it was broken, so
probably don't).

---

## ▲ node 16 · brand pass — blackletter wordmark + brutalist edges

**when** — 2026-07-10 ~07:40 UTC
**what** — commit `f7c06c8` on `feat/uk-governance` → `dev`. Header wordmark set in
UnifrakturCook blackletter (promotes the drop-cap letterform to the brand mark);
masthead squared off (rounded-lg dropped) with a 4px teal base rule and subtle
SVG-turbulence newsprint grain; sitewide teal-on-navy ::selection; Connect button
and hero rules squared. Also fixed: active nav link was var(--ink) on navy —
invisible in light theme — now white with teal underline.
**why** — pre-party-launch "edgier/cooler" brand direction, building on the liked
blackletter drop-cap motif.
**where** — web/src/components/layout/Header.tsx, Masthead.tsx, app/globals.css
**rollback** — `git revert f7c06c8`

---

## ▲ node 15 · CORRECTION to node 14 — indexer taken back DOWN

**when** — 2026-07-10 ~07:45 UTC
**what** — The node-14 indexer "restoration" was reverted (`railway down`). The
rebuild only succeeded after setting `RAILPACK_NODE_VERSION=22` (builder is
Railpack; NIXPACKS_* is ignored; a floating transitive prisma dep now requires
Node ≥20.19). But the deployed snapshot turned out to be the WRONG codebase — a
Next.js web-app image (registers trader/research-swarm/launch-scanner agents),
not the Ponder indexer, likely from a wrong-directory `railway up` (cf. the
2026-05-01 link-state incident). It 404s /api/v1/archive/* anyway, so running it
gave zero benefit with nonzero side-effect risk. Service returned to its
pre-session state: no active deployment.
**why** — restoring the real indexer needs a deliberate deploy of `indexer/`
(Ponder) with schema/data-preservation checks — spun off as its own task.
**where** — Railway pooter-indexer/pooter-indexer. Env vars RAILPACK_NODE_VERSION,
NIXPACKS_NODE_VERSION, NODE_VERSION (=22) left in place for the future deploy.
**rollback** — n/a (service is down, as it was before this session)

---

## ▲ node 14 · infrastructure resurrection — prod, dev, indexer all restored

**when** — 2026-07-10 ~07:15–07:30 UTC
**what** — Full health check found three services dead: prod pooter.world CRASHED
since 2026-06-23 (OOM), dev.pooter.world CRASHED since 2026-05-30, and the
pooter-indexer with NO active deployment since ~2026-05-20 (every archive upsert /
AgentBus persist / trader state persist 404ing "Application not found"). Redeployed
prod (back to 200), redeployed the indexer, and pushed `dev` to trigger an
earnest-love rebuild — confirming dev's GitHub integration is live and tracks `dev`.
Postgres and the trader worker (April-10 image, cycles completing, 0 entries per the
known Kelly deadlock) were fine.
**why** — 17 days of prod downtime discovered during pre-party-launch health check.
**where** — Railway: faithful-purpose/morality-network redeploy, pooter-indexer
redeploy, earnest-love rebuild via git push. No env vars changed.
**rollback** — n/a (redeploys of existing images/config).

---

## ▲ node 13 · durable OOM fix — heap clobber + bounded archive

**when** — 2026-07-10 ~07:20 UTC
**what** — commit `3961229` on `feat/uk-governance` → `dev`. (1) start.mjs was
appending `--max-old-space-size=1024` AFTER platform NODE_OPTIONS, silently
clobbering Railway's 4096 (last flag wins) — env now wins, fallback 2048.
(2) archive.ts prunes the local archive to 5,000 newest items on load and before
every write, and stringifies compactly. (3) checked-in article-archive.json shrunk
16,288 → 5,000 items (23 MB → 6 MB). This pays off the durable fix owed since the
2026-06-23 OOM.
**why** — prod OOM'd at ~1 GB despite the 4096 MB band-aid because the band-aid was
clobbered; the indexer being down made every archive save fall through to the
unbounded local-file path.
**where** — web/scripts/start.mjs, web/src/lib/archive.ts, web/src/data/article-archive.json
**rollback** — `git revert 3961229` (but the pre-fix code OOMs — don't, fix forward)

---

## ▲ node 12 · trader stall diagnosis + base agents audit

**what** — Diagnosed why /pipe shows "Dry Run" and /markets hasn't traded since
2026-05-23; audited the Base smart-wallet branch. No trading logic changed.
**why** — /pipe reads the WEB service's inert config, not the live worker's. The
worker IS live but Kelly correctly refuses a losing strategy (45.9% win, 0.72
win/loss, −$23 over last 1000 HL fills) because 4 of 6 composite signals are dead
in prod (news/whale/whale-intent n/a, market-data zeroed). The edge is the problem,
not the gate. Also surfaced: the worker deploys MANUALLY via `railway up` from a
separate stale clone (~/Downloads/morality-network-latest @ main 940ca4a), not
GitHub — so dev→main does not ship the trader.
**where** — diagnosis only (live Railway env + worker logs + Hyperliquid API).
Artifacts: feat/base-smart-wallets@4d877ef (Safe+Zodiac spend-controls design doc);
fix/worker-version-stamp@0caaf36 (worker git-SHA stamp — INCOMPLETE, does not build).
**rollback** — nothing deployed; trading account untouched. Drop artifacts via
`git branch -D fix/worker-version-stamp` and reset feat/base-smart-wallets to
5c8d540.
**follow-ups** — finish+verify version stamp; reconcile the two clones; worker-truth
dashboard panel; fix dead news/whale feeds (real edge fix) off dev; Base go-live via
fresh clean Railway+GitHub repo then Zodiac Week-1. NOTE: mid-session fabrications
(non-existent "db5c40e" fix; non-existent skill-registry bug) were retracted.

---

## ▲ node 11 · grapevine restored after wip checkpoint emptied it

**what** — Restored GRAPEVINE.md (nodes 1–10) from commit 753ffea. It had been
emptied to 0 bytes by commit 954d4a9 ("wip: checkpoint before base-smart-wallets")
on 2026-05-26, so the vine had silently stopped growing for ~5 days.
**why** — The append-only ledger is the project's change-tracking methodology; an
empty file meant changes since 2026-05-21 went unrecorded.
**where** — GRAPEVINE.md on feat/uk-governance (working tree); content sourced from
753ffea. Not yet committed.
**rollback** — `git checkout 954d4a9 -- GRAPEVINE.md` to re-empty (not advised), or
drop the file.

---

## ▲ node 10 · inference-funding scoreboard (brick one)
- **when** — 2026-05-21
- **what** — commit `3371318` — new `web/src/lib/scoreboard.ts` (`getInferenceFundingStatus`) + `GET /api/scoreboard?hours=N` (operator-gated). Pairs metered inference cost against realized trading PnL windowed by `closedAt` → net USD + funding %.
- **why** — brick one of the accounting layer: the North Star scoreboard. With the meter complete (node 9), this is the read that answers "does the platform fund its own inference?"
- **where** — `web/src/lib/scoreboard.ts`, `web/src/app/api/scoreboard/route.ts` (both new); deployed via `main`
- **rollback** — `git revert 3371318` (additive — nothing else imports these)

## ▲ node 9 · inference meter completed (brick one)
- **when** — 2026-05-21
- **what** — commit `aadc8f0` — closed two blind spots in the inference meter (`web/src/lib/ai-provider.ts`): the Agent Hub path now records usage; `recordAIUsageSafely` works in worker context (it was throwing on `next/server` `after()` outside a request)
- **why** — brick one of the accounting layer. The meter must see 100% of LLM calls before the inference-funding scoreboard can sit on it. Hub calls and all worker-side LLM calls (trader council, swarm) were previously unmetered.
- **where** — `web/src/lib/ai-provider.ts`; deployed via `main`
- **rollback** — `git revert aadc8f0`

## ▲ node 8 · codebase deep-dive
- **when** — 2026-05-21
- **what** — full architectural study of the pooter codebase (agent system, trading pipeline, onchain protocol, web app) via 4 parallel research agents; findings captured to `memory/architecture.md`
- **why** — owner wants a refactor + a multi-agent trading expansion; a real architecture map was needed first
- **where** — research only, no code changed
- **rollback** — n/a (no change)
- **key findings** — no account-level exposure cap (blocks safe multi-trading-agent expansion); `globalPositionLock` is in-process-only (would double-trade); the in-memory agent bus doesn't connect the worker (cross-runtime comms go via Postgres); 21MB JSON data files committed to git caused the OOM outage

## ▲ node 7 · /pipe render crash fixed
- **when** — 2026-05-20 ~18:30 UTC
- **what** — commit `6f438b6` — rewrote the `OpenPosition` interface + `PositionEntry` in `web/src/app/pipe/page.tsx` to match the metrics-v2 `TraderOpenPositionMetric` shape
- **why** — `/pipe` tripped its error boundary for operators: `Cannot read properties of undefined (reading 'value')`. `PositionEntry` read the raw Hyperliquid position shape (`coin`, `leverage.value`) but `/api/trading/metrics` returns `{ position: {marketSymbol, direction, leverage:number}, unrealizedPnlUsd }` — `position.leverage` was undefined. Public viewers were unaffected (their `open` array is force-emptied).
- **where** — `web/src/app/pipe/page.tsx`; deployed via `main`
- **rollback** — `git revert 6f438b6`

## ▲ node 6 · editions backfilled
- **when** — 2026-05-20 ~17:00 UTC
- **what** — generated today's daily edition ("SIGNAL STATIC") + 7 fresh originals via `POST /api/editorial/pregenerate` (4 + 3, two passes around the 55s route cap)
- **why** — ~8-day editorial gap from the outage; `/originals` and the front page were stale. May 13–19 cannot be authentically recreated (daily editions pull live RSS + hard-stamp "today"), so the gap is filled with fresh pieces, not backdated ones.
- **where** — prod content only — the indexer's `pooter` editorial store. No code change.
- **rollback** — content-only; n/a (delete the editorial hashes from the indexer if unwanted).

## ▲ node 5 · trader misstep + revert
- **when** — 2026-05-20 ~10:00–11:10 UTC
- **what** — wrongly enabled the Hyperliquid trader on `disciplined-serenity` (faithful-purpose); reverted it (Railway deploy `39257216`)
- **why** — `disciplined-serenity` has no `DATABASE_URL`. The trader's real home is `pooter-agent-worker` (pooter-indexer project) — already configured, has the DB. For ~1h two traders ran on HL account `0x38501DEB…0984`.
- **where** — Railway `disciplined-serenity` env vars — restored to `TRADER_EXECUTION_MODE=disabled`, `TRADER_DRY_RUN=true`, `WORKER_TASKS=scanner,swarm,bridge`
- **rollback** — already reverted. Trader kill switch: `railway variables --set 'TRADER_DRY_RUN=true' -s pooter-agent-worker`

## ▲ node 4 · worker build fix
- **when** — 2026-05-20 ~09:50 UTC
- **what** — commit `a9c6297` — added `.js` extensions to two dynamic imports in `web/src/lib/trading/signals.ts`
- **why** — the `disciplined-serenity` worker was CRASHED; `tsc` under Node16 module resolution rejects extensionless relative imports (TS2835)
- **where** — `web/src/lib/trading/signals.ts`; deployed via `main`
- **rollback** — `git revert a9c6297`

## ▲ node 3 · indexer recovery
- **when** — 2026-05-20 ~09:28 UTC
- **what** — redeployed the `pooter-indexer` service (Railway deploy `b85a74db`)
- **why** — crashlooping on `EAI_AGAIN postgres.railway.internal` — a DNS failure, collateral from the Railway platform outage the night before. Postgres itself stayed healthy.
- **where** — Railway `pooter-indexer` project / `pooter-indexer` service. No code change.
- **rollback** — n/a — redeploy of the same commit

## ▲ node 2 · heap fix — prod back up
- **when** — 2026-05-20 ~07:57 UTC
- **what** — commit `540a60a` — `web/scripts/start.mjs`, Node `--max-old-space-size` 1024 → 2048 MB
- **why** — pooter.world had been 502ing for ~11 days; `next-server` was OOM-crashing at the 1024 MB heap ceiling
- **where** — `web/scripts/start.mjs`; deployed via `main` (faithful-purpose / morality-network deploy `ce3f079f`)
- **rollback** — `git revert 540a60a` — but note the pre-fix code OOMs, so don't

## ▲ root · 2026-05-20 · outage recovery session
pooter.world had been down ~11 days (502 / OOM). A Railway platform outage the
night before had also knocked the indexer offline. Local WIP was stashed as
`stash@{0}` ("wip-stash-before-oom-fix-2026-05-19") to work from a clean base.
This file supersedes `~/Downloads/pooter-rollback-2026-05-20.md`.
