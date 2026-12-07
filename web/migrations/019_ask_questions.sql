-- Ask box (home page "Your day", POST /api/brief/chat): questions and quotas.
-- Writers: lib/ask-log.ts recordAskQuestion() (fire-and-forget, after each
-- answer) and lib/ask-quota.ts (counters, before each answer).
--
-- ask_questions keeps what readers ask so we can see what the record does
-- not cover. The question is stored with emails, phone numbers and long
-- digit strings redacted; the visitor is a salted SHA-256 of the IP, never
-- the IP itself.
--
-- ask_counters holds the daily counters that used to live in memory and
-- reset on every deploy: per-visitor questions, the site-wide daily cap and
-- the web searches used. One row per (UTC day, key).

CREATE TABLE IF NOT EXISTS pooter.ask_questions (
  id              BIGSERIAL PRIMARY KEY,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  question        TEXT NOT NULL,              -- redacted before storage
  topic           TEXT NOT NULL,              -- brief topic chip: all, uk, world…
  ip_hash         TEXT,                       -- salted SHA-256 of the client IP
  answered        BOOLEAN NOT NULL DEFAULT FALSE,
  used_web        BOOLEAN NOT NULL DEFAULT FALSE,
  market          BOOLEAN NOT NULL DEFAULT FALSE,  -- market data was added as context
  feed_sources    INTEGER NOT NULL DEFAULT 0,
  record_sources  INTEGER NOT NULL DEFAULT 0,
  web_sources     INTEGER NOT NULL DEFAULT 0,
  web_searches    INTEGER NOT NULL DEFAULT 0,
  provider        TEXT,
  model           TEXT,
  latency_ms      INTEGER,
  error           TEXT
);

CREATE INDEX IF NOT EXISTS ask_questions_created_at_idx
  ON pooter.ask_questions (created_at DESC);

CREATE TABLE IF NOT EXISTS pooter.ask_counters (
  day     DATE NOT NULL,
  key     TEXT NOT NULL,                      -- 'global', 'web_search', 'ip:<hash>'
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);
