#!/bin/bash
set -euo pipefail

# ─────────────────────────────────────────────────────────────────────
# Anonymous member post (post.circom) — Circuit Build & Trusted Setup
#
# DOCUMENTATION OF THE PRODUCTION PROCEDURE. Nothing this script produces
# is committed (circuits/.gitignore), and the verifier it exports is only
# real once ≥3 independent people have contributed (docs/PRIVACY_SPEC.md §3e).
#
# Prerequisites (same toolchain as circuits/password-recovery/build.sh):
#   circom 2.x on PATH           (tested with 2.2.2)
#   snarkjs                      (npm install -g snarkjs, tested 0.7.5)
#   circomlib in circuits/node_modules (installed below if missing;
#     --no-save, so no package.json is added to the repo)
#
# Usage:
#   ./build.sh compile                 # steps 1–2: r1cs/wasm/sym + info
#   ./build.sh setup                   # step 3–4: ptau check + _0000.zkey
#   ./build.sh contribute <n> <name>   # step 5: one phase-2 contribution
#   ./build.sh finalize                # steps 6–8: beacon, verify, export
#
# Ceremony flow (each contributor on their own machine, passing the
# latest zkey along; publish every contribution hash snarkjs prints):
#   ./build.sh compile && ./build.sh setup          # coordinator
#   ./build.sh contribute 1 "Hugo"                  # contributor 1
#   ./build.sh contribute 2 "<co-op member>"        # contributor 2
#   ./build.sh contribute 3 "<outside reviewer>"    # contributor 3
#   BEACON=<public randomness, e.g. a future block hash> \
#     BEACON_LAST=3 ./build.sh finalize             # coordinator
# ─────────────────────────────────────────────────────────────────────

cd "$(dirname "$0")"

CIRCUIT_NAME="post"
BUILD_DIR="build"
CIRCOMLIB_DIR="../node_modules"           # resolves `include "circomlib/..."`
CONTRACTS_DIR="../../contracts/src"
VERIFIER_OUT="${VERIFIER_OUT:-$CONTRACTS_DIR/PostVerifier.sol}"  # NOT Groth16Verifier.sol (recovery)

# Hermez powers of tau, 2^14 = 16,384 constraints (post.r1cs is 12,265).
# blake2b-512 published in the snarkjs README.
# NOTE 2026-12-14: both known URLs for this file (Hermez S3 and the snarkjs
# README's storage.googleapis.com/zkevm link) answer 403/404. Fetch it from a
# mirror you trust, put it at $BUILD_DIR/$PTAU_FILE, and the hash check below
# still applies. To use a different ceremony (e.g. PSE perpetual powers of tau
# ppot_0080_14.ptau), override all three variables with its published values.
PTAU_FILE="${PTAU_FILE:-powersOfTau28_hez_final_14.ptau}"
PTAU_URL="${PTAU_URL:-https://storage.googleapis.com/zkevm/ptau/powersOfTau28_hez_final_14.ptau}"
PTAU_B2SUM="${PTAU_B2SUM:-eeefbcf7c3803b523c94112023c7ff89558f9b8e0cf5d6cdcba3ade60f168af4a181c9c21774b94fbae6c90411995f7d854d02ebd93fb66043dbb06f17a831c1}"

mkdir -p "$BUILD_DIR"

compile() {
    if [ ! -d "$CIRCOMLIB_DIR/circomlib" ]; then
        echo "[0] Installing circomlib into circuits/node_modules (--no-save)..."
        (cd .. && npm install --no-save --no-package-lock circomlib@2.0.5)
    fi

    echo "[1] Compiling circuit..."
    circom "$CIRCUIT_NAME.circom" \
        --r1cs --wasm --sym \
        -l "$CIRCOMLIB_DIR" \
        -o "$BUILD_DIR"

    echo "[2] R1CS info (paste into README.md if it changed):"
    snarkjs r1cs info "$BUILD_DIR/$CIRCUIT_NAME.r1cs"
}

