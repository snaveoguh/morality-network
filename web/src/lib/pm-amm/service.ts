import "server-only";

// Claim Ledger markets — the two cron passes and the public read model.
//
//   openMarketsForWeek   — a market for each of this week's checkable claims
//                          that has none yet (small cap per run).
//   resolveEndedMarkets  — resolve markets whose trading has closed, from the
//                          ledger's PUBLISHED verdict, and store a receipt.
//
// Both are safe to re-run. Devnet only: every chain call goes through
// ./client, which refuses any cluster that is not Solana devnet.

import type { MarketAccount } from "@pm-amm/sdk";
import type { LedgerClaim, LedgerResolution } from "../ledger/types";
import type { LedgerMarket, MarketReceipt } from "../db/ledger-markets";
import { getAuthorityClient, getReadClient, isAuthorityConfigured } from "./client";
import {
  createMarketForClaim,
  marketDefaultsFromEnv,
  readMarketState,
  resolveMarket,
  sweepAuthorityLiquidity,
} from "./markets";
import {
  DEFAULT_REVIEW_WINDOW_DAYS,
  RESOLUTION_RULE_VERSION,
  decideResolution,
  isMarketableClaimType,
  type MarketOutcome,
} from "./outcome";
import { marketStateFromAccount, type MarketState } from "./price";

export const MAX_MARKETS_PER_RUN = 3;
export const MAX_RESOLUTIONS_PER_RUN = 5;

type Unavailable = { ok: false; reason: string };

function unavailable(): Unavailable | null {
  if (!process.env.DATABASE_URL) {
    return { ok: false, reason: "claim markets require DATABASE_URL" };
  }
  if (!isAuthorityConfigured()) {
    return { ok: false, reason: "PM_AMM_AUTHORITY_KEY is not set" };
  }
  return null;
}

// ── Open ────────────────────────────────────────────────────────────────────

export interface OpenedMarket {
  claimId: string;
  marketPda: string;
  name: string;
  createTx: string;
  endTs: string;
}

export async function openMarketsForWeek(
  maxMarkets = MAX_MARKETS_PER_RUN,
): Promise<
  | { ok: true; opened: OpenedMarket[]; failed: Array<{ claimId: string; error: string }>; candidates: number }
  | Unavailable
> {
  const blocked = unavailable();
  if (blocked) return blocked;

  const { getLedgerWeekSnapshot, getPublishedVerdicts } = await import("../ledger/service");
  const db = await import("../db/ledger-markets");

  const snapshot = await getLedgerWeekSnapshot();
  if (!snapshot) return { ok: false, reason: "no PMQs sitting found in window" };

  const checkable = snapshot.claims.filter((c) => isMarketableClaimType(c.claimType));
  const ids = checkable.map((c) => c.id);
  const [persisted, existing, verdicts] = await Promise.all([
    db.persistedClaimIds(ids),
    db.claimIdsWithMarket(ids),
    getPublishedVerdicts(ids),
  ]);
  // A claim with a published verdict has nothing left to forecast.
  const candidates = checkable.filter(
    (c) => persisted.has(c.id) && !existing.has(c.id) && !verdicts.has(c.id),
  );

  const cap = Math.max(1, Math.min(MAX_MARKETS_PER_RUN, Math.floor(maxMarkets)));
  const { durationSecs, seedUsdc } = marketDefaultsFromEnv();
  const client = await getAuthorityClient();
  const authority = client.walletPubkey().toBase58();

  const opened: OpenedMarket[] = [];
  const failed: Array<{ claimId: string; error: string }> = [];
  for (const claim of candidates.slice(0, cap)) {
    try {
      const created = await createMarketForClaim(claim, { durationSecs, seedUsdc, client });
      // The chain's end_ts is the truth; fall back to our own clock if the
      // read lags the write.
      const state = await readMarketState(created.marketPda, client).catch(() => null);
      const endTs = new Date(
        state ? state.endTs * 1000 : Date.now() + durationSecs * 1000,
      );
      await db.recordMarket({
        claimId: claim.id,
        marketPda: created.marketPda,
        marketId: created.marketId,
        name: created.name,
        authority,
        seedUsdc,
        createTx: created.signature,
        ruleVersion: RESOLUTION_RULE_VERSION,
        endTs,
      });
      opened.push({
        claimId: claim.id,
        marketPda: created.marketPda,
        name: created.name,
        createTx: created.signature,
        endTs: endTs.toISOString(),
      });
    } catch (error) {
      console.error(`[claim-markets] open failed for claim ${claim.id}:`, errorMessage(error));
      failed.push({ claimId: claim.id, error: errorMessage(error) });
      break; // most failures (no SOL, RPC down) would repeat for the next claim
    }
  }
  return { ok: true, opened, failed, candidates: candidates.length };
}

