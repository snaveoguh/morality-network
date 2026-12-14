// Witness + Groth16 tests for post.circom. Run via ./test.sh (compiles first).
//
// Every artifact here (ptau, zkeys) is THROWAWAY: generated locally from
// Math.random-grade entropy, gitignored, and useless for production.
"use strict";

const path = require("path");
const fs = require("fs");
const snarkjs = require("snarkjs");
const { buildPoseidon } = require("circomlibjs");
const { keccak256, AbiCoder, toUtf8Bytes, hexlify, randomBytes } = require("ethers");

const P = 21888242871839275222246405745257298683121096186837566765931131071868217303041n;
const LEVELS = 20;
const LOG_MAX_POSTS = 5;
const BUILD = path.join(__dirname, "build");
const abi = AbiCoder.defaultAbiCoder();

let failures = 0;
function ok(cond, msg) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${msg}`);
  if (!cond) failures++;
}

async function expectWitnessFails(wasm, input, msg) {
  try {
    await snarkjs.wtns.calculate(input, wasm, { type: "mem" });
    ok(false, `${msg} (witness was generated)`);
  } catch (e) {
    const why = String(e.message || e).split("\n")[0].slice(0, 90);
    ok(true, `${msg}  [${why}]`);
  }
}

async function main() {
  const poseidon = await buildPoseidon();
  const H = (xs) => poseidon.F.toObject(poseidon(xs));

  // ── Identity (random, like the client derives from its seed) ─────────────
  const rand = () => BigInt(hexlify(randomBytes(31)));
  const identityNullifier = rand();
  const identityTrapdoor = rand();
  const commitment = H([identityNullifier, identityTrapdoor]);

  // ── Sparse depth-20 tree: our leaf at index 5 next to two other members ──
  const zeros = [0n];
  for (let i = 0; i < LEVELS; i++) zeros.push(H([zeros[i], zeros[i]]));
  const leaves = new Map([[4n, rand()], [5n, commitment], [6n, rand()]]);
  let level = leaves;
  const pathElements = [];
  const pathIndices = [];
  let idx = 5n;
  for (let d = 0; d < LEVELS; d++) {
    const sib = idx ^ 1n;
    pathElements.push((level.get(sib) ?? zeros[d]).toString());
    pathIndices.push(Number(idx & 1n));
    const next = new Map();
    for (const k of level.keys()) {
      const parent = k >> 1n;
      if (next.has(parent)) continue;
      const l = level.get(parent * 2n) ?? zeros[d];
      const r = level.get(parent * 2n + 1n) ?? zeros[d];
      next.set(parent, H([l, r]));
    }
    level = next;
    idx >>= 1n;
  }
  const root = level.get(0n);

  // ── Public values, computed exactly as AnonComments.postProven checks them ─
  const entityHash = keccak256(toUtf8Bytes("https://example.com/some-article"));
  const parentId = 0n;
  const content = "hello from a verified member";
  const entityExt = BigInt(keccak256(abi.encode(["bytes32"], [entityHash]))) % P;
  const contentHash =
    BigInt(keccak256(abi.encode(["bytes32", "uint256", "string"], [entityHash, parentId, content]))) % P;
  const postIndex = 3n;
  const pseudonym = H([1n, identityNullifier, entityExt]);
  const postNullifier = H([2n, identityNullifier, entityExt, postIndex]);

  const input = {
    identityNullifier: identityNullifier.toString(),
    identityTrapdoor: identityTrapdoor.toString(),
    pathElements,
    pathIndices,
    root: root.toString(),
    pseudonym: pseudonym.toString(),
    postNullifier: postNullifier.toString(),
    entityExt: entityExt.toString(),
    contentHash: contentHash.toString(),
    postIndex: postIndex.toString(),
  };
  const withIndex = (i) => ({
    ...input,
    postIndex: i.toString(),
    postNullifier: H([2n, identityNullifier, entityExt, i % P]).toString(),
  });

  const wasm = path.join(BUILD, "post_js", "post.wasm");
  const r1cs = path.join(BUILD, "post.r1cs");

  console.log("\n── witness tests ──");
  const wtns = { type: "mem" };
  await snarkjs.wtns.calculate(input, wasm, wtns);
  ok(await snarkjs.wtns.check(r1cs, wtns, null), "valid witness satisfies every R1CS constraint");

  const w31 = { type: "mem" };
  await snarkjs.wtns.calculate(withIndex(31n), wasm, w31);
  ok(await snarkjs.wtns.check(r1cs, w31, null), "postIndex 31 (MAX_POSTS-1) passes");

  await expectWitnessFails(wasm, withIndex(32n), "postIndex 32 fails (range check)");
  await expectWitnessFails(wasm, withIndex(P - 1n), "postIndex p-1 fails (field wraparound)");
  await expectWitnessFails(wasm, withIndex(P - 32n), "postIndex p-32 fails (field wraparound)");
  await expectWitnessFails(
    wasm,
    { ...input, pseudonym: H([1n, identityNullifier, entityExt + 1n]).toString() },
    "wrong pseudonym (other thread's) fails",
  );
  await expectWitnessFails(
    wasm,
    { ...input, pseudonym: H([identityNullifier, entityExt]).toString() },
    "pseudonym without domain tag (vote-nullifier shape) fails",
  );
  await expectWitnessFails(
    wasm,
    { ...input, postNullifier: H([2n, identityNullifier, entityExt, 4n]).toString() },
    "postNullifier for a different postIndex fails",
  );
  await expectWitnessFails(wasm, { ...input, root: (root + 1n).toString() }, "wrong root fails");
  await expectWitnessFails(
    wasm,
    { ...input, identityTrapdoor: (identityTrapdoor + 1n).toString() },
    "non-member (wrong trapdoor) fails",
  );

  console.log("\n── Groth16 prove/verify (throwaway ptau 2^14) ──");
  const curve = await snarkjs.curves.getCurveFromName("bn128");
  const ptau0 = path.join(BUILD, "throwaway_0.ptau");
  const ptau1 = path.join(BUILD, "throwaway_1.ptau");
  const ptau = path.join(BUILD, "throwaway_final.ptau");
  if (!fs.existsSync(ptau)) {
    console.log("  generating throwaway ptau (one-off, cached in test/build/)...");
    await snarkjs.powersOfTau.newAccumulator(curve, 14, ptau0);
    await snarkjs.powersOfTau.contribute(ptau0, ptau1, "throwaway", hexlify(randomBytes(32)));
    await snarkjs.powersOfTau.preparePhase2(ptau1, ptau);
    fs.rmSync(ptau0);
    fs.rmSync(ptau1);
  }

  async function setup(r1csFile, name) {
    const z0 = path.join(BUILD, `${name}_0.zkey`);
    const z1 = path.join(BUILD, `${name}_final.zkey`);
    await snarkjs.zKey.newZKey(r1csFile, ptau, z0);
    await snarkjs.zKey.contribute(z0, z1, "throwaway", hexlify(randomBytes(32)));
    return { zkey: z1, vk: await snarkjs.zKey.exportVerificationKey(z1) };
  }

  const tamper = (pub, i, v) => pub.map((x, j) => (j === i ? v.toString() : x));
  const otherContentHash =
    BigInt(keccak256(abi.encode(["bytes32", "uint256", "string"], [entityHash, parentId, "different text"]))) % P;

  const real = await setup(r1cs, "post");
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, wasm, real.zkey);
  ok(
    JSON.stringify(publicSignals) ===
      JSON.stringify([root, pseudonym, postNullifier, entityExt, contentHash, postIndex].map(String)),
    "public signal order = [root, pseudonym, postNullifier, entityExt, contentHash, postIndex]",
  );
  ok(await snarkjs.groth16.verify(real.vk, publicSignals, proof), "valid proof verifies");
  ok(
    !(await snarkjs.groth16.verify(real.vk, tamper(publicSignals, 4, otherContentHash), proof)),
    "changing ONLY pub[4] (contentHash) makes verification FAIL",
  );
  ok(
    !(await snarkjs.groth16.verify(real.vk, tamper(publicSignals, 5, 4n), proof)),
    "changing ONLY pub[5] (postIndex) makes verification FAIL",
  );

  // Control: the same circuit with the squaring deleted. Finding (2026-12-14):
  // snarkjs's groth16 setup (zkey_new.js) appends one constraint per public
  // input, so even an unconstrained public input gets a non-zero IC term and
  // tampering it still FAILS verification. The squaring is therefore defence
  // in depth under snarkjs, not the only binding. This test pins that
  // behaviour: if it ever flips (tampered pub[4] verifies on the control), a
  // tool upgrade removed the setup-side binding and the squaring is then the
  // only thing protecting contentHash.
  console.log("\n── control: same circuit with the contentHash squaring deleted ──");
  const nosqR1cs = path.join(BUILD, "nosq", "post_nosq.r1cs");
  const nosqWasm = path.join(BUILD, "nosq", "post_nosq_js", "post_nosq.wasm");
  const nosqJson = await snarkjs.r1cs.exportJson(nosqR1cs);
  const used = new Set();
  for (const c of nosqJson.constraints) for (const lc of c) for (const k in lc) used.add(Number(k));
  ok(!used.has(5), "control: contentHash (wire 5) appears in no R1CS constraint");
  const ctl = await setup(nosqR1cs, "post_nosq");
  const c = await snarkjs.groth16.fullProve(input, nosqWasm, ctl.zkey);
  ok(await snarkjs.groth16.verify(ctl.vk, c.publicSignals, c.proof), "control: valid proof verifies");
  ok(
    !(await snarkjs.groth16.verify(ctl.vk, tamper(c.publicSignals, 4, otherContentHash), c.proof)),
    "control: tampered pub[4] still FAILS without the squaring (snarkjs setup binds public inputs itself)",
  );

  await curve.terminate();
  console.log(failures === 0 ? "\nALL TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
