# `post.circom`: anonymous member post (Phase 2)

Proves "a registered member wrote this post" without revealing which member.
The design is `docs/PRIVACY_SPEC.md` §3a–§3f; that file wins if the two disagree.

```
circuits/
  lib/merkle.circom      MerkleInclusion(levels), shared with vote/vote.circom
  post/post.circom       template Post(levels, LOG_MAX_POSTS); main = Post(20, 5)
  post/build.sh          compile + trusted-setup procedure (documentation, see below)
  post/test/             witness + Groth16 tests (test.sh, run.js)
```

## Inputs

**Private**

| signal | meaning |
|---|---|
| `identityNullifier` | `uint256(keccak256(seed, "pooter.id.nullifier.v1")) % p` (§3a) |
| `identityTrapdoor` | `uint256(keccak256(seed, "pooter.id.trapdoor.v1")) % p` (§3a) |
| `pathElements[20]` | sibling hashes from the member's leaf to the root |
| `pathIndices[20]` | `0` = our node is the left child, `1` = right; constrained to bits |

The leaf is `commitment = Poseidon(identityNullifier, identityTrapdoor)`, the same
commitment `vote.circom` uses, so one registration covers voting and posting.

**Public, in this exact order.** This is `snarkjs`'s `publicSignals` order and must
match `AnonComments.postProven(…, uint[6] pub)`:

| `pub[i]` | signal | computed off-chain as | checked on-chain (§3c) |
|---|---|---|---|
| 0 | `root` | current membership root from `MembershipRegistry` | `registry.knownRoot(pub[0])`, not older than `ROOT_MAX_AGE` |
| 1 | `pseudonym` | `Poseidon(1, identityNullifier, entityExt)` | stored as the post's handle |
| 2 | `postNullifier` | `Poseidon(2, identityNullifier, entityExt, postIndex)` | `!postNullifierSpent[entityHash][pub[2]]` |
| 3 | `entityExt` | `uint256(keccak256(abi.encode(entityHash))) % p` | recomputed from `entityHash` |
| 4 | `contentHash` | `uint256(keccak256(abi.encode(entityHash, parentId, content))) % p` | recomputed from the stored `entityHash`, `parentId`, `content`. **Security-critical** |
| 5 | `postIndex` | the member's next unused index in this thread, `0..31` | `pub[5] < MAX_POSTS` (= 32) |

`p = 21888242871839275222246405745257298683121096186837566765931131071868217303041`
(the BN254 scalar field, `SNARK_SCALAR_FIELD`). `entityHash` is a `bytes32`, so
`abi.encode(entityHash)` is just its 32 bytes and equals `keccak256(entityHash)` in §3c.
`parentId` is `uint256` and `content` is `string` (dynamic, ABI-encoded with offset +
length). In ethers v6:

```js
const abi = AbiCoder.defaultAbiCoder();
const entityExt   = BigInt(keccak256(abi.encode(["bytes32"], [entityHash]))) % P;
const contentHash = BigInt(keccak256(abi.encode(["bytes32","uint256","string"],
                                                [entityHash, parentId, content]))) % P;
```

The constants `1` and `2` are the domain tags `DOMAIN_PSEUDONYM` and `DOMAIN_POST`.
They keep pseudonyms and post nullifiers apart from `vote.circom`'s 2-input
`Poseidon(identityNullifier, externalNullifier)`.

## Constraints

What the circuit enforces:

1. `commitment = Poseidon(identityNullifier, identityTrapdoor)` is in the tree under `root`.
2. `pseudonym === Poseidon(1, identityNullifier, entityExt)`.
3. `postNullifier === Poseidon(2, identityNullifier, entityExt, postIndex)`.
4. `Num2Bits(LOG_MAX_POSTS)(postIndex)`: `postIndex < 32`. Not `LessThan`, which
   lets `p-1 .. p-32` through.
5. `contentHashSq <== contentHash * contentHash`. Security-critical, see below.

Compiled with circom 2.2.2 + circomlib 2.0.5, default optimisation (`--O1`):