// ── Resolve ─────────────────────────────────────────────────────────────────

/** Assemble the stored receipt. Pure. */
export function buildReceipt(params: {
  outcome: MarketOutcome;
  basis: MarketReceipt["basis"];
  resolution: LedgerResolution | null;
  merkle: MarketReceipt["merkle"];
  resolveTx: string | null;
  resolvedAt: string;
}): MarketReceipt {
  const { resolution } = params;
  return {
    outcome: params.outcome,
    basis: params.basis,
    ruleVersion: RESOLUTION_RULE_VERSION,
    verdict: resolution?.verdict ?? null,
    resolutionId: resolution?.id ?? null,
    evidence: (resolution?.evidence ?? []).map((e) => ({
      url: e.url,
      kind: e.kind,
      excerpt: e.excerpt,
    })),
    resolvedBy: resolution?.resolvedBy ?? null,
    reviewedBy: resolution?.reviewedBy ?? null,
    reviewedAt: resolution?.reviewedAt ?? null,
    merkle: params.merkle,
    resolveTx: params.resolveTx,
    resolvedAt: params.resolvedAt,
  };
}

export interface ResolvedMarket {
  claimId: string;
  marketPda: string;
  outcome: MarketOutcome;
  basis: MarketReceipt["basis"];
  resolveTx: string | null;
}

export async function resolveEndedMarkets(
  maxMarkets = MAX_RESOLUTIONS_PER_RUN,
): Promise<
  | {
      ok: true;
      resolved: ResolvedMarket[];
      waiting: Array<{ claimId: string; reason: string }>;
      failed: Array<{ claimId: string; error: string }>;
    }
  | Unavailable
> {
  const blocked = unavailable();
  if (blocked) return blocked;

  const db = await import("../db/ledger-markets");
  const { publishedResolutionsForClaims } = await import("../db/ledger-resolutions");

  const due = await db.listMarketsAwaitingResolution(maxMarkets);
  if (due.length === 0) return { ok: true, resolved: [], waiting: [], failed: [] };

  const verdicts = await publishedResolutionsForClaims(due.map((m) => m.claimId));
  const client = await getAuthorityClient();

  const resolved: ResolvedMarket[] = [];
  const waiting: Array<{ claimId: string; reason: string }> = [];
  const failed: Array<{ claimId: string; error: string }> = [];

  for (const market of due) {
    try {
      const state = await readMarketState(market.marketPda, client);
      if (!state) throw new Error("market account not found on devnet");
      const resolution = verdicts.get(market.claimId) ?? null;

      let outcome: MarketOutcome;
      let basis: MarketReceipt["basis"];
      let resolveTx: string | null = null;

      if (state.resolved && state.outcome) {
        // Resolved on-chain by an earlier run whose database write failed.
        // The chain is the truth; the signature is not recoverable here.
        outcome = state.outcome;
        basis = resolution ? "published-verdict" : "review-window-elapsed";
      } else {
        const decision = decideResolution({
          nowMs: Date.now(),
          endTsMs: state.endTs * 1000,
          resolution,
          reviewWindowDays: DEFAULT_REVIEW_WINDOW_DAYS,
        });
        if (decision.action === "wait") {
          waiting.push({ claimId: market.claimId, reason: decision.reason });
          continue;
        }
        outcome = decision.outcome;
        basis = decision.basis;
        resolveTx = await resolveMarket(market.marketPda, outcome, client);
      }

      const merkle = await db.merkleBatchForClaim(market.claimId).catch(() => null);
      const receipt = buildReceipt({
        outcome,
        basis,
        // Only cite the verdict when the outcome was actually based on it.
        resolution: basis === "published-verdict" ? resolution : null,
        merkle,
        resolveTx,
        resolvedAt: new Date().toISOString(),
      });
      await db.recordMarketResolution(market.claimId, receipt);
      resolved.push({ claimId: market.claimId, marketPda: market.marketPda, outcome, basis, resolveTx });

      // Return the seed liquidity to the authority. Never blocks traders.
      await sweepAuthorityLiquidity(market.marketPda, client);
    } catch (error) {
      console.error(
        `[claim-markets] resolve failed for claim ${market.claimId}:`,
        errorMessage(error),
      );
      failed.push({ claimId: market.claimId, error: errorMessage(error) });
    }
  }
  return { ok: true, resolved, waiting, failed };
}

