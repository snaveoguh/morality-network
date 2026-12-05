// 02. Devnet stand-in for ZEC on Solana (8 decimals, classic SPL token).
//     On mainnet this is replaced by whichever bridged ZEC has real liquidity (spec: "To confirm").

import { PublicKey } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotent, createMint } from "@solana/spl-token";
import { ZEC_DECIMALS, connect, ensureSol, keypair, readState, writeState } from "../lib/config.mjs";

const conn = connect();
const treasury = keypair("treasury");
await ensureSol(conn, treasury.publicKey);
let state = readState();

if (!state.zecMint) {
  const mint = await createMint(conn, treasury, treasury.publicKey, null, ZEC_DECIMALS);
  state = writeState({ zecMint: mint.toBase58() });
  console.log(`Created stand-in ZEC mint ${state.zecMint}`);
}
const ata = await createAssociatedTokenAccountIdempotent(conn, treasury, new PublicKey(state.zecMint), treasury.publicKey);
writeState({ treasuryZecAccount: ata.toBase58() });
console.log({ zecMint: state.zecMint, treasuryZecAccount: ata.toBase58() });
