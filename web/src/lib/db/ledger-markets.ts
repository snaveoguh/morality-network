// ledger_claim_markets repo — Claim Ledger markets (Solana devnet).
// Schema: web/migrations/019_ledger_claim_markets.sql.

import { sql } from "../db";
import { isoDateOnly, rowToClaim, type LedgerClaimRow } from "./ledger-claims";
import type { LedgerClaim, LedgerEvidence, LedgerVerdict } from "../ledger/types";
import type { MarketOutcome } from "../pm-amm/outcome";

/**
 * What a market was resolved on. Written once at resolution and served as-is.
 * `reviewedBy` is the ledger's reviewer stamp ('human:<id>').
 */
export interface MarketReceipt {
  outcome: MarketOutcome;
  basis: "published-verdict" | "review-window-elapsed";
  ruleVersion: string;
  /** Null when no verdict was published inside the review window. */
  verdict: LedgerVerdict | null;
  resolutionId: string | null;
  evidence: Array<Pick<LedgerEvidence, "url" | "kind" | "excerpt">>;
  resolvedBy: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  /** Daily ledger Merkle batch containing the claim, when one exists. */
  merkle: { day: string; root: string; anchorTx: string | null } | null;
  /** Solana tx that resolved the market. Null if the signature was not captured. */
  resolveTx: string | null;
  resolvedAt: string;
}

export interface LedgerMarket {
  claimId: string;
  marketPda: string;
  marketId: number;
  name: string;
  authority: string;
  seedUsdc: number;
  createTx: string;
  ruleVersion: string;
  createdAt: string;
  endTs: string;
  outcome: MarketOutcome | null;
  resolveTx: string | null;
  resolutionId: string | null;
  receipt: MarketReceipt | null;
  resolvedAt: string | null;
}

interface MarketRow {
  claim_id: string;
  market_pda: string;
  market_id: string | number;
  name: string;
  authority: string;
  seed_musdc: string | number;
  create_tx: string;
  rule_version: string;
  created_at: string | Date;
  end_ts: string | Date;
  outcome: MarketOutcome | null;
  resolve_tx: string | null;
  resolution_id: string | null;
  receipt: MarketReceipt | null;
  resolved_at: string | Date | null;
}

const iso = (value: string | Date) => new Date(value).toISOString();

function rowToMarket(row: MarketRow): LedgerMarket {
  return {
    claimId: row.claim_id,
    marketPda: row.market_pda,
    marketId: Number(row.market_id),
    name: row.name,
    authority: row.authority,
    seedUsdc: Number(row.seed_musdc),
    createTx: row.create_tx,
    ruleVersion: row.rule_version,
    createdAt: iso(row.created_at),
    endTs: iso(row.end_ts),
    outcome: row.outcome,
    resolveTx: row.resolve_tx,
    resolutionId: row.resolution_id,
    receipt: row.receipt,
    resolvedAt: row.resolved_at ? iso(row.resolved_at) : null,
  };
}

/** Record a market just created on-chain. False if the claim already has one. */
export async function recordMarket(market: {
  claimId: string;
  marketPda: string;
  marketId: number;
  name: string;
  authority: string;
  seedUsdc: number;
  createTx: string;
  ruleVersion: string;
  endTs: Date;
}): Promise<boolean> {
  const rows = await sql`
    INSERT INTO pooter.ledger_claim_markets (
      claim_id, market_pda, market_id, name, authority, seed_musdc,
      create_tx, rule_version, end_ts
    ) VALUES (
      ${market.claimId}, ${market.marketPda}, ${market.marketId}, ${market.name},
      ${market.authority}, ${market.seedUsdc}, ${market.createTx},
      ${market.ruleVersion}, ${market.endTs}
    )
    ON CONFLICT DO NOTHING
    RETURNING claim_id
  `;
  return rows.length > 0;
}

/** Of the given claims, the ids that already have a market. */
export async function claimIdsWithMarket(claimIds: string[]): Promise<Set<string>> {
  if (claimIds.length === 0) return new Set();
  const rows = await sql<Array<{ claim_id: string }>>`
    SELECT claim_id FROM pooter.ledger_claim_markets
    WHERE claim_id IN ${sql(claimIds)}
  `;
  return new Set(rows.map((r) => r.claim_id));
}