// ── Public read model ───────────────────────────────────────────────────────

export type MarketStatus = "open" | "awaiting-verdict" | "resolved-yes" | "resolved-no";

export interface ClaimMarketView {
  claimId: string;
  status: MarketStatus;
  market: LedgerMarket;
  /** Live devnet state; null if the RPC read failed. */
  chain: MarketState | null;
  claim: Pick<
    LedgerClaim,
    | "id"
    | "speaker"
    | "verbatimQuote"
    | "normalizedClaim"
    | "claimType"
    | "topic"
    | "sourceUrl"
    | "utteredAt"
    | "context"
  >;
}

export function marketStatus(
  market: Pick<LedgerMarket, "outcome" | "endTs">,
  chain: Pick<MarketState, "outcome"> | null,
  nowMs = Date.now(),
): MarketStatus {
  const outcome = market.outcome ?? chain?.outcome ?? null;
  if (outcome) return outcome === "yes" ? "resolved-yes" : "resolved-no";
  return nowMs < new Date(market.endTs).getTime() ? "open" : "awaiting-verdict";
}

function publicClaim(claim: LedgerClaim): ClaimMarketView["claim"] {
  return {
    id: claim.id,
    speaker: claim.speaker,
    verbatimQuote: claim.verbatimQuote,
    normalizedClaim: claim.normalizedClaim,
    claimType: claim.claimType,
    topic: claim.topic,
    sourceUrl: claim.sourceUrl,
    utteredAt: claim.utteredAt,
    context: claim.context,
  };
}

async function chainStates(pdas: string[]): Promise<Map<string, MarketState>> {
  const out = new Map<string, MarketState>();
  if (pdas.length === 0) return out;
  try {
    const { PublicKey } = await import("@solana/web3.js");
    const client = await getReadClient();
    // Anchor's own fetchMultiple: one getMultipleAccounts call for the page.
    const accounts = (await client.program.account.market.fetchMultiple(
      pdas.map((p) => new PublicKey(p)),
    )) as Array<MarketAccount | null>;
    const now = Math.floor(Date.now() / 1000);
    accounts.forEach((account, i) => {
      if (account) out.set(pdas[i], marketStateFromAccount(pdas[i], account, now));
    });
  } catch (error) {
    console.warn("[claim-markets] devnet read failed:", errorMessage(error));
  }
  return out;
}

const LIST_TTL_MS = 15_000;
let listCache: { at: number; views: ClaimMarketView[] } | null = null;

/** All claim markets with live prices. Empty without a database. */
export async function listClaimMarkets(): Promise<ClaimMarketView[]> {
  if (!process.env.DATABASE_URL) return [];
  if (listCache && Date.now() - listCache.at < LIST_TTL_MS) return listCache.views;
  try {
    const { listMarketsWithClaims } = await import("../db/ledger-markets");
    const rows = await listMarketsWithClaims();
    const states = await chainStates(rows.map((r) => r.market.marketPda));
    const views = rows.map(({ market, claim }) => {
      const chain = states.get(market.marketPda) ?? null;
      return {
        claimId: market.claimId,
        status: marketStatus(market, chain),
        market,
        chain,
        claim: publicClaim(claim),
      };
    });
    listCache = { at: Date.now(), views };
    return views;
  } catch (error) {
    console.warn("[claim-markets] list failed:", errorMessage(error));
    return [];
  }
}

export async function getClaimMarket(claimId: string): Promise<ClaimMarketView | null> {
  if (!process.env.DATABASE_URL || !/^[0-9a-f]{8,64}$/i.test(claimId)) return null;
  try {
    const { getMarketWithClaim } = await import("../db/ledger-markets");
    const row = await getMarketWithClaim(claimId);
    if (!row) return null;
    const chain =
      (await chainStates([row.market.marketPda])).get(row.market.marketPda) ?? null;
    return {
      claimId,
      status: marketStatus(row.market, chain),
      market: row.market,
      chain,
      claim: publicClaim(row.claim),
    };
  } catch (error) {
    console.warn("[claim-markets] read failed:", errorMessage(error));
    return null;
  }
}

function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, 300);
}
