pragma circom 2.1.6;

// ============================================================================
// post.circom — anonymous member post (Phase 2, docs/PRIVACY_SPEC.md §3b)
//
// Proves, without revealing which member wrote the post:
//   1. MEMBERSHIP  — Poseidon(identityNullifier, identityTrapdoor) is a leaf of
//                    the membership Merkle tree under `root`.
//   2. PSEUDONYM   — pseudonym = Poseidon(1, identityNullifier, entityExt):
//                    stable per member per thread, different across threads.
//   3. NULLIFIER   — postNullifier = Poseidon(2, identityNullifier, entityExt,
//                    postIndex): single use, checked by AnonComments.
//   4. RATE LIMIT  — postIndex < 2^LOG_MAX_POSTS (Num2Bits range check).
//   5. CONTENT     — contentHash is bound into the proof (see SECURITY-CRITICAL).
//
// Domain constants 1 and 2 keep pseudonyms and post nullifiers apart from
// vote.circom's 2-input nullifier Poseidon(identityNullifier, externalNullifier).
//
// Public signals (order matters — must match AnonComments.postProven pub[0..5]):
//   [0] root
//   [1] pseudonym
//   [2] postNullifier
//   [3] entityExt    = uint256(keccak256(abi.encode(entityHash))) % p
//   [4] contentHash  = uint256(keccak256(abi.encode(entityHash, parentId, content))) % p
//   [5] postIndex    0 .. 2^LOG_MAX_POSTS - 1
//
// Build: see ./build.sh and ./README.md
//   circom post.circom --r1cs --wasm --sym -l ../node_modules
// ============================================================================

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "../lib/merkle.circom"; // MerkleInclusion(levels)

template Post(levels, LOG_MAX_POSTS) {
    // Private inputs — the identity + its Merkle path
    signal input identityNullifier;
    signal input identityTrapdoor;
    signal input pathElements[levels];
    signal input pathIndices[levels];

    // Public inputs (order = AnonComments.postProven pub[0..5])
    signal input root;          // [0]
    signal input pseudonym;     // [1]
    signal input postNullifier; // [2]
    signal input entityExt;     // [3]
    signal input contentHash;   // [4]
    signal input postIndex;     // [5]

    // 1. Identity commitment — same as vote.circom, so one registration covers both
    component commitment = Poseidon(2);
    commitment.inputs[0] <== identityNullifier;
    commitment.inputs[1] <== identityTrapdoor;

    // 2. Merkle membership of the commitment
    component tree = MerkleInclusion(levels);
    tree.leaf <== commitment.out;
    for (var i = 0; i < levels; i++) {
        tree.pathElements[i] <== pathElements[i];
        tree.pathIndices[i] <== pathIndices[i];
    }
    tree.root === root;

    // 3. Pseudonym: DOMAIN_PSEUDONYM = 1
    component pseudonymHash = Poseidon(3);
    pseudonymHash.inputs[0] <== 1;
    pseudonymHash.inputs[1] <== identityNullifier;
    pseudonymHash.inputs[2] <== entityExt;
    pseudonymHash.out === pseudonym;

    // 4. Post nullifier: DOMAIN_POST = 2
    component nullifierHash = Poseidon(4);
    nullifierHash.inputs[0] <== 2;
    nullifierHash.inputs[1] <== identityNullifier;
    nullifierHash.inputs[2] <== entityExt;
    nullifierHash.inputs[3] <== postIndex;
    nullifierHash.out === postNullifier;

    // 5. postIndex in 0 .. 2^LOG_MAX_POSTS - 1.
    // Num2Bits constrains the bits to sum to postIndex exactly, so field
    // elements like p-1 have no valid decomposition. Do NOT replace with
    // LessThan(n): it assumes inputs < 2^n and lets p-1 .. p-32 through.
    component postIndexBits = Num2Bits(LOG_MAX_POSTS);
    postIndexBits.in <== postIndex;

    // 6. SECURITY-CRITICAL — do not remove as "dead weight".
    // contentHash has no other use in this circuit; this squaring is the only
    // circuit constraint that touches it. A Groth16 public input in no
    // constraint would have a zero verifier coefficient, so a proof would
    // verify for ANY value in pub[4] and a relayer could swap in other text.
    // snarkjs's `groth16 setup` happens to prevent that on its own (it appends
    // one extra constraint per public input, so test/run.js's control circuit
    // without this line still rejects a tampered pub[4]), but binding must not
    // depend on one setup tool's implementation detail. Same reason Semaphore
    // squares its public signalHash. Tested in test/run.js; spec §3b / §3f.9.
    signal contentHashSq;
    contentHashSq <== contentHash * contentHash;
}

// Depth 20 (same as vote.circom) ≈ 1M members; LOG_MAX_POSTS 5 → 32 posts per member per thread.
component main {public [root, pseudonym, postNullifier, entityExt, contentHash, postIndex]} = Post(20, 5);