/** Of the given claims, the ids that exist in ledger_claims (FK guard). */
export async function persistedClaimIds(claimIds: string[]): Promise<Set<string>> {
  if (claimIds.length === 0) return new Set();
  const rows = await sql<Array<{ id: string }>>`
    SELECT id FROM pooter.ledger_claims WHERE id IN ${sql(claimIds)}
  `;
  return new Set(rows.map((r) => r.id));
}

/** Unresolved markets whose trading has closed, oldest first. */
export async function listMarketsAwaitingResolution(limit = 10): Promise<LedgerMarket[]> {
  const rows = await sql<MarketRow[]>`
    SELECT * FROM pooter.ledger_claim_markets
    WHERE outcome IS NULL AND end_ts <= NOW()
    ORDER BY end_ts ASC
    LIMIT ${Math.max(1, Math.min(50, limit))}
  `;
  return rows.map(rowToMarket);
}

/** Store the outcome and its receipt. False if the market was already resolved. */
export async function recordMarketResolution(
  claimId: string,
  receipt: MarketReceipt,
): Promise<boolean> {
  const rows = await sql`
    UPDATE pooter.ledger_claim_markets
    SET outcome = ${receipt.outcome},
        resolve_tx = ${receipt.resolveTx},
        resolution_id = ${receipt.resolutionId},
        receipt = ${sql.json(receipt as unknown as Parameters<typeof sql.json>[0])},
        resolved_at = ${receipt.resolvedAt}
    WHERE claim_id = ${claimId} AND outcome IS NULL
    RETURNING claim_id
  `;
  return rows.length > 0;
}

export interface LedgerMarketWithClaim {
  market: LedgerMarket;
  claim: LedgerClaim;
}

type JoinedRow = MarketRow & LedgerClaimRow;

function joinedToPair(row: JoinedRow): LedgerMarketWithClaim {
  return { market: rowToMarket(row), claim: rowToClaim({ ...row, id: row.claim_id }) };
}

/** Markets with their claims: open ones first (soonest to close), then newest. */
export async function listMarketsWithClaims(limit = 60): Promise<LedgerMarketWithClaim[]> {
  const rows = await sql<JoinedRow[]>`
    SELECT m.*, c.member_id, c.speaker_name, c.party, c.constituency,
           c.verbatim_quote, c.normalized_claim, c.claim_type, c.topic,
           c.resolution_due, c.source_url, c.contribution_ext_id, c.uttered_at,
           c.context, c.extracted_by, c.occurrences
    FROM pooter.ledger_claim_markets m
    JOIN pooter.ledger_claims c ON c.id = m.claim_id
    ORDER BY (m.outcome IS NULL AND m.end_ts > NOW()) DESC,
             (m.outcome IS NULL) DESC,
             CASE WHEN m.outcome IS NULL THEN m.end_ts END ASC,
             m.created_at DESC
    LIMIT ${Math.max(1, Math.min(200, limit))}
  `;
  return rows.map(joinedToPair);
}

export async function getMarketWithClaim(
  claimId: string,
): Promise<LedgerMarketWithClaim | null> {
  const rows = await sql<JoinedRow[]>`
    SELECT m.*, c.member_id, c.speaker_name, c.party, c.constituency,
           c.verbatim_quote, c.normalized_claim, c.claim_type, c.topic,
           c.resolution_due, c.source_url, c.contribution_ext_id, c.uttered_at,
           c.context, c.extracted_by, c.occurrences
    FROM pooter.ledger_claim_markets m
    JOIN pooter.ledger_claims c ON c.id = m.claim_id
    WHERE m.claim_id = ${claimId}
    LIMIT 1
  `;
  return rows[0] ? joinedToPair(rows[0]) : null;
}

/** The daily Merkle batch that covers a claim (by its recorded UTC day). */
export async function merkleBatchForClaim(
  claimId: string,
): Promise<{ day: string; root: string; anchorTx: string | null } | null> {
  const rows = await sql<
    Array<{ day: string | Date; root: string; tx_hash: string | null }>
  >`
    SELECT b.day, b.root, b.tx_hash
    FROM pooter.ledger_claims c
    JOIN pooter.ledger_merkle_batches b
      ON b.day = (c.created_at AT TIME ZONE 'UTC')::date
    WHERE c.id = ${claimId}
    LIMIT 1
  `;
  const row = rows[0];
  return row
    ? { day: isoDateOnly(row.day), root: row.root, anchorTx: row.tx_hash }
    : null;
}
