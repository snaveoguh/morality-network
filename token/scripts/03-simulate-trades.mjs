// 03. Move MO between test wallets so the transfer fee is withheld in their accounts.
//     treasury → alice → bob, each with transferCheckedWithFee. The treasury pays all SOL fees.
//
//     npm run trade -- [amount, default 1000]

import { PublicKey } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotent,
  getAccount,
  getTransferFeeAmount,
  transferCheckedWithFee,
} from "@solana/spl-token";
import { MO, connect, ensureSol, fmt, keypair, readState } from "../lib/config.mjs";
import { toUnits, transferFee } from "../lib/fees.mjs";

const conn = connect();
const treasury = keypair("treasury");
await ensureSol(conn, treasury.publicKey);
const state = readState();
if (!state.moMint) throw new Error("Run `npm run mint` first.");
const mint = new PublicKey(state.moMint);
const amount = toUnits(process.argv[2] ?? "1000", MO.decimals);

const ata = (owner) => createAssociatedTokenAccountIdempotent(conn, treasury, mint, owner, {}, TOKEN_2022_PROGRAM_ID);
const alice = keypair("alice");
const bob = keypair("bob");
const [tAta, aAta, bAta] = [await ata(treasury.publicKey), await ata(alice.publicKey), await ata(bob.publicKey)];

async function send(from, fromAta, toAta, owner, amt) {
  const fee = transferFee(amt, MO.feeBps, MO.maxFee);
  const sig = await transferCheckedWithFee(conn, treasury, fromAta, mint, toAta, owner, amt, MO.decimals, fee, [], {}, TOKEN_2022_PROGRAM_ID);
  console.log(`${from}: sent ${fmt(amt, MO.decimals)} MO, fee ${fmt(fee, MO.decimals)}\n  tx ${sig}`);
}

await send("treasury → alice", tAta, aAta, treasury, amount);
await send("alice → bob", aAta, bAta, alice, amount / 2n);

for (const [name, addr] of [["alice", aAta], ["bob", bAta]]) {
  const acc = await getAccount(conn, addr, "confirmed", TOKEN_2022_PROGRAM_ID);
  console.log(`${name}: balance ${fmt(acc.amount, MO.decimals)}, withheld fee ${fmt(getTransferFeeAmount(acc)?.withheldAmount ?? 0n, MO.decimals)}`);
}
