// 01. Create the MO mint on devnet: Token-2022 with a transfer fee, no freeze authority.
//     Mints the full supply to the treasury. `--revoke` then removes the mint authority,
//     fixing the supply for good (what mainnet will do).
//
//     npm run mint            create mint + supply (idempotent: reuses state if present)
//     npm run mint -- --revoke

import { Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  AuthorityType,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  createAssociatedTokenAccountIdempotent,
  createInitializeMintInstruction,
  createInitializeTransferFeeConfigInstruction,
  getMint,
  getMintLen,
  getTransferFeeConfig,
  mintTo,
  setAuthority,
} from "@solana/spl-token";
import { MO, cluster, connect, ensureSol, fmt, keypair, readState, writeState } from "../lib/config.mjs";

const conn = connect();
const treasury = keypair("treasury");
await ensureSol(conn, treasury.publicKey);
let state = readState();

if (!state.moMint) {
  const mint = Keypair.generate();
  const len = getMintLen([ExtensionType.TransferFeeConfig]);
  const rent = await conn.getMinimumBalanceForRentExemption(len);
  const tx = new Transaction().add(
    SystemProgram.createAccount({
      fromPubkey: treasury.publicKey,
      newAccountPubkey: mint.publicKey,
      space: len,
      lamports: rent,
      programId: TOKEN_2022_PROGRAM_ID,
    }),
    // Fee-config authority and withdraw authority are the treasury on devnet. On mainnet:
    // withdraw authority = treasury multisig; fee-config authority = multisig or none.
    createInitializeTransferFeeConfigInstruction(
      mint.publicKey,
      treasury.publicKey,
      treasury.publicKey,
      MO.feeBps,
      MO.maxFee,
      TOKEN_2022_PROGRAM_ID,
    ),
    createInitializeMintInstruction(mint.publicKey, MO.decimals, treasury.publicKey, null, TOKEN_2022_PROGRAM_ID),
  );
  const sig = await sendAndConfirmTransaction(conn, tx, [treasury, mint]);
  state = writeState({ cluster: cluster(), moMint: mint.publicKey.toBase58(), moMintTx: sig });
  console.log(`Created MO mint ${state.moMint}\n  tx ${sig}`);
}

const moMint = new PublicKey(state.moMint);
const ata = await createAssociatedTokenAccountIdempotent(conn, treasury, moMint, treasury.publicKey, {}, TOKEN_2022_PROGRAM_ID);

let info = await getMint(conn, moMint, "confirmed", TOKEN_2022_PROGRAM_ID);
if (info.supply === 0n) {
  const sig = await mintTo(conn, treasury, moMint, ata, treasury, MO.supply, [], {}, TOKEN_2022_PROGRAM_ID);
  writeState({ treasuryMoAccount: ata.toBase58(), supplyTx: sig });
  console.log(`Minted ${fmt(MO.supply, MO.decimals)} MO to treasury ${ata.toBase58()}\n  tx ${sig}`);
}

if (process.argv.includes("--revoke") && info.mintAuthority) {
  const sig = await setAuthority(conn, treasury, moMint, treasury, AuthorityType.MintTokens, null, [], {}, TOKEN_2022_PROGRAM_ID);
  writeState({ mintAuthorityRevokedTx: sig });
  console.log(`Mint authority revoked; supply is now fixed.\n  tx ${sig}`);
}

info = await getMint(conn, moMint, "confirmed", TOKEN_2022_PROGRAM_ID);
const fee = getTransferFeeConfig(info);
console.log({
  mint: moMint.toBase58(),
  supply: fmt(info.supply, MO.decimals),
  mintAuthority: info.mintAuthority?.toBase58() ?? "revoked",
  freezeAuthority: info.freezeAuthority?.toBase58() ?? "none",
  transferFeeBps: fee?.newerTransferFee.transferFeeBasisPoints,
  maxFee: fee ? fmt(fee.newerTransferFee.maximumFee, MO.decimals) : null,
});
