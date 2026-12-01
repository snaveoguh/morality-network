-- Claim Ledger markets — one binary pm-AMM market per ledger claim.
-- Writers: lib/db/ledger-markets.ts, called by the crons
--   /api/cron/ledger-markets-open     (opens markets on this week's checkable claims)
--   /api/cron/ledger-markets-resolve  (resolves ended markets from published verdicts)
-- Readers: /ledger/markets, /api/ledger/markets.
--
-- SOLANA DEVNET ONLY, mock USDC. The cluster column is constrained to
-- 'devnet' so a row can never describe a market anywhere else.
--
-- Resolution rule (lib/pm-amm/outcome.ts, rule_version): the market asks
-- whether the ledger publishes a verdict of TRUE. 'true' resolves YES; any
-- other published verdict, or no verdict within the review window, resolves
-- NO. The receipt records exactly what the resolution was based on, so it
-- stays readable even if the resolution row is later amended.

CREATE TABLE IF NOT EXISTS pooter.ledger_claim_markets (
  claim_id        TEXT PRIMARY KEY REFERENCES pooter.ledger_claims(id),
  cluster         TEXT NOT NULL DEFAULT 'devnet' CHECK (cluster = 'devnet'),
  market_pda      TEXT NOT NULL UNIQUE,        -- pm-AMM Market account (base58)
  market_id       BIGINT NOT NULL,             -- pm-AMM market id (PDA seed)
  name            TEXT NOT NULL,               -- on-chain name, at most 64 bytes
  authority       TEXT NOT NULL,               -- creator; the only key that can resolve
  seed_musdc      NUMERIC(18, 6) NOT NULL,     -- mock USDC deposited at creation
  create_tx       TEXT NOT NULL,               -- Solana tx signature
  rule_version    TEXT NOT NULL,               -- resolution rule shown at creation
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  end_ts          TIMESTAMPTZ NOT NULL,        -- trading closes; resolvable from here
  -- Set together at resolution:
  outcome         TEXT CHECK (outcome IN ('yes', 'no')),
  resolve_tx      TEXT,                        -- NULL if resolved on-chain but the signature was lost
  resolution_id   TEXT REFERENCES pooter.ledger_resolutions(id),  -- NULL when the review window elapsed
  receipt         JSONB,                       -- verdict, evidence, reviewer stamp, Merkle root, rule
  resolved_at     TIMESTAMPTZ,
  CHECK ((outcome IS NULL) = (resolved_at IS NULL)),
  CHECK ((outcome IS NULL) = (receipt IS NULL))
);

CREATE INDEX IF NOT EXISTS ledger_claim_markets_open_idx
  ON pooter.ledger_claim_markets (end_ts)
  WHERE outcome IS NULL;

CREATE INDEX IF NOT EXISTS ledger_claim_markets_created_idx
  ON pooter.ledger_claim_markets (created_at DESC);
