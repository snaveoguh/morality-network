// 04. The keeper's weekly harvest: collect withheld MO fees and split them. No swap.
//
//     1. Find every MO token account with a withheld fee.
//     2. withdrawWithheldTokensFromAccounts → treasury MO account (20 accounts per tx).
//        Mainnet: the withdraw authority is the Squads vault, so this is one multisig approval a week.
//     3. Split by MO.split. The rewards share is added to the rewards pool in the ledger;
//        rewards are paid in MO from it (scripts/06). No MO is sold here.
//     4. Write out/harvest-<time>.json: the "fees in" half of the weekly reconciliation.
//
//     npm run harvest

import { PublicKey } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getTransferFeeAmount,
  unpackAccount,
  withdrawWithheldTokensFromAccounts,
} from "@solana/spl-token";
import { MO, connect, ensureSol, keypair, readLedger, readState, writeLedger, writeOut } from "../lib/config.mjs";
import { fromUnits, splitAmount } from "../lib/fees.mjs";

const conn = connect();
const treasury = keypair("treasury");
await ensureSol(conn, treasury.publicKey);
const state = readState();
if (!state.moMint) throw new Error("Run `npm run mint` first.");
const mint = new PublicKey(state.moMint);
const treasuryMo = getAssociatedTokenAddressSync(mint, treasury.publicKey, false, TOKEN_2022_PROGRAM_ID);

// 1. Accounts with withheld fees. (Mainnet with many holders: page this through an indexer.)
const accounts = await conn.getProgramAccounts(TOKEN_2022_PROGRAM_ID, {
  commitment: "confirmed",
  filters: [{ memcmp: { offset: 0, bytes: mint.toBase58() } }],
});
const withheld = accounts
  .map(({ pubkey, account }) => {
    try {
      const acc = unpackAccount(pubkey, account, TOKEN_2022_PROGRAM_ID);
      return { pubkey, amount: getTransferFeeAmount(acc)?.withheldAmount ?? 0n };
    } catch {
      return { pubkey, amount: 0n }; // not a token account (e.g. the mint itself)
    }
  })
  .filter((a) => a.amount > 0n);

const harvested = withheld.reduce((s, a) => s + a.amount, 0n);
if (harvested === 0n) {
  console.log("No withheld fees. Run `npm run trade` first.");
  process.exit(0);
}

// 2. Withdraw to the treasury.
const withdrawTxs = [];
for (let i = 0; i < withheld.length; i += 20) {
  const batch = withheld.slice(i, i + 20).map((a) => a.pubkey);
  withdrawTxs.push(await withdrawWithheldTokensFromAccounts(conn, treasury, mint, treasuryMo, treasury, [], batch, {}, TOKEN_2022_PROGRAM_ID));
}

// 3. Split; the rewards share joins the pool.
const parts = splitAmount(harvested, MO.split);
const ledger = readLedger();
ledger.pool = (BigInt(ledger.pool) + parts.rewards).toString();
writeLedger(ledger);

// 4. Publish.
const record = {
  kind: "mo-fee-harvest",
  cluster: state.cluster,
  at: new Date().toISOString(),
  moMint: mint.toBase58(),
  feeBps: MO.feeBps,
  harvestedMo: fromUnits(harvested, MO.decimals),
  accounts: withheld.length,
  withdrawTxs,
  split: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, fromUnits(v, MO.decimals)])),
  splitBps: MO.split,
  rewardsPoolAfterMo: fromUnits(BigInt(ledger.pool), MO.decimals),
};
const file = writeOut(`harvest-${record.at.replace(/[:.]/g, "-")}.json`, record);
console.log(`Harvested ${record.harvestedMo} MO from ${withheld.length} accounts`, record.split, `\nPublished ${file}`);