```
$ circom post.circom --r1cs --wasm --sym -l ../node_modules
template instances: 218
non-linear constraints: 5733
linear constraints: 6532
public inputs: 6
private inputs: 42
public outputs: 0
wires: 12290
labels: 18647

$ snarkjs r1cs info build/post.r1cs
[INFO]  snarkJS: Curve: bn-128
[INFO]  snarkJS: # of Wires: 12290
[INFO]  snarkJS: # of Constraints: 12265
[INFO]  snarkJS: # of Private Inputs: 42
[INFO]  snarkJS: # of Public Inputs: 6
[INFO]  snarkJS: # of Labels: 18647
[INFO]  snarkJS: # of Outputs: 0
```

and `vote.circom`, for comparison (first time it has been compiled):

```
$ snarkjs r1cs info vote.r1cs
[INFO]  snarkJS: Curve: bn-128
[INFO]  snarkJS: # of Wires: 11464
[INFO]  snarkJS: # of Constraints: 11441
[INFO]  snarkJS: # of Private Inputs: 42
[INFO]  snarkJS: # of Public Inputs: 4
[INFO]  snarkJS: # of Labels: 17313
[INFO]  snarkJS: # of Outputs: 0
```

12,265 constraints needs a 2^14 ptau (16,384). The spec's estimate of about 6k was
the non-linear count: circom's default `--O1` keeps linear constraints. With
`--O2` the totals drop to **5,658** (post) and **5,343** (vote), which fit 2^13 and
should roughly halve proving time. Switching to `--O2` changes the r1cs and so the
zkey and verifier; decide before the ceremony, not after.

## Content binding

`contentHash` (`pub[4]`) appears in no constraint except the squaring. In the
Groth16 maths, a public input that is in no constraint gets a zero verifier
coefficient, and then a proof verifies for **any** value in that slot. The squaring
puts `contentHash` into the circuit so that can't happen.

What the tests found (`test/run.js`, control section): with the squaring deleted,
a tampered `pub[4]` **still fails** verification under snarkjs. `snarkjs groth16
setup` (`src/zkey_new.js`) appends one extra constraint per public input, so every
public input gets a non-zero verifier term whatever the circuit does. Under
snarkjs the squaring is defence in depth, not the only binding. It stays, marked
SECURITY-CRITICAL: it costs one constraint, and binding shouldn't rest on one
setup tool's internals. The control test pins the snarkjs behaviour, so a tool
change that removes it shows up.

The contract half of the binding (§3c check 3, recomputing `pub[4]` from the
stored text) is what ties the number to the actual content. Keep both.

## Tests

```bash
cd circuits && npm install --no-save --no-package-lock \
  circomlib@2.0.5 snarkjs@0.7.5 circomlibjs@0.1.7 ethers@6.13.4
```

```bash
circuits/post/test/test.sh
```

Needs circom 2.x on `PATH`. The packages are installed `--no-save` into
`circuits/node_modules` (gitignored) and aren't added to any `package.json`.
The first run builds a throwaway 2^14 ptau in `test/build/`; the whole first run took
about 3½ minutes in a 4-core cloud box, and later runs reuse the ptau. Everything in `test/build/` is gitignored and
must never be used for a real deployment.

What it checks:

- a valid witness satisfies every R1CS constraint; `postIndex` 31 passes
- `postIndex` 32, `p-1` and `p-32` fail (range check, field wraparound)
- wrong pseudonym, an undomained pseudonym, a nullifier for another index, a wrong
  root, and a non-member all fail
- Groth16 prove/verify: the public signal order is
  `[root, pseudonym, postNullifier, entityExt, contentHash, postIndex]`, a valid proof
  verifies, and changing only `pub[4]` or only `pub[5]` makes verification fail
- control circuit without the squaring: `contentHash` is in no constraint, yet a
  tampered `pub[4]` still fails (see Content binding)

Output from the run on 2026-12-14:

```
── witness tests ──
PASS  valid witness satisfies every R1CS constraint
PASS  postIndex 31 (MAX_POSTS-1) passes
PASS  postIndex 32 fails (range check)  [Error: Assert Failed. Error in template Num2Bits_216 line: 38]
PASS  postIndex p-1 fails (field wraparound)  [Error: Assert Failed. Error in template Num2Bits_216 line: 38]
PASS  postIndex p-32 fails (field wraparound)  [Error: Assert Failed. Error in template Num2Bits_216 line: 38]
PASS  wrong pseudonym (other thread's) fails  [Error: Assert Failed. Error in template Post_217 line: 69]
PASS  pseudonym without domain tag (vote-nullifier shape) fails  [Error: Assert Failed. Error in template Post_217 line: 69]
PASS  postNullifier for a different postIndex fails  [Error: Assert Failed. Error in template Post_217 line: 77]
PASS  wrong root fails  [Error: Assert Failed. Error in template Post_217 line: 62]
PASS  non-member (wrong trapdoor) fails  [Error: Assert Failed. Error in template Post_217 line: 62]
── Groth16 prove/verify (throwaway ptau 2^14) ──
PASS  public signal order = [root, pseudonym, postNullifier, entityExt, contentHash, postIndex]
PASS  valid proof verifies
PASS  changing ONLY pub[4] (contentHash) makes verification FAIL
PASS  changing ONLY pub[5] (postIndex) makes verification FAIL
── control: same circuit with the contentHash squaring deleted ──
PASS  control: contentHash (wire 5) appears in no R1CS constraint
PASS  control: valid proof verifies
PASS  control: tampered pub[4] still FAILS without the squaring (snarkjs setup binds public inputs itself)
ALL TESTS PASSED
```

## `vote.r1cs` unchanged by the move to `lib/merkle.circom`

`MerkleInclusion` moved out of `vote/vote.circom` byte for byte. `vote.circom` was
compiled before and after with the same command (`circom vote.circom --r1cs --wasm
--sym -l ../node_modules`, circom 2.2.2, circomlib 2.0.5):

```
c64576080c6383d71955bca53b507c4a793dd13ebc167000864d2cb8ef451b7b  before/vote.r1cs
c64576080c6383d71955bca53b507c4a793dd13ebc167000864d2cb8ef451b7b  after/vote.r1cs
d43f38ef5aaf39d51f3bd1eb7dbd45a6b250ecbe12399318c69497217451f764  before/vote.sym
d43f38ef5aaf39d51f3bd1eb7dbd45a6b250ecbe12399318c69497217451f764  after/vote.sym
```

`cmp` reports the r1cs files identical. The `.wasm` witness generator differs, which
is expected: it doesn't affect the r1cs, the zkey or the verifier.

## Build and trusted setup

`build.sh` documents the production procedure. It isn't run in CI, and nothing it
writes is committed:

```bash
./build.sh compile
```

```bash
./build.sh setup
```

```bash
./build.sh contribute 1 "Hugo"
```

```bash
./build.sh contribute 2 "co-op member"
```

```bash
./build.sh contribute 3 "outside reviewer"
```

```bash
BEACON=<future block hash> BEACON_LAST=3 ./build.sh finalize
```

`compile` builds the r1cs, wasm and sym and prints `r1cs info`. `setup` checks the
ptau's published blake2b and runs `groth16 setup`. The three `contribute` runs are
for independent people, on their own machines. `finalize` applies the beacon, runs
`zkey verify` and exports the verification key and `contracts/src/PostVerifier.sol`.

- ptau: `powersOfTau28_hez_final_14.ptau`, blake2b-512 `eeefbcf7…7a831c1` (snarkjs
  README). **On 2026-12-14 both published URLs for it returned 403/404.** Get it from
  a mirror you trust; the hash check still applies. Or switch to PSE's
  `ppot_0080_14.ptau` (reachable today) by overriding `PTAU_FILE`, `PTAU_URL` and
  `PTAU_B2SUM` with its *published* values. That is a decision for the owner.
- The exported contract is renamed `PostVerifier` so it can't collide with the
  recovery verifier `Groth16Verifier.sol`. Its `verifyProof` takes `uint[6]`.
- Publish every contribution hash and the beacon value with the deployment record.

The whole flow was dry-run with a throwaway ptau (setup → 3 contributions → beacon
→ `ZKey Ok!` → export). The exported verifier wasn't kept.
