pragma circom 2.1.6;

// ============================================================================
// merkle.circom — shared Poseidon Merkle inclusion template
//
// Moved verbatim from circuits/vote/vote.circom (body unchanged) so that
// vote.circom and post/post.circom use the same code. vote.r1cs is
// byte-identical before and after the move (see circuits/post/README.md).
//
// Requires circomlib on the include path: circom ... -l <dir containing circomlib>
// ============================================================================

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/mux1.circom";

// Standard Poseidon Merkle inclusion proof over a depth-`levels` tree.
template MerkleInclusion(levels) {
    signal input leaf;
    signal input pathElements[levels];
    signal input pathIndices[levels]; // 0 = leaf on the left, 1 = on the right
    signal output root;

    signal hashes[levels + 1];
    hashes[0] <== leaf;

    component hashers[levels];
    component muxL[levels];
    component muxR[levels];

    for (var i = 0; i < levels; i++) {
        // pathIndices must be bits
        pathIndices[i] * (1 - pathIndices[i]) === 0;

        muxL[i] = Mux1();
        muxL[i].c[0] <== hashes[i];
        muxL[i].c[1] <== pathElements[i];
        muxL[i].s <== pathIndices[i];

        muxR[i] = Mux1();
        muxR[i].c[0] <== pathElements[i];
        muxR[i].c[1] <== hashes[i];
        muxR[i].s <== pathIndices[i];

        hashers[i] = Poseidon(2);
        hashers[i].inputs[0] <== muxL[i].out;
        hashers[i].inputs[1] <== muxR[i].out;
        hashes[i + 1] <== hashers[i].out;
    }

    root <== hashes[levels];
}
