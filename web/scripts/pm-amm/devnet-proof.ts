#!/usr/bin/env node
/**
 * devnet-proof.ts — run the whole Claim Ledger market flow on Solana DEVNET.
 *
 *   faucet → create a 300s market → buy YES → wait → resolve → claim
 *
 * Uses the same wrapper the site uses (src/lib/pm-amm), so it refuses any
 * RPC that is not devnet. Play money only: devnet SOL and mock USDC.
 *
 * Usage (from web/):
 *   # 1. make a throwaway key OUTSIDE the repo (never commit one)
 *   npm run pm-amm:proof -- --new-keypair ~/.pooter-pm-amm-devnet.key
 *   # 2. send that address ~0.2 devnet SOL (https://faucet.solana.com)
 *   # 3. run the flow
 *   PM_AMM_AUTHORITY_KEY="$(cat ~/.pooter-pm-amm-devnet.key)" npm run pm-amm:proof
 *
 * Optional: PM_AMM_TRADER_KEY (a second base58 key that does the buying; by
 * default the authority trades against its own market), PM_AMM_RPC_URL (a
 * devnet endpoint), --duration <secs> (default and minimum 300),
 * --out <file> (write the result JSON; keep it out of git if you like).
 *
 * The market it opens is labelled as a test and quotes nobody.
 */

import { writeFileSync } from "node:fs";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import {
  getDevnetConnection,
  getSigningClient,
  keypairFromBase58,
} from "../../src/lib/pm-amm/client";
import {
  DEVNET_FAUCET_URL,
  DEVNET_MUSDC_MINT,
  MIN_MARKET_DURATION_SECS,
  configuredRpcUrl,
  explorerAddressUrl,
  explorerTxUrl,
} from "../../src/lib/pm-amm/config";
import {
  createMarketForClaim,
  readMarketState,
  resolveMarket,
  sweepAuthorityLiquidity,
} from "../../src/lib/pm-amm/markets";
import { decideResolution } from "../../src/lib/pm-amm/outcome";
import { previewBuy } from "../../src/lib/pm-amm/price";
import type { LedgerClaim } from "../../src/lib/ledger/types";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...parts: unknown[]) => console.log("[devnet-proof]", ...parts);

const MIN_AUTHORITY_SOL = 0.12; // ~0.05 rent for the market + fees + a float for the trader
const SEED_MUSDC = 50;
const BUY_MUSDC = 10;

/** A labelled test claim. It quotes nobody and is never written to the ledger. */
const TEST_CLAIM: LedgerClaim = {
  id: "devnet-proof",
  speaker: { memberId: null, name: "Devnet test", party: null, constituency: null },
  verbatimQuote: "This is a test market. It quotes nobody.",
  normalizedClaim: `flow check ${new Date().toISOString().slice(0, 16)}Z, not a real claim`,
  claimType: "retrodictable",
  topic: "other",
  resolutionDue: null,
  sourceUrl: "https://hansard.parliament.uk/",
  contributionExternalId: "devnet-proof",
  utteredAt: new Date().toISOString().slice(0, 10),
  context: "pmqs",
  extractedBy: { provider: "none", model: "none", version: "devnet-proof" },
  occurrences: 1,
};

async function faucet(wallet: PublicKey): Promise<string | null> {
  try {
    const res = await fetch(DEVNET_FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: wallet.toBase58() }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; signature?: string };
    if (res.ok && data.ok) return data.signature ?? null;
    log(`faucet answered ${res.status} for ${wallet.toBase58()} (already used this hour?)`);
  } catch (error) {
    log("faucet unreachable:", error instanceof Error ? error.message : error);
  }
  return null;
}

