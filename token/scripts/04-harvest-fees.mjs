// 04. The keeper: collect withheld MO fees, swap to ZEC, split, publish the batch.
//
//     1. Find every MO token account with a withheld fee.
//     2. withdrawWithheldTokensFromAccounts → treasury MO account (20 accounts per tx).
//     3. Swap MO → ZEC. DEVNET STUB: no pool exists, so the treasury mints stand-in ZEC at
//        MO_ZEC_STUB_PRICE (ZEC per MO). On mainnet this is one swap in the MO/ZEC pool.
//     4. Split the ZEC (MO.split) and write out/harvest-<time>.json, the public record.
//
//     npm run harvest

import { PublicKey } from "@solana/web3.js";
import {
  TOKEN_2022_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getTransferFeeAmount,
  mintTo,
  unpackAccount,
  withdrawWithheldTokensFromAccounts,
} from "@solana/spl-token";
import { MO, ZEC_DECIMALS, connect, ensureSol, fmt, keypair, readState, writeOut } from "../lib/config.mjs";
import { fromUnits, splitAmount, toUnits } from "../lib/fees.mjs";

const conn = connect();
const treasury = keypair("treasury");
await ensureSol(conn, treasury.publicKey);
const state = readState();
if (!state.moMint || !state.zecMint) throw new Error("Run `npm run mint` and `npm run zec` first.");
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
console.log(`Harvested ${fmt(harvested, MO.decimals)} MO from ${withheld.length} accounts`);

// 3. Devnet stub swap.
const price = process.env.MO_ZEC_STUB_PRICE ?? "0.0001"; // ZEC per MO [PLACEHOLDER]
const priceUnits = toUnits(price, 12); // 12 dp of precision for the rate
const zecOut = (harvested * priceUnits * 10n ** BigInt(ZEC_DECIMALS)) / (10n ** BigInt(MO.decimals) * 10n ** 12n);
const zecAta = new PublicKey(state.treasuryZecAccount);
const swapTx = await mintTo(conn, treasury, new PublicKey(state.zecMint), zecAta, treasury, zecOut);

// 4. Split and publish.
const parts = splitAmount(zecOut, MO.split);
const record = {
  kind: "mo-fee-harvest",
  cluster: state.cluster,
  at: new Date().toISOString(),
  moMint: mint.toBase58(),
  harvestedMo: fromUnits(harvested, MO.decimals),
  accounts: withheld.length,
  withdrawTxs,
  swap: { stub: true, price: `${price} ZEC/MO`, zecOut: fromUnits(zecOut, ZEC_DECIMALS), tx: swapTx },
  split: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, fromUnits(v, ZEC_DECIMALS)])),
  splitBps: MO.split,
  note: "Rewards share funds `npm run payouts`; it is paid in native shielded ZEC, not on Solana.",
};
const file = writeOut(`harvest-${record.at.replace(/[:.]/g, "-")}.json`, record);
console.log(record.split, `\nPublished ${file}`);
