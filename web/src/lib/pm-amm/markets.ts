import "server-only";

// Claim Ledger markets — create, read and resolve binary pm-AMM markets.
// Devnet only (see ./client and ./config). Amounts are devnet mock USDC.

import type { PmAmmClient } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import type { LedgerClaim } from "../ledger/types";
import { getAuthorityClient, getReadClient } from "./client";
import { MIN_MARKET_DURATION_SECS } from "./config";
import { marketNameForClaim } from "./name";
import { isMarketableClaimType, type MarketOutcome } from "./outcome";
import { marketStateFromAccount, type MarketState } from "./price";

/** Default lifetime of a claim market: one week, PMQs to PMQs. */
export const DEFAULT_MARKET_DURATION_SECS = 7 * 86_400;
/** Default seed liquidity, mUSDC. */
export const DEFAULT_SEED_MUSDC = 50;

export interface CreateMarketOptions {
  /** Trading lifetime in seconds. Minimum 300 (program rule). */
  durationSecs?: number;
  /** Seed liquidity in mUSDC (human units), deposited in the create tx. */
  seedUsdc?: number;
  /** Opening YES price in bps, 100–9900. Default 5000. */
  initialPriceBps?: number;
  /** Signing client. Defaults to the PM_AMM_AUTHORITY_KEY client. */
  client?: PmAmmClient;
}

export interface CreatedMarket {
  marketPda: string;
  marketId: number;
  name: string;
  signature: string;
  durationSecs: number;
  seedUsdc: number;
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Duration and seed for cron-created markets, from env with safe defaults. */
export function marketDefaultsFromEnv(): { durationSecs: number; seedUsdc: number } {
  return {
    durationSecs: Math.max(
      MIN_MARKET_DURATION_SECS,
      Math.floor(
        positiveNumber(process.env.PM_AMM_MARKET_DURATION_SECS, DEFAULT_MARKET_DURATION_SECS),
      ),
    ),
    seedUsdc: positiveNumber(process.env.PM_AMM_SEED_MUSDC, DEFAULT_SEED_MUSDC),
  };
}

/** Open a market on a ledger claim and seed it in the same transaction. */
export async function createMarketForClaim(
  claim: LedgerClaim,
  options: CreateMarketOptions = {},
): Promise<CreatedMarket> {
  if (!isMarketableClaimType(claim.claimType)) {
    throw new Error("only retrodictable or predictive claims can have a market");
  }
  const durationSecs = Math.floor(options.durationSecs ?? DEFAULT_MARKET_DURATION_SECS);
  if (!(durationSecs >= MIN_MARKET_DURATION_SECS)) {
    throw new Error(`market duration must be at least ${MIN_MARKET_DURATION_SECS}s`);
  }
  const seedUsdc = options.seedUsdc ?? DEFAULT_SEED_MUSDC;
  if (!(seedUsdc > 0)) throw new Error("seed liquidity must be positive");
  const initialPriceBps = options.initialPriceBps ?? 5000;
  if (initialPriceBps < 100 || initialPriceBps > 9900) {
    throw new Error("initial price must be between 100 and 9900 bps");
  }

  const name = marketNameForClaim(claim);
  const client = options.client ?? (await getAuthorityClient());
  const created = await client.send.createMarket({
    name,
    durationSecs,
    initialPriceBps,
    depositUsdc: seedUsdc,
  });
  return {
    marketPda: created.marketPda,
    marketId: created.marketId,
    name,
    signature: created.signature,
    durationSecs,
    seedUsdc,
  };
}

/** Current on-chain state and YES price. Null when the account is missing. */
export async function readMarketState(
  marketPda: string,
  client?: PmAmmClient,
): Promise<MarketState | null> {
  const reader = client ?? (await getReadClient());
  const account = await reader.fetchMarket(new PublicKey(marketPda));
  if (!account) return null;
  return marketStateFromAccount(marketPda, account, Math.floor(Date.now() / 1000));
}

/**
 * Resolve a market. Only the market's creator can do this, and only after
 * its end time. Returns the transaction signature.
 */
export async function resolveMarket(
  marketPda: string,
  outcome: MarketOutcome,
  client?: PmAmmClient,
): Promise<string> {
  const signer = client ?? (await getAuthorityClient());
  return signer.send.resolveMarket(new PublicKey(marketPda), outcome);
}

/**
 * After resolution, return the seed liquidity to the authority: mint the LP
 * position's residual outcome tokens, then redeem the winning side. Best
 * effort — a failure here never affects traders.
 */
export async function sweepAuthorityLiquidity(
  marketPda: string,
  client?: PmAmmClient,
): Promise<{ residuals: string | null; winnings: string | null }> {
  const signer = client ?? (await getAuthorityClient());
  const market = new PublicKey(marketPda);
  const attempt = async (run: () => Promise<string>) => {
    try {
      return await run();
    } catch {
      return null;
    }
  };
  const residuals = await attempt(() => signer.send.claimLpResiduals(market));
  const winnings = await attempt(() => signer.send.claimWinnings(market));
  return { residuals, winnings };
}
