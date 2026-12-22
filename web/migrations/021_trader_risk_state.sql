-- Phase 1 trading safeguards (docs/trading-review/PHASE1_ROLLOUT.md).
-- Writers: lib/trading/risk-store.ts (worker), /api/trading/kill-switch (web).
-- Additive only. Nothing reads or writes these tables until one of
-- TRADER_KILL_SWITCH_ENABLED, TRADER_WATCHDOG_ENABLED or TRADER_RECORD_FILLS is on.

-- One row per Hyperliquid account. account_key is "<network>:<address>", so a
-- testnet run can never clear or trip the mainnet state.
CREATE TABLE IF NOT EXISTS pooter.trader_risk_state (
  account_key            TEXT PRIMARY KEY,

  -- Halt: blocks new entries until an operator resumes. Survives restarts.
  halted                 BOOLEAN NOT NULL DEFAULT FALSE,
  halt_kind              TEXT,              -- daily-loss | drawdown | manual | close-all
  halt_reason            TEXT,
  halted_at              TIMESTAMPTZ,

  -- Flow-adjusted index: 1.0 at the baseline, moved only by profit and loss,
  -- never by deposits or withdrawals.
  nav                    DOUBLE PRECISION,
  peak_nav               DOUBLE PRECISION,
  day_start_nav          DOUBLE PRECISION,
  nav_day                TEXT,              -- UTC day, YYYY-MM-DD
  last_equity_usd        DOUBLE PRECISION,
  checkpoint_ms          DOUBLE PRECISION,  -- exchange time of last_equity_usd
  pending_gain           BOOLEAN NOT NULL DEFAULT FALSE,
  rebaseline             BOOLEAN NOT NULL DEFAULT FALSE,

  -- Loss-streak breaker, which used to be lost on every restart.
  breaker_pause_until_ms DOUBLE PRECISION,
  breaker_served_at_ms   DOUBLE PRECISION,

  -- Worker liveness.
  heartbeat_at           TIMESTAMPTZ,
  downtime_alerted_at    TIMESTAMPTZ,

  -- Close-all: requested on the web service, executed by the worker, which is
  -- the only process holding the trading key.
  close_all_status       TEXT CHECK (close_all_status IN ('requested', 'running', 'done', 'failed', 'expired')),
  close_all_requested_at TIMESTAMPTZ,
  close_all_claimed_at   TIMESTAMPTZ,
  close_all_detail       TEXT,

  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Every fill on the account, with whether it was maker or taker. Hyperliquid
-- stays the source of truth; this is the local copy used for fee reporting and
-- to alert exactly once per liquidation.
CREATE TABLE IF NOT EXISTS pooter.hl_fills (
  account_key  TEXT NOT NULL,
  tid          BIGINT NOT NULL,
  oid          BIGINT NOT NULL,
  cloid        TEXT,
  symbol       TEXT NOT NULL,
  side         TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  px           DOUBLE PRECISION NOT NULL,
  size         DOUBLE PRECISION NOT NULL,
  liquidity    TEXT NOT NULL CHECK (liquidity IN ('maker', 'taker')),
  fee          DOUBLE PRECISION NOT NULL,
  fee_token    TEXT NOT NULL,
  closed_pnl   DOUBLE PRECISION NOT NULL,
  dir          TEXT NOT NULL,
  liquidated   BOOLEAN NOT NULL DEFAULT FALSE,
  filled_at    TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (account_key, tid)
);

CREATE INDEX IF NOT EXISTS hl_fills_time_idx ON pooter.hl_fills (account_key, filled_at DESC);
