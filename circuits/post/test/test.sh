#!/bin/bash
# Witness + Groth16 tamper tests for post.circom. See ../README.md "Tests".
# Needs circom 2.x on PATH and, in circuits/node_modules (not committed, not
# in any package.json):
#   (cd circuits && npm install --no-save --no-package-lock \
#       circomlib@2.0.5 snarkjs@0.7.5 circomlibjs@0.1.7 ethers@6.13.4)
set -euo pipefail
cd "$(dirname "$0")"
OUT=build
mkdir -p "$OUT/nosq"

echo "[1/3] compile post.circom"
circom ../post.circom --r1cs --wasm -l ../../node_modules -o "$OUT" >/dev/null

# Control circuit: identical except the SECURITY-CRITICAL squaring line is
# deleted, to check whether anything besides the squaring binds contentHash
# (it does under snarkjs; see run.js and ../README.md "Content binding").
echo "[2/3] compile control circuit (contentHash squaring removed)"
grep -v 'contentHashSq' ../post.circom \
  | sed 's#"../lib/merkle.circom"#"../../../../lib/merkle.circom"#' > "$OUT/nosq/post_nosq.circom"
if grep -q contentHashSq "$OUT/nosq/post_nosq.circom"; then echo "control strip failed"; exit 1; fi
circom "$OUT/nosq/post_nosq.circom" --r1cs --wasm -l ../../node_modules -o "$OUT/nosq" >/dev/null

echo "[3/3] run tests"
node run.js
