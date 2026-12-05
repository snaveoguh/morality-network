-- Score snapshots — durable time series of the sentiment/moral topic scores.
-- Writer: lib/score-history.ts recordSnapshot() (web, fire-and-forget).
-- Why: the JSON history file lives on the container disk and is wiped on
-- every deploy, so we have never had more than a few weeks of scores. This
-- keeps every snapshot, forever, so we can test whether scores lead prices.
--
-- Every signal component is stored separately, and score_ex_market is the
-- composite recomputed WITHOUT the 24h price-change component. Asset scores
-- (btc, eth) include price by construction, so any "does the score predict
-- price" test must use score_ex_market or the raw components.

CREATE TABLE IF NOT EXISTS pooter.score_snapshots (
  id                  BIGSERIAL PRIMARY KEY,
  taken_at            TIMESTAMPTZ NOT NULL UNIQUE,  -- snapshot.generatedAt
  global_score        INTEGER NOT NULL,
  global_score_ex_market INTEGER,                   -- article-weighted mean of score_ex_market
  feed_items_scanned  INTEGER,
  corpus_mode         TEXT,
  event_count         INTEGER,
  raw_article_count   INTEGER,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS score_snapshots_taken_at_idx
  ON pooter.score_snapshots (taken_at DESC);

CREATE TABLE IF NOT EXISTS pooter.score_snapshot_topics (
  snapshot_id         BIGINT NOT NULL REFERENCES pooter.score_snapshots(id) ON DELETE CASCADE,
  taken_at            TIMESTAMPTZ NOT NULL,         -- denormalised for time-range scans
  slug                TEXT NOT NULL,
  category            TEXT NOT NULL,                -- 'asset' | 'thematic'
  score               INTEGER NOT NULL,             -- composite as shown on site
  score_ex_market     INTEGER NOT NULL,             -- composite with market component removed
  sentiment_score     DOUBLE PRECISION,
  severity_score      DOUBLE PRECISION,
  volume_score        DOUBLE PRECISION,
  contradiction_score DOUBLE PRECISION,
  contradiction_ratio DOUBLE PRECISION,
  market_score        DOUBLE PRECISION,             -- NULL for thematic topics
  bias_spread_score   DOUBLE PRECISION,
  article_count       INTEGER,
  event_count         INTEGER,
  source_count        INTEGER,
  PRIMARY KEY (snapshot_id, slug)
);

CREATE INDEX IF NOT EXISTS score_snapshot_topics_slug_taken_idx
  ON pooter.score_snapshot_topics (slug, taken_at DESC);
