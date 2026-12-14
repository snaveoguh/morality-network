-- AI spend meter: the source of truth for AI_BUDGET_* caps, on the web
-- app's own Postgres. Writer: lib/server/ai-meter.ts insertMeterEvent()
-- (one row per provider call, from ai-provider.ts recordAIUsageSafely).
-- Reader: lib/server/ai-meter.ts summary query, behind
-- ai-telemetry.ts fetchAIUsageSummary() / getAIProviderBudgetState().
--
-- Why: the meter used to live only on the indexer. When the indexer had no
-- running deployment (from 2026-11-10) every meter read failed, and paid
-- providers fail closed on an unreadable meter, so the Ask box refused every
-- question. Postgres stayed up the whole time.
--
-- Holds no prompt or answer text and no request metadata: counts, prices,
-- status and a short provider error (dropped for private Ask).
--
-- private_ask_counters: per-day counters for POST /api/ask/private
-- (lib/private-ask.ts). Keys are 'global' and 'ip:<hash>', where the hash is
-- SHA-256 of the IP under a salt that changes every UTC day, so a visitor's
-- rows on different days cannot be linked. Never a raw IP.

CREATE TABLE IF NOT EXISTS pooter.ai_spend_events (
  id              BIGSERIAL PRIMARY KEY,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  task            TEXT NOT NULL,
  provider        TEXT NOT NULL,
  model           TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('success', 'error', 'budget-blocked')),
  input_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens   INTEGER NOT NULL DEFAULT 0,
  total_tokens    INTEGER NOT NULL DEFAULT 0,
  latency_ms      INTEGER NOT NULL DEFAULT 0,
  cost_microusd   BIGINT NOT NULL DEFAULT 0,  -- USD millionths
  error           TEXT                        -- first 240 chars; NULL for private Ask
);

CREATE INDEX IF NOT EXISTS ai_spend_events_created_at_idx
  ON pooter.ai_spend_events (created_at DESC);

CREATE TABLE IF NOT EXISTS pooter.private_ask_counters (
  day     DATE NOT NULL,
  key     TEXT NOT NULL,                      -- 'global' or 'ip:<daily-salted hash>'
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);
