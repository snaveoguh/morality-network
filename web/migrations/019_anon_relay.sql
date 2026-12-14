-- Anonymous comments relayer (docs/PRIVACY_SPEC.md §2h, §6).
-- Writer: lib/anon/relay-store.ts (POST /api/relay/comment and the batch
-- submitter tick in lib/anon/relay-submitter.ts).
--
-- Privacy rules for every table here:
--   * relay_queue holds ONLY the signed payload, which is public once posted.
--     No IP, no headers, no accept time (no created_at on purpose). A row is
--     deleted once its receipt lands or its nonce is found used.
--   * Rate-limit counters key on a salted, daily-rotated IP hash, never a raw
--     IP. Old windows are deleted by the tick.

CREATE TABLE IF NOT EXISTS pooter.relay_queue (
  id            BIGSERIAL PRIMARY KEY,
  handle        TEXT NOT NULL,                      -- checksummed handle address (from payload)
  nonce         TEXT NOT NULL,                      -- 0x + 64 hex (from payload)
  payload       JSONB NOT NULL,                     -- the signed payload, verbatim fields
  status        TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'sending', 'sent')),
  tx_hash       TEXT,                               -- set once broadcast
  reserved_wei  NUMERIC(78, 0),                     -- daily-cap reservation for this send
  reserved_day  DATE,                               -- UTC day the reservation was booked on
  UNIQUE (handle, nonce)                            -- a verbatim resubmit is a no-op
);

CREATE INDEX IF NOT EXISTS relay_queue_status_idx
  ON pooter.relay_queue (status);

-- One row per UTC day. spent_wei includes open reservations; each is
-- reconciled to the real receipt cost (gasUsed × effectiveGasPrice + L1 fee).
CREATE TABLE IF NOT EXISTS pooter.relay_daily_spend (
  day           DATE PRIMARY KEY,
  spent_wei     NUMERIC(78, 0) NOT NULL DEFAULT 0,
  posts_landed  INTEGER NOT NULL DEFAULT 0
);

-- Rate-limit counters.
--   scope 'handle_min' : key = handle,  window = start of the UTC minute
--   scope 'handle_day' : key = handle,  window = start of the UTC day
--   scope 'ip_day'     : key = IP hash, window = start of the UTC day
-- spend_wei is only used by 'ip_day' (estimated budget share, §2h).
CREATE TABLE IF NOT EXISTS pooter.relay_rate_counters (
  scope         TEXT NOT NULL CHECK (scope IN ('handle_min', 'handle_day', 'ip_day')),
  key           TEXT NOT NULL,
  window_start  TIMESTAMPTZ NOT NULL,
  count         INTEGER NOT NULL DEFAULT 0,
  spend_wei     NUMERIC(78, 0) NOT NULL DEFAULT 0,
  PRIMARY KEY (scope, key, window_start)
);

CREATE INDEX IF NOT EXISTS relay_rate_counters_window_idx
  ON pooter.relay_rate_counters (window_start);

-- Per-entity slow mode (§2h), set by the operator with SQL for now:
--   INSERT INTO pooter.relay_slow_mode (entity_hash, extra_pow_bits, handle_per_day)
--   VALUES ('0x…', 2, 5) ON CONFLICT (entity_hash) DO UPDATE SET …;
CREATE TABLE IF NOT EXISTS pooter.relay_slow_mode (
  entity_hash     TEXT PRIMARY KEY,                 -- lowercase 0x + 64 hex
  extra_pow_bits  INTEGER NOT NULL DEFAULT 0 CHECK (extra_pow_bits BETWEEN 0 AND 8),
  handle_per_day  INTEGER CHECK (handle_per_day IS NULL OR handle_per_day > 0)
);
