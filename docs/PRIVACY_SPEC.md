# Privacy spec: anonymous discussion, shielded support, private Ask

> Status: **spec, nothing built**. Written 2026-12-11 on `docs/privacy-spec` (off `dev`).
> First draft by Venice AI from a read of the repo. Facts checked against the code and Railway on 2026-12-11; changes from that draft are listed in §9.
> Revised 2026-12-12 after Venice's review of the merged file (PR #25); what changed and what was declined is in §9b. **Phase 1 does not start until §2d is built exactly as written here.**
> Build against this file, not a chat message. If the code and this file disagree, fix this file in the same PR.

## What this is for

Today every comment, comment vote, rating and tip on pooter.world is written by `msg.sender` on Base:

- `MoralityComments._createComment` stores `author: msg.sender` (`contracts/src/MoralityComments.sol:132`), and `vote()` keys on the voter's address.
- `MoralityTipping.TipRecord` stores `tipper`, and the `TipSent` / `CommentTipped` events index it.
- Login is SIWE, so the session cookie is tied to a wallet.

So anyone who comments once has permanently published their reading list against an address, and that address is often funded from a KYC'd exchange. This spec makes the link between a **person** and their **posts, payments and questions** unprovable. **It does not make Base private.** Nothing can.

Three leaks, three fixes, in order of value:

| Leak | Fix | Phase |
|---|---|---|
| post → wallet | pseudonymous handles, then ZK membership proofs | 1, 2 |
| payment → payer | shielded ZEC for donations | 3 |
| question → reader | browser-direct inference with the reader's own key | 4 |

The fourth component, which none of these work without, is the **relayer** (§6). It submits transactions on the poster's behalf, so it sees their IP and timing. It is the bottleneck for the size of the anonymity set.

---

## §0 Threat model (publish this on the site as is)

| Leak | Covered by | Not covered |
|---|---|---|
| Post → wallet | Phase 1 (handle signed by a per-thread key, relayed) | Relayer sees IP + timing. Phase 1 handles are not proof of membership. |
| Post → wallet, trustless | Phase 2 (ZK proof of membership, relayed) | Relayer timing correlation. Small anonymity set early on. |
| Same person across threads | Different handle per thread (Phase 1 and 2) | Writing style. Posting times. |
| Tip → payer | Phase 3, ZEC donations only | Base tips stay public. Unusual amounts fingerprint the payer. |
| Question → reader | Phase 4 Tier B (browser → Venice directly) | Venice itself. Tier A trusts our proxy not to log. |
| Membership registration | Operator submits the commitment, not the member | The operator sees which wallet asked to join and in what order. |
| MO-gated membership | — | An MO balance is a fingerprint. With ~2 real onchain holders today the set is tiny (see §8). |
| Site visit | — | Cloudflare, image CDNs (BBC, Guardian, CoinGecko), WalletConnect relay, RPC provider, Spotify embeds on `/music`. |

The last row is why a site-wide **anon mode** (no third-party images or embeds, wallet connect off) is worth a day of work alongside Phase 1. Today one page load sends about a dozen third-party requests.

---

## §1 Phase 0: gates before any build

### 1a. `dev` as a working staging target: DONE, confirmed 2026-12-11

Railway `earnest-love`, environment `dev`, service `morality-network` built `1e1700e` (current `origin/dev`) from GitHub branch `dev` on 2026-12-08 21:04 UTC, status SUCCESS. Auto-deploy from `dev` (first confirmed 2026-08-31) still works.

Two cleanups found on the way:
- README said "Dev (earnest-love) is currently broken". That was stale, and it contradicted CLAUDE.md. **Fixed in this PR.**
- `earnest-love` also has a `production` environment that builds the same `dev` commits. Its last build failed (2026-12-08, BUILD_IMAGE). It serves nothing we use. Disable or delete it so failed-build noise stops masking real failures. *Owner's call. Not done here.*

### 1b. Indexer: required, but not for Phase 1 rendering

`pooter-indexer` (Ponder, project `pooter-indexer`) has had **no running deployment since 2026-11-10 15:19 UTC**, when the Railway spend limit stopped it. Since then nothing has replaced it.