async function main() {
  const newKeyPath = arg("--new-keypair");
  if (newKeyPath) {
    const kp = Keypair.generate();
    writeFileSync(newKeyPath, bs58.encode(kp.secretKey), { mode: 0o600, flag: "wx" });
    log(`new throwaway keypair written to ${newKeyPath} (keep it out of git)`);
    log(`address: ${kp.publicKey.toBase58()} — send it ~0.2 devnet SOL, then run again`);
    return;
  }

  const secret = process.env.PM_AMM_AUTHORITY_KEY?.trim();
  if (!secret) throw new Error("PM_AMM_AUTHORITY_KEY is not set (see the usage notes in this file)");
  const authority = keypairFromBase58(secret);
  const trader = process.env.PM_AMM_TRADER_KEY?.trim()
    ? keypairFromBase58(process.env.PM_AMM_TRADER_KEY)
    : authority;
  const durationSecs = Math.max(
    MIN_MARKET_DURATION_SECS,
    Number(arg("--duration") ?? MIN_MARKET_DURATION_SECS),
  );

  log(`rpc ${new URL(configuredRpcUrl()).host}`);
  const connection = await getDevnetConnection(); // throws unless genesis hash is devnet's
  log("cluster verified: Solana devnet");
  log(`authority ${authority.publicKey.toBase58()}`);
  if (trader !== authority) log(`trader    ${trader.publicKey.toBase58()}`);

  const sol = (await connection.getBalance(authority.publicKey)) / LAMPORTS_PER_SOL;
  if (sol < MIN_AUTHORITY_SOL) {
    throw new Error(
      `authority has ${sol} devnet SOL; it needs about 0.2. ` +
        `Send devnet SOL to ${authority.publicKey.toBase58()} (https://faucet.solana.com) and run again.`,
    );
  }

  const musdc = new PublicKey(DEVNET_MUSDC_MINT);
  const musdcOf = async (owner: PublicKey) => {
    try {
      const ata = getAssociatedTokenAddressSync(musdc, owner);
      return (await connection.getTokenAccountBalance(ata)).value.uiAmount ?? 0;
    } catch {
      return 0;
    }
  };

  const signatures: Record<string, string | null> = {};

  // 1. Faucet (skipped when the wallet already holds enough play money).
  if ((await musdcOf(authority.publicKey)) < SEED_MUSDC + BUY_MUSDC) {
    signatures.faucetAuthority = await faucet(authority.publicKey);
  }
  if (trader !== authority) {
    if ((await musdcOf(trader.publicKey)) < BUY_MUSDC) {
      signatures.faucetTrader = await faucet(trader.publicKey);
    }
    if ((await connection.getBalance(trader.publicKey)) < 0.02 * LAMPORTS_PER_SOL) {
      signatures.fundTraderSol = await sendAndConfirmTransaction(
        connection,
        new Transaction().add(
          SystemProgram.transfer({
            fromPubkey: authority.publicKey,
            toPubkey: trader.publicKey,
            lamports: 0.03 * LAMPORTS_PER_SOL,
          }),
        ),
        [authority],
      );
    }
  }
  await sleep(2000);
  log(`mUSDC — authority ${await musdcOf(authority.publicKey)}, trader ${await musdcOf(trader.publicKey)}`);

  const authorityClient = await getSigningClient(authority);
  const traderClient = trader === authority ? authorityClient : await getSigningClient(trader);

  // 2. Create.
  const created = await createMarketForClaim(TEST_CLAIM, {
    durationSecs,
    seedUsdc: SEED_MUSDC,
    client: authorityClient,
  });
  signatures.create = created.signature;
  log(`market "${created.name}"`);
  log(`market address ${created.marketPda}`);
  log(`create tx ${created.signature}`);

  let state = await readMarketState(created.marketPda, authorityClient);
  if (!state) throw new Error("market account not readable after creation");
  const priceAtOpen = state.yesPrice;
  log(`YES price at open ${priceAtOpen?.toFixed(4)}; ends ${new Date(state.endTs * 1000).toISOString()}`);

  // 3. Buy YES, with the same preview and slippage floor the site uses.
  const preview = previewBuy(state, "yes", BUY_MUSDC);
  if (!preview) throw new Error("no swap preview — pool has no liquidity?");
  const minOut = Math.floor(preview.tokensOut * 0.97 * 1e6);
  signatures.buyYes = await traderClient.send.swap(
    new PublicKey(created.marketPda),
    "usdcToYes",
    BUY_MUSDC * 1e6,
    minOut,
  );
  log(`buy tx ${signatures.buyYes} (preview ${preview.tokensOut.toFixed(4)} YES for ${BUY_MUSDC} mUSDC)`);

  state = (await readMarketState(created.marketPda, authorityClient)) ?? state;
  const priceAfterBuy = state.yesPrice;
  const yesAta = getAssociatedTokenAddressSync(
    authorityClient.yesMint(new PublicKey(created.marketPda)),
    trader.publicKey,
  );
  const yesHeld = (await connection.getTokenAccountBalance(yesAta)).value.uiAmount ?? 0;
  log(`YES price after buy ${priceAfterBuy?.toFixed(4)}; trader holds ${yesHeld} YES`);

  // 4. Wait for trading to close (the program rejects an early resolve).
  const waitMs = state.endTs * 1000 - Date.now() + 8000;
  log(`waiting ${Math.ceil(waitMs / 1000)}s for the market to end…`);
  await sleep(Math.max(0, waitMs));

  // 5. Resolve through the same rule the cron uses, with a stand-in
  //    published verdict of "true" (→ YES).
  const decision = decideResolution({
    nowMs: Date.now(),
    endTsMs: state.endTs * 1000,
    resolution: { verdict: "true", status: "published" },
  });
  if (decision.action !== "resolve") throw new Error(`resolver would wait: ${decision.reason}`);
  signatures.resolve = await resolveMarket(created.marketPda, decision.outcome, authorityClient);
  log(`resolve tx ${signatures.resolve} → ${decision.outcome.toUpperCase()}`);

  state = (await readMarketState(created.marketPda, authorityClient)) ?? state;
  if (state.outcome !== decision.outcome) {
    throw new Error(`chain outcome ${state.outcome} does not match ${decision.outcome}`);
  }

  // 6. Claim: trader's winnings, then the authority's seed liquidity.
  const before = await musdcOf(trader.publicKey);
  signatures.claim = await traderClient.send.claimWinnings(new PublicKey(created.marketPda));
  await sleep(1500);
  const after = await musdcOf(trader.publicKey);
  log(`claim tx ${signatures.claim}; trader mUSDC ${before} → ${after}`);

  const sweep = await sweepAuthorityLiquidity(created.marketPda, authorityClient);
  signatures.lpResiduals = sweep.residuals;
  signatures.lpWinnings = sweep.winnings;

  const result = {
    cluster: "devnet",
    ranAt: new Date().toISOString(),
    market: { address: created.marketPda, name: created.name, durationSecs, seedMusdc: SEED_MUSDC },
    authority: authority.publicKey.toBase58(),
    trader: trader.publicKey.toBase58(),
    prices: { atOpen: priceAtOpen, afterBuy: priceAfterBuy },
    buy: { musdcIn: BUY_MUSDC, previewYesOut: preview.tokensOut, yesReceived: yesHeld },
    outcome: state.outcome,
    claim: { traderMusdcBefore: before, traderMusdcAfter: after },
    signatures,
    explorer: {
      market: explorerAddressUrl(created.marketPda),
      ...Object.fromEntries(
        Object.entries(signatures)
          .filter(([, sig]) => sig)
          .map(([name, sig]) => [name, explorerTxUrl(sig as string)]),
      ),
    },
  };
  console.log(JSON.stringify(result, null, 2));
  const out = arg("--out");
  if (out) writeFileSync(out, JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("[devnet-proof] FAILED:", error instanceof Error ? error.message : error);
  process.exit(1);
});