setup() {
    echo "[3] Powers of tau..."
    if [ ! -f "$BUILD_DIR/$PTAU_FILE" ]; then
        curl -fL -o "$BUILD_DIR/$PTAU_FILE" "$PTAU_URL"
    fi
    actual="$(b2sum "$BUILD_DIR/$PTAU_FILE" | awk '{print $1}')"
    if [ "$actual" != "$PTAU_B2SUM" ]; then
        echo "  ptau blake2b MISMATCH"
        echo "    expected $PTAU_B2SUM"
        echo "    got      $actual"
        exit 1
    fi
    echo "  ptau blake2b OK"
    snarkjs powersoftau verify "$BUILD_DIR/$PTAU_FILE"

    echo "[4] Groth16 setup → ${CIRCUIT_NAME}_0000.zkey"
    snarkjs groth16 setup \
        "$BUILD_DIR/$CIRCUIT_NAME.r1cs" \
        "$BUILD_DIR/$PTAU_FILE" \
        "$BUILD_DIR/${CIRCUIT_NAME}_0000.zkey"
}

contribute() {
    local n="$1" name="$2"
    local prev
    prev="$(printf '%s/%s_%04d.zkey' "$BUILD_DIR" "$CIRCUIT_NAME" $((n - 1)))"
    local next
    next="$(printf '%s/%s_%04d.zkey' "$BUILD_DIR" "$CIRCUIT_NAME" "$n")"
    echo "[5] Contribution $n by $name: $prev → $next"
    # No -e: snarkjs prompts for entropy, so it never lands in shell history
    # or this script. Contributors should type it and then forget it.
    snarkjs zkey contribute "$prev" "$next" --name="$name" -v
    echo "  Publish the 'Contribution Hash' printed above in the ceremony transcript."
}

finalize() {
    : "${BEACON:?set BEACON to public randomness fixed in advance (e.g. a future block hash, hex)}"
    : "${BEACON_LAST:?set BEACON_LAST to the number of the last contribution}"
    local last
    last="$(printf '%s/%s_%04d.zkey' "$BUILD_DIR" "$CIRCUIT_NAME" "$BEACON_LAST")"

    echo "[6] Random beacon on $last"
    snarkjs zkey beacon "$last" "$BUILD_DIR/${CIRCUIT_NAME}_final.zkey" \
        "$BEACON" 10 -n="Final beacon"

    echo "[7] Verify the full transcript against r1cs + ptau"
    snarkjs zkey verify \
        "$BUILD_DIR/$CIRCUIT_NAME.r1cs" \
        "$BUILD_DIR/$PTAU_FILE" \
        "$BUILD_DIR/${CIRCUIT_NAME}_final.zkey"

    echo "[8] Export verification key + Solidity verifier"
    snarkjs zkey export verificationkey \
        "$BUILD_DIR/${CIRCUIT_NAME}_final.zkey" \
        "$BUILD_DIR/verification_key.json"
    snarkjs zkey export solidityverifier \
        "$BUILD_DIR/${CIRCUIT_NAME}_final.zkey" \
        "$VERIFIER_OUT"
    # snarkjs names the contract Groth16Verifier; rename so it can't collide
    # with the recovery verifier in contracts/src/Groth16Verifier.sol.
    sed -i.bak 's/contract Groth16Verifier/contract PostVerifier/' "$VERIFIER_OUT" && rm -f "$VERIFIER_OUT.bak"
    echo "  Written: $VERIFIER_OUT (verifyProof takes uint[6] = AnonComments pub[0..5])"
}

case "${1:-}" in
    compile)    compile ;;
    setup)      setup ;;
    contribute) contribute "${2:?contribution number}" "${3:?contributor name}" ;;
    finalize)   finalize ;;
    *) sed -n '2,30p' "$0"; exit 1 ;;
esac