What reads through it, checked 2026-12-11:
- **Does not:** the comment thread. `web/src/components/entity/CommentThread.tsx` reads `getEntityCommentCount`, `getEntityComments` and `getComment` straight from the contract with `useReadContract`. `/api/discuss/stream` backfills with `getEntityComments` over RPC as well. A new `AnonComments` contract can be rendered the same way with no indexer.
- **Does:** the Ponder handlers for `MoralityComments:CommentCreated`, `MoralityRatings:Rated*`, `MoralityTipping:TipSent` and `Registry` feed the leaderboard, deliberation graph and the shared AI spend meter (the Ask box has been failing closed on the meter since 10 Nov, see PR #21).

So the gates are:
- **Phase 1 can start without the indexer.** Anon comments render from contract reads, the same way comments do today.
- **Phase 1 cannot ship to prod without it** if anon comments are to appear in the leaderboard, deliberation or any cross-entity view. Either add a Ponder handler for `AnonComments` and bring the indexer back, or ship Phase 1 thread-only and say so.
- **Phase 2 is gated on it.** The operator's Merkle tree builder and the "is this root current" check should read `MemberRegistered` history from an indexed source, not loop over `commitments(i)` over public RPC.

Bringing it back means a **paid archive RPC** (`PONDER_RPC_URL_1..3` in `indexer/ponder.config.ts`; free RPCs 403'd it in July) and the Postgres cap set on 2026-11-10 (4 GB). This is ops work, not part of this spec's build.

### 1c. ZK proving setup has never been run

`circuits/vote/vote.circom`, `MembershipRegistry.sol`, `PrivateBallot.sol` and `Groth16Verifier.sol` exist. The current `Groth16Verifier.sol` is the **password-recovery** verifier, not a vote verifier. No vote or post `.zkey`, and no vote or post verifier, has ever been generated. Phase 2 starts by doing that properly (§3e).

---

## §2 Phase 1: pseudonymous handles (no ZK, ~3–4 days)

Goal: take the wallet off the record. **A Phase 1 handle is a claim, not proof of membership.** Phase 1 stops a post linking to a wallet. It does **not** stop someone making unlimited handles, and it does not prove the poster is a member. Anything that needs "one person, one voice" waits for Phase 2. The UI must say "unverified handle" next to Phase 1 posts.

### 2a. Seed (one signature at opt-in)

```
domain  = EIP712Domain{ name: "pooter.world anonymous identity", version: "1", chainId: 8453 }
message = AnonIdentity{ purpose: "Create my anonymous pooter.world identity. Only sign this on pooter.world.", version: 1 }
sig     = wallet.signTypedData(domain, message)
seed    = keccak256(sig)            // 32 bytes, stored in IndexedDB, never sent anywhere
```

- **Recoverable:** the same wallet signs the same message again on any device, including mobile, and gets the same seed. Clearing storage loses nothing.
- **Not derivable from the address:** it needs the private key.
- **Check determinism at opt-in.** Ask for the signature twice and compare. EOAs with RFC 6979 give identical signatures. **Smart wallets (Coinbase Smart Wallet passkeys, ERC-1271/6492) can return a different signature each time.** If the two differ, fall back in this order:
  1. **A pooter.world passkey with the WebAuthn PRF extension.** Register a new passkey for pooter.world (not the wallet's: a smart wallet's passkey belongs to the wallet provider's domain, so we can't call PRF on it) and use `seed = PRF(credential, "pooter.anon.seed.v1")`. If the passkey syncs (iCloud Keychain, Google Password Manager) the seed comes back on any device. Check `getClientExtensionResults().prf.enabled` at registration; support is incomplete on some browsers.
  2. **Only if PRF is unavailable:** a random seed and a backup file the user must download before posting.
  
  Never silently use a seed the user can't regenerate.
- **Phishing:** anyone who gets a user to sign this exact typed message gets their seed. Hence the fixed domain name and the warning text in the message itself. Do not reuse this message for anything else.

### 2b. Per-thread handle key

```
threadKey   = keccak256(abi.encode(seed, "pooter.handle.v1", entityHash))   // secp256k1 private key
handleAddr  = address(threadKey)                                            // the pseudonym onchain
display     = words(handleAddr) e.g. "ember-fox-41", colour = hash(handleAddr)
```

**This changes Venice's draft on purpose.** The draft stored `pseudonym = keccak(seed, entityHash)` and sent it with no signature. That lets anyone post under anyone's handle. Here the client signs each post with the **thread key**, a throwaway key that is not the wallet. So:
- handles can't be impersonated, even in Phase 1;
- the relayer still gets no wallet signature and no address;
- one handle per thread. Handles in different threads are unlinkable without the seed.

### 2c. What the client sends

`POST /api/relay/comment`
```json
{ "entityHash": "0x…", "content": "…", "parentId": "0", "handle": "0x<handleAddr>",
  "nonce": "0x<32 random bytes>", "deadline": 1765400000, "sig": "0x<EIP-712 sig by threadKey>",
  "pow": "0x<powNonce, §2h>" }
```
The client sets `deadline` to now + 1 hour, and the relayer refuses one that is less than two batch ticks away (§6). No wallet signature, no wallet address, no SIWE cookie. The route must **not** read the session even if one is present, so a logged-in reader's post can't be joined to their account server-side.

### 2d. Contract: new `AnonComments.sol`, not an upgrade

Do **not** add a field to `MoralityComments`. That proxy is live and upgradeable, and a storage-layout mistake on a live proxy can't be undone. A new contract avoids the risk entirely, and Phase 2 extends it.

```solidity
// contracts/src/AnonComments.sol  (UUPS, owner = treasury Safe, not a hot key)
// Storage is ERC-7201 namespaced, like OZ v5 upgradeable (item 7).
struct AnonComment {
    bytes32 entityHash;
    bytes32 pseudonym;     // P1: bytes32(uint160(handleAddr)); P2: Poseidon pseudonym
    uint256 parentId;      // 0 = top level; must be an AnonComments id
    string  content;
    uint64  timestamp;
    uint8   mode;          // 1 = signed handle (P1, unverified), 2 = proven member (P2). Set by the function, never by the caller.
    uint8   postIndex;     // P2: pub[5], bound by the proof (0..MAX_POSTS-1). P1: 0.
    bool    exists;
}

event AnonCommentCreated(uint256 indexed id, bytes32 indexed entityHash, bytes32 indexed pseudonym, uint256 parentId, uint8 mode);

// Phase 1. Only the relayer may call (it pays gas). The contract re-checks the
// thread-key signature, so the relayer cannot forge or alter a post either.
function postSigned(
    bytes32 entityHash, string calldata content, uint256 parentId,
    address handle, uint256 nonce, uint256 deadline, bytes calldata sig
) external onlyRelayer returns (uint256 id);

mapping(address => mapping(uint256 => bool)) public usedNonce;   // P1 replay guard, unordered (item 5)

address public relayer;
event RelayerChanged(address indexed previous, address indexed current);
function setRelayer(address newRelayer) external onlyOwner;           // item 6

// Phase 2 (§3). Anyone may call: the proof is the authorisation. The UI ALWAYS
// relays (see below); a self-submitted tx puts the member's wallet in tx.from.
function postProven(
    bytes32 entityHash, string calldata content, uint256 parentId,
    uint[2] calldata pA, uint[2][2] calldata pB, uint[2] calldata pC,
    uint[6] calldata pub        // [root, pseudonym, postNullifier, entityExt, contentHash, postIndex]
) external returns (uint256 id);

function getEntityComments(bytes32 entityHash, uint256 offset, uint256 limit) external view returns (uint256[] memory);
function getEntityCommentCount(bytes32 entityHash) external view returns (uint256);
function getComment(uint256 id) external view returns (AnonComment memory);
```

Read functions use the same names and shapes as `MoralityComments`, so `CommentThread.tsx` can merge both lists with little new code.

**Required checks in both `postSigned` and `postProven`** (both call one internal `_store`, so they can't drift apart):

1. `bytes(content).length > 0` and `<= 2000`, the same as `MoralityComments`. The relayer pays gas. The daily cap limits the total spend, not the cost of one post, so without this one post can eat the day's budget.
2. If `parentId != 0`: `comments[parentId].exists` **and** `comments[parentId].entityHash == entityHash`, the same as `MoralityComments`. Without it, a reply can hang off a comment in another entity. `parentId` refers to `AnonComments` ids only. Replying to a public `MoralityComments` comment is out of scope for Phase 1.
3. `mode` is a constant in each function: `postSigned` writes 1, `postProven` writes 2. It is never a parameter.
4. `postSigned` stores `postIndex = 0`. `postProven` stores `uint8(pub[5])`. `postIndex` is a public input, so the proof binds it and the stored value can be trusted. A member with cleared storage reads their used indices from their own posts.
5. `postSigned` checks `block.timestamp <= deadline`, then `!usedNonce[handle][nonce]` (and sets it), then the EIP-712 signature by `handle` over `(entityHash, keccak256(content), parentId, nonce, deadline)`. **Nonces are unordered:** the client picks 32 random bytes per post. A sequential nonce breaks the second of two quick posts in one thread, because the relayer submits each batch in random order (§6). A high-water-mark window has the same problem.
6. `setRelayer(address) onlyOwner` emits `RelayerChanged`. Rotating the relayer is not behind the upgrade Delay (§8), so a leaked relayer key can be replaced the same day. A leaked key can't forge or replay posts, because the contract checks every signature and nonce. It can only spend its own gas float or refuse to relay.
7. **Storage:** ERC-7201 namespaced storage, the layout OZ v5 upgradeable already uses in this repo. An upgrade can then add state without colliding with an inherited contract's slots, which a `uint256[50] __gap` would also prevent. Every upgrade PR diffs `forge inspect AnonComments storageLayout` against the deployed version.

**`postProven` is "anyone may call", but the UI always relays.** If a member submits their own proof, their wallet is `tx.from` and the post is linked to it, which is the link this whole spec removes. Direct submission is a fallback for when the relayer is down, and the UI must say exactly that before offering it.

### 2e. Tips and votes on anon posts: off in Phase 1

- **Tips:** `MoralityTipping.tipComment` reads the author from `MoralityComments` and credits `balances[c.author]`. For a relayed post that author would be the relayer, which would collect every tip. Anon posts are **not tippable** in Phase 1. Tipping a handle needs a claim path (a Phase 2 proof that you own the pseudonym), and that is out of scope here.
- **The draft's `anonymous` flag on `tipEntity` is dropped.** Writing `tipper = 0` to storage hides nothing: the tip transaction's `from` is public on Base, and so is the value. Real payer privacy is Phase 3.
- **Comment votes:** `MoralityComments.vote` keys on `msg.sender`, so relayed votes would all count as the relayer. There is no voting on anon posts in Phase 1. In Phase 2, a vote is a proof with nullifier `Poseidon(DOMAIN_VOTE, identityNullifier, commentId)`. That is specced only once Phase 2 ships.

### 2f. Acceptance (Phase 1)

1. Opt in on desktop, post in thread A. Clear site data, sign again on mobile, post in thread A: **same handle**.
2. Post in thread B: different handle. Nothing onchain links A and B. Check by diffing every field of both records and events.
3. Submit thread A's signed payload with the `handle` changed to another handle: the relayer rejects it, and `postSigned` reverts if called directly.
4. Replay a previous payload: reverts on `usedNonce`.
5. The relayed transaction's `from` is the relayer, and no field contains the poster's wallet.
6. With the relayer's daily cap reached (§6), the route returns 429 with a plain message, and no transaction is sent.
7. A smart-wallet user whose two signatures differ is offered a PRF passkey first, and the backup file only if PRF is unavailable.
8. A reply whose `parentId` belongs to another entity reverts (`ParentEntityMismatch`). A 2001-byte post reverts (`TooLong`). An empty post reverts.
9. Every stored record from `postSigned` has `mode == 1`, whatever the calldata says.
10. Two posts from one handle in one thread, sent within the same batch tick, both land, in whichever order the batch submits them.
11. Restart the relayer between accepting a post and the next tick: the post still lands (§6, persisted queue). Resubmitting the same signed payload from the client afterwards is a no-op.
12. `setRelayer` from any address other than the owner reverts. After rotation, the old relayer's `postSigned` calls revert.

### 2g. UI

- **Opt-in:** one "Post anonymously" switch on the comment form, shown only when `NEXT_PUBLIC_ANON_COMMENTS_ADDRESS` is set. The first time it's switched on, a one-screen explainer (what's hidden, what isn't, linking to the §0 table on `/privacy`), then the signature in §2a. Later the switch remembers the choice per device.
- **Handle display:** the word handle (`ember-fox-41`) with its colour dot. Phase 1 posts carry a small "unverified handle" label with a tooltip: "This handle can't be impersonated, but it doesn't prove the poster is a member." Phase 2 posts carry "verified member" instead. Never show a wallet, ENS name or avatar next to an anon post.
- **Your own posts:** the client re-derives the handle for every thread the reader has visited (kept locally) and marks matching posts "you". A "Your anonymous posts" panel on `/account` builds its list **in the browser** by reading each visited entity's thread with `getEntityComments`/`getComment`, the same reads as opening the thread, and matching handles locally. Cap it at the last 200 visited entities and load it lazily.
  - **Never query by handle.** Not our server, an indexer or an RPC. An `eth_getLogs` filter on the `pseudonym` topic hands the RPC provider the list of handles that belong to one IP, which is the link this spec removes. It would also fail anyway: public Base RPCs cap the block range of `eth_getLogs`, so a full-history scan per handle doesn't complete.
  - So the panel needs no indexer. If one comes back it may serve whole-entity lists, never per-handle queries.
- **Posting state:** the client keeps each signed payload in IndexedDB until the post shows up onchain. It shows "posting…", resubmits after 3 ticks without it, and shows an error with a retry button once the deadline passes.
  - **The payload is generated and signed once, and every retry sends it byte for byte.** Resubmitting is safe only because the nonce is single-use: a second copy reverts on `usedNonce`. A retry that picks a new nonce or re-signs posts the comment twice. The retry button after the deadline is the one exception: it asks the user, then signs a new payload, with a fresh nonce and deadline, for the same text.
  - The 1-hour `deadline` covers the retry window: 3 ticks (90 s at the default interval) per resubmission leaves room for many tries and a relayer restart.
- **Thread view:** anon and wallet comments are merged in time order in one thread. There are no tip or vote buttons on anon posts (§2e).

### 2h. Spam

Anonymous posting with free handles invites spam. Rate limits alone aren't enough, so:

- **Proof of work on every relayed post:** the browser finds a `powNonce` such that `sha256(entityHash ‖ keccak256(content) ‖ handle ‖ powNonce)` has `bits` leading zero bits. The relayer checks it before queueing.
  - **Hash synchronously, in a Web Worker.** Use the sync `sha256` from `@noble/hashes` (already in `web/package-lock.json` through viem, so no new dependency). WebCrypto's `digest` is async per call, so the loop would spend its time in `await`.
  - **Mine on submit, not while typing.** The hash covers the content, so every edit would restart it. Show progress on the button.
  - **Default `RELAYER_POW_BITS = 18`** (about 262k hashes). The target is a median under 1 s on a mid-range phone. Measure it on real devices before fixing the default. The first draft's "20 bits ≈ 1 s" was wrong: that is 1M hashes, more like 5–20 s on a phone.
  - **Bits scale with spend:** `bits = RELAYER_POW_BITS + floor(4 × spentToday / dailyCap)`, so +1 bit for each quarter of the day's cap used. Per-entity slow mode adds more on top.
  - **What PoW doesn't do.** Native code mines 18–20 bits in well under a second, so PoW stops casual floods and nothing more. The target worth attacking is the daily gas cap (§6). Free handles plus many IPs plus cheap PoW let one person spend the day's budget and lock everyone else out. The limits below bound that. They don't remove it.
- **Budget share per IP:** no single IP-hash may spend more than `RELAYER_IP_SHARE_BPS` (default 500 = 5%) of the day's cap. With the per-IP post limit this means draining the cap needs at least 20 addresses.
- **Per handle per day:** `RELAYER_RATE_PER_HANDLE_PER_DAY` (default 50). It is weak alone, since handles are free, but it stops one handle flooding a thread.
- **When the cap is hit,** the form says "Anonymous posting is paused until 00:00 UTC" and wallet posting still works. The real fix is Phase 2: proven members, limited per pseudonym. Until then the cap bounds the loss, and the site says so.
- **Rate limits** as in §6, with a higher per-IP limit because PoW now does the anti-spam work and shared/NAT addresses need room.
- **Hide, not delete:** a "report" link on each anon post. Reports go to the operator queue, and the operator can hide a post or a whole handle **from the pooter.world UI**. Content stays onchain and is still readable from the contract. Say so on the post ("hidden by moderators") rather than pretending it is gone. Hidden ids are a public list (`/api/anon/hidden`) so moderation is auditable.
- **Per-entity slow mode:** an operator switch that adds PoW bits and lowers per-handle limits on one entity.

---

## §3 Phase 2: proven anonymous members (~2 weeks)

Goal: a post proves "a member wrote this" and nothing else. Reuse the Semaphore-shaped pieces already in the repo.

### 3a. Identity

From the same opt-in seed (§2a), so a member signs once for both phases:
```
identityNullifier = uint256(keccak256(seed, "pooter.id.nullifier.v1")) % p
identityTrapdoor  = uint256(keccak256(seed, "pooter.id.trapdoor.v1"))  % p
commitment        = Poseidon(identityNullifier, identityTrapdoor)        // same as vote.circom
```
The same commitment is used for `PrivateBallot` votes and posts, so one registration covers both.

**Handles change between phases.** A thread's Phase 1 handle (an address) and its Phase 2 pseudonym (a field element) are different values. Show Phase 2 posts with a "verified member" mark and don't try to merge the two.

### 3b. Circuit: `circuits/post/post.circom`, a new file

**Do not edit `circuits/vote/vote.circom` in place.** `PrivateBallot.sol` depends on its four-signal layout. Copy `MerkleInclusion` into `circuits/lib/merkle.circom` and include it from both circuits. That moves code, not constraints, and the vote circuit's R1CS must stay byte-identical (check it in CI).

```
template Post(levels, LOG_MAX_POSTS) {          // MAX_POSTS = 2^LOG_MAX_POSTS
  // private
  signal input identityNullifier, identityTrapdoor;
  signal input pathElements[levels], pathIndices[levels];

  // public  (order = AnonComments.postProven pub[0..5])
  signal input root;                              // [0]
  signal input pseudonym;                         // [1] = Poseidon(DOMAIN_PSEUDONYM, idNullifier, entityExt)
  signal input postNullifier;                     // [2] = Poseidon(DOMAIN_POST, idNullifier, entityExt, postIndex)
  signal input entityExt;                         // [3] = keccak256(entityHash) % p
  signal input contentHash;                       // [4] = keccak256(abi.encode(entityHash, parentId, content)) % p
  signal input postIndex;                         // [5]   0..MAX_POSTS-1

  // 1. commitment = Poseidon(idNullifier, idTrapdoor); Merkle-include it under root
  // 2. pseudonym and postNullifier recomputed and constrained equal
  // 3. Num2Bits(LOG_MAX_POSTS)(postIndex) -> postIndex in 0..MAX_POSTS-1. The bit width comes
  //    from the parameter, so changing the cap can't leave a stale hardcoded width behind.
  //    NOT LessThan(6): LessThan(n) assumes inputs < 2^n, and with no range check the 32
  //    field elements p-1 .. p-32 also pass, which doubles the cap.
  // 4. contentHashSq <== contentHash * contentHash   SECURITY-CRITICAL, see "Content binding" below.
}
component main {public [root, pseudonym, postNullifier, entityExt, contentHash, postIndex]} = Post(20, 5);
```

Rules that matter:
- **Two separate values.** The pseudonym is stable within a thread, so replies link and the conversation reads naturally. The post nullifier is single-use. **Never collapse them into one**, or you get one handle site-wide.
- **Domain separation.** `vote.circom`'s nullifier is `Poseidon(identityNullifier, externalNullifier)`. If the pseudonym were `Poseidon(identityNullifier, entityExt)` and an entity's `entityExt` ever equalled a ballot's external nullifier, a member's pseudonym would equal their vote nullifier, which links their post to their ballot. Use 3- and 4-input Poseidon with constants `DOMAIN_PSEUDONYM = 1` and `DOMAIN_POST = 2`. The vote circuit is left unchanged.
- **`MAX_POSTS` is the rate limit.** The draft said "a third attempt on the same index is rejected". That is true, but on its own it caps nothing, because the member picks the index. The `Num2Bits(LOG_MAX_POSTS)` range check caps posts per member per thread at 32. The contract's `MAX_POSTS` constant must equal `2^LOG_MAX_POSTS` of the deployed circuit.
- **`postIndex` is public.** The proof binds it (it is already in the nullifier and the range check), so the contract stores a trusted value. That reveals nothing new: the pseudonym already shows how many posts a member made in a thread.
- **Content binding is two pieces, and both are security-critical. Do not "clean up" either.**
  1. *Circuit, constraint 4.* A Groth16 public input that appears in no constraint is not bound by the proof: its verifier coefficient is zero, so the same proof verifies with **any** value in that slot. Without the squaring line, anyone holding a valid proof could change `pub[4]` to the hash of different text and resubmit with that text. The squaring is the only thing that puts `contentHash` into the constraint system. This is the same reason Semaphore squares its public `signalHash` (Venice's review called it dead weight; that is wrong, see §9b).
  2. *Contract, §3c check 3.* The circuit only binds the proof to *some* number. The contract is what ties that number to the `content`, `parentId` and `entityHash` actually stored.
  Remove either and a relayer or mempool watcher can post different text under a member's valid proof. Keep a test for each (§3f, items 5 and 9).

**Constraint count (measured 2026-12-14, circom 2.2.2 + circomlib 2.0.5, default `--O1`; full output in `circuits/post/README.md`):**

| circuit | `snarkjs r1cs info` constraints | non-linear | linear | public inputs | wires | with `--O2` |
|---|---|---|---|---|---|---|
| `post.circom` `Post(20, 5)` | **12,265** | 5,733 | 6,532 | 6 | 12,290 | 5,658 |
| `vote.circom` `Vote(20)` | **11,441** | 5,410 | 6,031 | 4 | 11,464 | 5,343 |

The earlier ~6k estimate matched the non-linear count; circom's default `--O1` keeps linear constraints, so the default build needs the 2^14 ptau (16,384). `--O2` fits 2^13 and should roughly halve proving time, but changes the r1cs, zkey and verifier: choose before the ceremony. `vote.r1cs` is byte-identical before and after `MerkleInclusion` moved to `circuits/lib/merkle.circom` (sha256 `c6457608…ef451b7b`).

**Content binding, tested:** under snarkjs, a tampered `pub[4]` fails verification even with the squaring removed, because `snarkjs groth16 setup` appends one constraint per public input. So the squaring is defence in depth under snarkjs, not the only binding (the "any value verifies" claim in item 1 above holds for a bare Groth16 setup, not for snarkjs's). It stays, still marked security-critical, and `circuits/post/test/run.js` pins both behaviours.

### 3c. `postProven` checks, in order

1. `registry.knownRoot(pub[0])`, and the root is no older than `ROOT_MAX_AGE` (e.g. 30 days), so members removed from a recent root can't post forever against an old one.
2. `pub[3] == uint256(keccak256(entityHash)) % SNARK_SCALAR_FIELD`
3. `pub[4] == uint256(keccak256(abi.encode(entityHash, parentId, content))) % SNARK_SCALAR_FIELD`. **Security-critical** (see §3b, content binding).
4. Content length and parent checks from §2d (1 and 2).
5. `pub[5] < MAX_POSTS`. The circuit enforces this too; the check costs almost nothing and catches a mismatched verifier.
6. `!postNullifierSpent[entityHash][pub[2]]`
7. `postVerifier.verifyProof(pA, pB, pC, pub)`
8. Mark the nullifier spent, store with `pseudonym = bytes32(pub[1])`, `mode = 2`, `postIndex = uint8(pub[5])`.

### 3d. Membership v1

- Eligibility: an allowlisted Merkle set (MO holders, account holders, or a manual list) per the existing `GOVERNANCE_PRIVATE_VOTING_PLAN.md` "eligibility v1".
- Registration goes through the operator. The member proves eligibility to the server (SIWE or account), the server calls `MembershipRegistry.register(commitment)` from the operator key, then posts a new root. The member's wallet never touches the registry.
- Batch registrations (e.g. hourly, at least 5 at a time) so registration order and timing don't map one-to-one onto join requests.
- **The operator can link a wallet to a commitment at join time.** That is the v1 trust assumption. State it in the UI and in §8. ZK-KYC or a public onchain eligibility proof removes it later without changing the registry interface.

### 3e. Proving setup

1. `circom post.circom --r1cs --wasm --sym -l ../node_modules` (and the same for `vote.circom`).
2. Powers of tau: use the public Hermez/PSE `powersOfTau28_hez_final_14.ptau`. Check its published hash.
3. Circuit-specific zkey: `snarkjs groth16 setup`, then **at least 3 contributions from independent people** (e.g. Hugo, one co-op member, one outside reviewer), then a random beacon. Publish the transcript and every contribution hash.
4. `snarkjs zkey export solidityverifier` → `contracts/src/PostVerifier.sol` (and `VoteVerifier.sol`). Do not overwrite `Groth16Verifier.sol`, which is the recovery verifier.
5. Deploy `MembershipRegistry`, `PostVerifier`, `AnonComments` (with the proven path on) and `PrivateBallot` to **Base Sepolia** first. Record them in `docs/DEPLOYMENTS.md` **with the chain id**: the same deployer and nonce gives the same address on Base and Sepolia holding different contracts.
6. Browser proving: snarkjs in a Web Worker. Target under 4 s on a mid-range phone at about 6k constraints. Measure before promising it.

### 3f. Acceptance (Phase 2)

1. A member posts twice in one thread: same pseudonym, two comments.
2. Re-submitting the same proof reverts with `NullifierUsed`.
3. Post 33 in one thread can't be proven (`postIndex` 32 fails the range check). Nor can `postIndex = p - 1` (a witness test for the field-wraparound case). Changing only `pub[5]` on a valid proof reverts with `InvalidProof`.
4. The same member in another thread gets a different pseudonym, and no onchain field links the two.
5. A proof built for content X submitted with content Y reverts with `ContentMismatch`.
6. A non-member can't build a proof that verifies. A proof against a root older than `ROOT_MAX_AGE` reverts.
7. `vote.r1cs` is byte-identical before and after `MerkleInclusion` moves into `circuits/lib/`.
8. A member's vote nullifier on any ballot never equals their pseudonym on any entity. Add a property test over random IDs.
9. Take a valid proof for content X, change only `pub[4]` to the hash of content Y and submit with Y: reverts with `InvalidProof`. This is the test that fails if the squaring constraint is removed.
10. Self-submitting a proof from a wallet works, and the UI warned first (§2d).

---

## §4 Phase 3: ZEC for donations (~3–4 weeks)

**Where ZEC fits:** donations and patronage, e.g. funding the Claim Ledger without tying a wallet to it.
**Where it doesn't:** per-comment micro-tips. Blocks are about 75 s apart, fees are real, and there is no cheap programmability. Tips stay on Base.

### 4a. Receiving

- One **Orchard-only unified address** per campaign (`/support`, and optionally one per entity). **Never publish a transparent (t-) address.**
- The sender puts a join key in the **ZIP-302 memo**: `pw1:<campaign or entity code>`. Codes are short, made up for the purpose, and printed on the page and in a QR code (a ZIP-321 payment URI with `memo=`).

### 4b. Reconciliation daemon (`workers/zec-reconcile`)

- Runs with the **unified full viewing key only** (`ZEC_UFVK`). The spending key never touches Railway. Payouts are signed offline (§4c).
- **The scanner is the biggest unknown in this spec.** Finding Orchard notes with a viewing key is not a lightwalletd poll. It means trial-decrypting compact blocks against a wallet database, which is what `zcash_client_backend` + `zcash_client_sqlite` do. So the worker is a **small Rust binary that vendors those crates** and syncs from a lightwalletd endpoint (`ZEC_LIGHTWALLETD_URL`), and our own code is only the reconciliation around it (memo parsing, Postgres credits, reorg handling). Zallet is a full wallet and still early, so don't build on it. zcashd is deprecated. Budget 2–3 weeks for this piece alone. Spike it first (one testnet note found and decoded end to end) before committing to the phase.
- **Confirmation and reorg window:** show "pending" from 1 confirmation and credit at `ZEC_CONFIRMATIONS` (default 10, about 12 min). Rescan the last `ZEC_REORG_WINDOW` blocks (default 100, the node's maximum reorg depth) on every run. A credited note whose transaction vanishes from the chain within the window is reversed and logged.
- **Totals can go down.** A reversal subtracts from a campaign total, and the page must cope with that (no "raised so far" counter that only goes up). **No payout is ever made from a credit until `height <= scannedTip - ZEC_REORG_WINDOW`**, so a reversal can never hit money already paid out. Measure this in block height from the scanner's own synced tip, never in wall-clock time. If the scanner's tip is more than 1 hour behind lightwalletd's latest block, or lightwalletd can't be reached, payouts refuse and alert. A stalled scanner fails closed.
- **Replay guard:** the credit key is `(txid, orchard_action_index)`, unique in Postgres. A memo is only a routing hint and is never the uniqueness key, so the same memo used twice is two donations and the same note seen twice is one.
- Unknown or empty memo → credited to the general fund, never dropped.
- **Minimum amount:** notes below `ZEC_MIN_ZAT` (default 10,000 zat = 0.0001 ZEC) are recorded with status `dust` and count toward no total. This stops 1-zat notes with valid memos from filling the table and the page.
- **Off-chain credit:** `pooter.zec_credits(txid, action_index, amount_zat, memo_code, height, status)`. The campaign total shown on the page is computed from this table. Optional: anchor a daily Merkle root of credits **in a separate tree from the Claim Ledger root**. Don't mix the two into `LedgerAnchor`.
- No payer field exists anywhere, because the daemon never learns one.

### 4c. Payouts

- Swapped at payout to whatever the creator wants. No ZEC address ever touches their Base identity.
- Spending key held offline. Payouts are signed by hand and batched weekly. Record each payout in the same table.
- A payout only draws on credits with status `final` (`height <= scannedTip - ZEC_REORG_WINDOW`, §4b).

### 4d. Cut from Phase 3

A ZEC bridge or wZEC on Base, and any automated spending. Do separately: add ZEC to `/coins` and to the signals feed (cheap, and it makes the rail visible).

### 4e. Acceptance (Phase 3)

1. Send shielded ZEC with memo `pw1:ledger`: "pending" appears within one block and the ledger fund is credited at 10 confirmations.
2. Re-run the daemon over the same range: no double credit.
3. A memo with an unknown code lands in the general fund.
4. Simulate a reorg (regtest) that drops a credited transaction: the credit is reversed and the campaign total goes down.
5. Grep the database, logs and page for any payer-identifying field: none.
6. A 1-zat note with a valid memo is stored as `dust` and changes no total.
7. A payout run straight after a credit refuses to spend it until it is `final`. With the scanner stopped, a payout run refuses everything.

---

## §5 Phase 4: private Ask (~4 days)

**The trap:** if prompts go through our server on a shared Venice key, *we* see every prompt, and a prompt shows what the reader is reading. Venice keeping no logs doesn't help if our proxy does. **And today it would:** with PR #21 (open, not yet merged), every Ask question is written to `pooter.ask_questions`, and the Ask route checks MO-holder access, which links questions to accounts.

| Tier | Path | Who can see the prompt | For |
|---|---|---|---|
| A | browser → our proxy → provider | us (by policy, not by design) | anonymous visitors without a key |
| B | browser → `api.venice.ai` directly, reader's own key | Venice only | **default once a key is present** |
| C | B, plus citation context fetched by the browser and sent only inside the prompt | Venice only, and the prompt carries no session state | readers who want the most privacy |

- **Tier A rules:** a separate route (`/api/ask/private`) that **skips `ask-log`**, keeps no question text, and strips `referer`/`origin` before forwarding. Logs hold only `{ts, status, provider, latency}`. Per-IP limits use a daily salted hash, the same as `ask_counters`. It is not MO-gated, because gating would require identifying the visitor.
- **Tier B:** the key is kept in IndexedDB and never sent to us. The toggle reads "Private Ask (your Venice key)" and is **on by default when a key exists**.
- **CORS check first.** Before building Tier B, check from a real browser that `api.venice.ai/api/v1/chat/completions` answers a cross-origin preflight with our origin allowed. If it doesn't, Tier B as specced isn't possible, so say so and ship A only. Don't promise it on the page until it passes.
- **Newsroom stays as it is.** Editorial keeps the current provider chain. Venice stays a fallback there, as it is in `ai-provider.ts` today.

### Acceptance (Phase 4)

1. Tier B: the browser network log shows the request going to `api.venice.ai`, and no request to pooter.world carries the question.
2. Tier A: ask a question, then grep the DB and logs for its text: no match.
3. Toggle defaults: on with a key, off and explained without one.

---

## §6 Relayer, keys and spend caps

The relayer is the endpoint behind Phase 1 and Phase 2 posting (`/api/relay/comment`, `/api/relay/post`). Unauthenticated by design, so **without hard caps it is a gas faucet**.

### Rules
- **No request logging** on relay routes: no IP, no body, no user agent. Errors log the error class only.
- **Batching and a delay floor:** queue accepted posts and submit on a fixed tick (e.g. every 30 s), with random order inside a batch. That breaks the one-to-one link between request time and transaction time. The UI shows "posting…" until the post is onchain (§2g).
- **The queue is persisted.** It lives in Postgres (`pooter.relay_queue(id, payload, status)`), not in memory, so a deploy or restart between accepting a post and the next tick loses nothing. A row holds only the signed payload, which is public once posted: no IP, no headers, no accept time beyond the row's existence. Delete it once the receipt lands. The client's resubmit (§2g) covers the rest.
- **Rate limits:**
  - Phase 1: proof of work on every post (§2h), plus per handle (10/min, 50/day) **and** per IP-hash (daily salt, Postgres counters, never raw IPs). Handles are free to make, so a per-handle limit alone stops nothing. The per-IP limit is generous (100/day) because shared and NAT addresses are common. Each IP-hash may also spend at most 5% of the daily cap (§2h).
  - Phase 2: per pseudonym. The circuit already caps posts at 32 per thread.
- **Daily spend cap, enforced in code:** before signing, add the estimated `gas × maxFeePerGas` to a Postgres counter keyed by UTC day. If that would exceed `RELAYER_DAILY_SPEND_CAP_WEI`, refuse with 429. Reconcile to the real cost after the receipt. A dashboard alert is not a cap.
- **Simulate before sending** (`eth_call`). Never pay for a revert.
- **Check before queueing** what the contract will check anyway (content length, parent entity, PoW), so bad posts are refused for free.

### Keys
- `RELAYER_PRIVATE_KEY`: a **new, dedicated** key. Not the trader key, not the operator key, not the LedgerAnchor key. Generate it offline and store it only as a Railway variable on the web service. Hold a small float (e.g. 0.02 ETH) and top it up by hand.
- `ANON_OPERATOR_PRIVATE_KEY`: the `MembershipRegistry` operator (`register`, `setRoot`). Separate from the relayer key.
- Contract owners (`AnonComments`, `MembershipRegistry`, `PrivateBallot`, verifiers) are the treasury Safe, **not** any hot key.

### Environment variables

| Var | Where | Default | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_ANON_COMMENTS_ADDRESS` | web | unset = feature off | AnonComments proxy |
| `NEXT_PUBLIC_MEMBERSHIP_REGISTRY_ADDRESS` | web | unset | Phase 2 |
| `NEXT_PUBLIC_POST_CIRCUIT_URL` | web | unset | URL of the `.wasm` + `.zkey` (content-hashed) |
| `RELAYER_PRIVATE_KEY` | web (server) | — | relayer signer |
| `RELAYER_DAILY_SPEND_CAP_WEI` | web | `5000000000000000` (0.005 ETH) | hard cap |
| `RELAYER_BATCH_INTERVAL_MS` | web | `30000` | delay floor |
| `RELAYER_RATE_PER_HANDLE_PER_MIN` | web | `10` | Phase 1 |
| `RELAYER_RATE_PER_HANDLE_PER_DAY` | web | `50` | Phase 1 |
| `RELAYER_RATE_PER_IP_PER_DAY` | web | `100` | Phase 1 |
| `RELAYER_IP_SHARE_BPS` | web | `500` | max share of the daily cap per IP-hash (§2h) |
| `RELAYER_POW_BITS` | web | `18` | §2h base; +1 per quarter of the cap spent, plus slow mode |
| `RELAYER_IP_SALT` | web | random, rotated daily | hashes IPs for limits |
| `ANON_OPERATOR_PRIVATE_KEY` | web (server) | — | registry operator |
| `ANON_ROOT_MAX_AGE_SECONDS` | contract init | `2592000` | §3c |
| `ZEC_UFVK` | zec worker | — | viewing key only |
| `ZEC_LIGHTWALLETD_URL` | zec worker | — | |
| `ZEC_CONFIRMATIONS` | zec worker | `10` | |
| `ZEC_REORG_WINDOW` | zec worker | `100` | also the payout age floor |
| `ZEC_MIN_ZAT` | zec worker | `10000` | below = `dust` |
| `PRIVATE_ASK_ENABLED` | web | `false` | Phase 4 toggle |

---

## §7 Acceptance tests (summary)

Each phase's tests are in its section (§2f, §3f, §4e, §5). A phase is done when every numbered check passes **on `dev.pooter.world` against Base Sepolia**, with the results written in that phase's GRAPEVINE node. Then it is promoted to `main`.

Order: Phase 0 → 1 → 2 → (3 and 4 in either order, independent of each other and of 1–2).

---

## §8 Open risks (say these on the site)

- **Upgradeable owner powers.** `AnonComments`, `MembershipRegistry` and `PrivateBallot` are UUPS. The owner can swap the verifier or the implementation, which means accepting fake proofs or rewriting storage. Mitigate by putting the Safe owner behind a Zodiac Delay module (e.g. 7 days) so every upgrade is public before it lands. Freeze the verifier once the setup is final.
- **The operator can double-register.** `MembershipRegistry.register` is operator-only, so the operator can add commitments it controls and then post or vote as many "members". Mitigate by publishing the commitment list and the eligibility source so anyone can recount. Remove the risk later with onchain eligibility proofs.
- **The operator sees joins.** See §3d.
- **An MO balance fingerprints you.** A 2026 count of the legacy holder list found about 2 real onchain MO holders. An MO-gated anonymity set of 2 is not anonymous. Don't gate Phase 2 on onchain MO alone until the holder count is in the hundreds. Use account holders plus legacy claimants.
- **Small anonymity set at launch.** With few members, timing and writing style identify people. Show the current member count next to "verified member".
- **Relayer timing.** Batching helps, but a relayer that logs in secret breaks Phase 1 entirely. Open-source the relay route and say what it keeps.
- **Smart-wallet seeds.** See §2a. PRF passkeys are recoverable only if they sync. A user on the backup-file path who loses it loses their handles. That is by design, but say it before they opt in.
- **Moderation is UI-only.** Hidden posts stay onchain (§2h). Say so.
- **Typecheck gate.** Until PR #27 merges, no CI workflow runs `tsc`. The pre-commit hook is the only check before merge, and Railway's `next build` type-checks only after merge. Docs-only commits made with `--no-verify` (PR #25 was one) skip it. PR #27 adds typecheck, vitest, lint, `forge build` and `forge test` on pull requests. Phase 1 needs it merged **and** its checks marked required on `dev` in branch protection.
- **Relayer budget exhaustion.** In Phase 1 one person with many IPs can spend the day's relayer cap and pause anonymous posting for everyone until 00:00 UTC (§2h). The cap bounds the cost. Phase 2's per-pseudonym limits are the real fix.
- **`MoralityTipping` is not touched by this spec.** The draft worried that `rescueETH` would drift if `tipper = 0`. That change is dropped (§2e), so the existing `totalEscrowed` accounting is unaffected.

---

## §9 Changes from the first draft (Venice AI, 2026-12-11)

| Draft said | Checked | Now |
|---|---|---|
| Delete `feat/agent-arena` as stale | Active work (node 71, Dec 2026 commits) | Kept. Branch cleanup is out of scope here. |
| Indexer down "since 2026-07-27" | Down since 2026-11-10 15:19 UTC (Railway) | Corrected in §1b |
| Phase 1 gated on the indexer because comments read through it | Comments read straight from the contract | Phase 1 build not gated. Prod rollout of cross-entity views and Phase 2 are (§1b). |
| `dev` broken | Builds from GitHub `dev` and deploys, last on 2026-12-08 | README fixed (§1a) |
| Seed in localStorage | Lost on clear, missing on mobile | EIP-712 derived, with a determinism check (§2a) |
| Phase 1 `pseudonym` sent unsigned | Anyone could post as anyone | Per-thread key signs every post (§2b) |
| Add `pseudonym` to `MoralityComments` | Live upgradeable proxy, storage-layout risk | New `AnonComments` contract (§2d) |
| `anonymous` flag on tips | `tx.from` is public, so it hides nothing | Dropped. Payer privacy = Phase 3 (§2e). |
| Two nullifiers | Correct | Kept, plus domain separation, `MAX_POSTS` and content binding (§3b) |
| Venice key via our proxy for Ask | `ask-log` stores every question | Private route bypasses it, Tier B default (§5) |

## §9b Review of the merged file (Venice AI, 2026-12-12)

| Review said | Checked | Now |
|---|---|---|
| `AnonComments` has no parent/entity check | True. `MoralityComments` requires the parent to exist and share the entity. | Required in both post functions (§2d item 2) |
| No content length cap, relayer gas drain | True. `MoralityComments` caps at 2000 bytes. | 1..2000 bytes (§2d item 1) |
| `mode` not enforced | Implied but not written | Constant per function (§2d item 3) |
| `postProven` self-submission links the wallet | True | UI always relays. Fallback warns (§2d). |
| Store `postIndex` | Useful as a client hint | Stored, display-only, not trusted (§2d item 4) |
| `LessThan(6)` lets a large `postIndex` through | Unsound, but differently: large values fail. The 32 values p-1..p-32 pass, which doubles the cap. | `Num2Bits(5)`, plus a wraparound test (§3b, §3f item 3) |
| `contentHashSq` is dead weight, check 3 is the whole binding | **Declined.** A public input in no constraint isn't bound by a Groth16 proof, so without the squaring the same proof verifies for any `contentHash`. That is also why Semaphore squares its public `signalHash`, which has no private counterpart. | Kept, and both the constraint and check 3 marked security-critical, each with a test (§3b, §3f item 9) |
| ZEC scanner needs `zcash_client_backend`, 1 week is optimistic | Agreed | Rust binary vendoring the crates, spike first, phase now 3–4 weeks (§4b) |
| Reversal after payout | Agreed | Totals can go down. Payouts only from `final` credits (§4b, §4c). |
| No minimum ZEC amount | Agreed | `ZEC_MIN_ZAT`, below = `dust` (§4b) |
| Per-IP 30/day too tight and too weak | Agreed | 100/day plus 20-bit PoW (§2h, §6) |
| WebAuthn PRF on passkey wallets | Partly. We can't call PRF on a smart wallet's own passkey (it belongs to the wallet provider's domain). | PRF on a pooter.world passkey, before the backup file (§2a) |
| No UI section | Agreed | §2g |
| No anti-spam beyond rate limits | Agreed | §2h: PoW, reports, UI-only hiding, slow mode |
| CI never ran `tsc` on PR #25 | True. No workflow runs it. Hook only. | Recorded as a risk with a fix before Phase 1 merges (§8) |

## §9c Review of the revision (Venice AI, 2026-12-12, second pass)

| Review said | Checked | Now |
|---|---|---|
| `contentHashSq` decline is right; `Num2Bits(5)` analysis right | Agreed with our §9b | No change |
| (third pass) Resubmit + random nonce duplicates posts if the retry re-signs | True | Payload signed once, retried verbatim; only the post-deadline retry button re-signs, after asking (§2g) |
| Sequential `handleNonce` breaks two quick posts | True, made worse by random order inside a batch. The suggested high-water window has the same bug. | Unordered nonces: `usedNonce[handle][nonce]`, random 32 bytes (§2d item 5). Deadline now + 1 h. |
| In-memory queue drops posts on deploy | True | Postgres queue + client resubmits until onchain (§6, §2g) |
| No storage gap | Partly. A leaf UUPS contract can append safely; a gap matters once something inherits it. | ERC-7201 namespaced storage + layout diff per upgrade (§2d item 7) |
| No `setRelayer` | True | `setRelayer onlyOwner` + event, not behind the upgrade Delay (§2d item 6) |
| Make `postIndex` public | Agreed, and it leaks nothing the pseudonym doesn't | `pub[5]`, `uint[6]`, trusted stored value (§2d, §3b, §3c) |
| 20-bit PoW is 5–20 s on a phone via WebCrypto | Agreed | Sync `@noble/hashes` in a Web Worker, 18 bits, measure first (§2h) |
| PoW doesn't protect the gas cap | Agreed | Bits scale with spend, 5% cap share per IP-hash, 50/day per handle, stated as a residual risk (§2h, §8) |
| Mine after typing stops | Agreed | Mine on submit (§2h) |
| "Your posts" scan hits `eth_getLogs` range caps | True, and a topic filter on your own handles leaks them to the RPC provider | Read visited threads, match locally, never query by handle. No indexer needed (§2g). |
| ZEC finality by wall clock | The spec said blocks, but not from which tip | `height <= scannedTip - ZEC_REORG_WINDOW`, stalled scanner fails closed (§4b) |
| `MAX_POSTS` param vs hardcoded `Num2Bits(5)` | True | `Post(levels, LOG_MAX_POSTS)`, `Num2Bits(LOG_MAX_POSTS)` (§3b) |
