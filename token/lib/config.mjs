// Shared setup for the MO token scripts.
//
// DEVNET ONLY. Every script goes through `connect()`, which refuses any cluster
// but devnet/localnet: mainnet waits for legal sign-off (docs/MO_TOKEN_SPEC.md).
// Keys are generated here for devnet and kept in token/.keys/ (git-ignored).
// No real key ever goes in this folder.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const KEYS_DIR = path.join(ROOT, ".keys");
export const OUT_DIR = path.join(ROOT, "out");
const STATE_FILE = path.join(KEYS_DIR, "devnet-state.json");

/** Token settings. Placeholders until the whitepaper figures are confirmed. */
export const MO = {
  decimals: 9,
  supply: 2_814_064n * 10n ** 9n * 10n, // [PLACEHOLDER] 10× the legacy ledger total
  feeBps: 200, // 2% launch fee; steps down to 1% by the published rule (docs/MO_REWARDS_FORMULA.md)
  maxFee: 1_000_000n * 10n ** 9n, // cap per transfer, in base units
  // Where harvested MO fees go (basis points, sum 10_000). Rewards are paid in MO from here.
  split: { rewards: 5_000, treasury: 4_000, liquidity: 1_000 },
};

/** ZEC has 8 decimals; the devnet stand-in matches. */
export const ZEC_DECIMALS = 8;

const ALLOWED = new Set(["devnet", "localnet"]);

export function cluster() {
  const c = process.env.MO_CLUSTER ?? "devnet";
  if (!ALLOWED.has(c)) {
    throw new Error(`Refusing cluster "${c}": devnet/localnet only until legal sign-off.`);
  }
  return c;
}

export function connect() {
  const c = cluster();
  const url = c === "localnet" ? "http://127.0.0.1:8899" : process.env.MO_RPC_URL ?? "https://api.devnet.solana.com";
  if (/mainnet/i.test(url)) throw new Error("Refusing a mainnet RPC URL.");
  return new Connection(url, "confirmed");
}

/** Load a named devnet keypair, creating it on first use. */
export function keypair(name) {
  fs.mkdirSync(KEYS_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(KEYS_DIR, `${name}.json`);
  if (!fs.existsSync(file)) {
    const kp = Keypair.generate();
    fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
    return kp;
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

export function readState() {
  return fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {};
}

export function writeState(patch) {
  fs.mkdirSync(KEYS_DIR, { recursive: true, mode: 0o700 });
  const next = { ...readState(), ...patch };
  fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2));
  return next;
}

/** Make sure a devnet account has SOL for fees (airdrop; devnet faucets rate-limit). */
export async function ensureSol(conn, pubkey, min = 0.5) {
  const bal = await conn.getBalance(pubkey);
  if (bal >= min * LAMPORTS_PER_SOL) return bal;
  try {
    const sig = await conn.requestAirdrop(pubkey, 1 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
  } catch (err) {
    // The public devnet RPC no longer airdrops to scripts.
    throw new Error(
      `${pubkey.toBase58()} has ${bal / LAMPORTS_PER_SOL} SOL and the RPC airdrop failed (${err.message.split("\n")[0]}).\n` +
        `Fund it by hand at https://faucet.solana.com (devnet, 1–5 SOL), then run again.`,
    );
  }
  return conn.getBalance(pubkey);
}

export function writeOut(name, data) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, name);
  fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  return file;
}

export const fmt = (raw, decimals) => {
  const s = raw.toString().padStart(decimals + 1, "0");
  return `${s.slice(0, -decimals)}.${s.slice(-decimals).replace(/0+$/, "") || "0"}`;
};

/** Rewards ledger: pool balance, week counter, pause flag and per-account carried/bond/ZEC queue. */
const LEDGER_FILE = path.join(OUT_DIR, "rewards-ledger.json");
export function readLedger() {
  return fs.existsSync(LEDGER_FILE)
    ? JSON.parse(fs.readFileSync(LEDGER_FILE, "utf8"))
    : { weekNo: 0, paused: false, pool: "0", accounts: {} };
}
export function writeLedger(ledger) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(LEDGER_FILE, JSON.stringify(ledger, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
}
