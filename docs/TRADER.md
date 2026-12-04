# The Hyperliquid trader: what it does and where its signals come from

Status: code review of `origin/dev` at `cd1ed0d` (2026-12-04). The trading code
(`web/src/lib/trading/`, `web/src/worker/`) has had no changes since `8c21153`, so
`dev` and `main` match. The worker is deployed from a clone with `railway up`
(GRAPEVINE nodes 31, 53, 56), so "dev = live" depends on that clone matching `dev`.
This review changed no code or config.

All paths below are relative to `web/src/`. "Leveraged PnL" means return on margin:
price move × leverage.

---

## 0. Live configuration (last known, unverified)

These values come from the session brief (as of Sep 2026) and from GRAPEVINE. They
may have changed since. Nothing here was read from Railway.

| Setting | Env var the code actually reads | Last known | Code default |
|---|---|---|---|
| Venue | `TRADER_EXECUTION_VENUE` | `hyperliquid-perp` | `base-spot` |
| Run mode | `TRADER_EXECUTION_MODE` | `worker` | `request` (trader task does nothing) |
| Dry run | `TRADER_DRY_RUN` | `false` | `true` |
| Worker tasks | `WORKER_TASKS` | `trader,swarm` | `scanner,swarm` |
| Leverage | `HYPERLIQUID_DEFAULT_LEVERAGE` | 3 | 20 |
| Max leverage | `TRADER_MAX_LEVERAGE` | 5 | 40 |
| Max position | `TRADER_MAX_POSITION_USD` | 65 | 150 |
| Min confidence | `TRADER_MIN_SIGNAL_CONFIDENCE` | 0.75 | 0.82 |
| Stop loss | `TRADER_STOP_LOSS_PCT` | 0.08 | 0.12 |
| Take profit | `TRADER_TAKE_PROFIT_PCT` | 0.20 | 0.30 |
| Trailing stop | `TRADER_TRAILING_STOP_PCT` | 0.06 | 0.08 |
| Trail activation | `TRADER_TRAILING_STOP_ACTIVATION_PCT` | 0.04 | 0.04 |
| Direction | `TRADER_DIRECTION_MODE` | `both` | `both` |
| Conviction override | `TRADER_CONVICTION_SYMBOLS` | `OFF` (node 59) | `""` (off) |
| Technical weight | `SIGNAL_WEIGHT_TECHNICAL` | 0.40 (node 31) | 0.26 |
| Circuit breaker | `TRADER_CIRCUIT_BREAKER_LOSSES` | 3 (node 31) | 2 |
| Builder dexes | `HYPERLIQUID_BUILDER_DEXES` | `xyz` (node 33) | `""` |

The brief's short names (`MAX_POSITION_USD`, `MIN_SIGNAL_CONFIDENCE`) are not what
the code reads. The real names have a `TRADER_` prefix (`lib/trading/config.ts:305`,
`:311`). If an unprefixed name was set on Railway, it has no effect.

**About "armed long-only in July":** node 31 (2026-07-20, afternoon) set
`TRADER_DIRECTION_MODE=long-only`. Node 32, the same evening, set it back to `both`.
Shorting has been allowed since then.

Values to confirm on `pooter-agent-worker` before relying on this doc:
`HYPERLIQUID_ENTRY_USD` (see §3.4: positions of about $65 mean this is set to 65 or
more), `TRADER_MIN_HOLD_MS`, `TRADER_MAX_OPEN_POSITIONS`, `TRADER_MAX_PORTFOLIO_USD`,
`WORKER_TRADER_INTERVAL_MS` (node 70 describes "60s ticks"), `AGENT_HUB_URL`,
`BRAVE_SEARCH_API_KEY` and `WALLET_FLOW_WHALE_ADDRESSES`.

---

## 1. Cadence and the cycle

### 1.1 Scheduling
- The worker starts each task listed in `WORKER_TASKS` (`worker/index.ts:82-101`). The
  trader task only trades when `TRADER_EXECUTION_MODE=worker`; otherwise it logs a
  skip (`worker/index.ts:336-340`, `lib/runtime-mode.ts:20`).
- **Interval:** `WORKER_TRADER_INTERVAL_MS`, default **120 000 ms (2 min)**
  (`worker/index.ts:564`). It also runs once at boot unless `WORKER_RUN_ON_START=false`
  (`worker/index.ts:539`). If a cycle is still running when the next tick fires, the
  tick is skipped (`worker/index.ts:482-486`).
- **Swarm task** (`WORKER_SWARM_INTERVAL_MS`, default 300 000 ms,
  `worker/index.ts:562`): fetches all RSS feeds, clusters them, and writes per-symbol
  news rows to `pooter.signals` with a 2 h TTL (`worker/index.ts:299-330`,
  `lib/trading/swarm-signals.ts:356-415`). This task is what feeds the trader's news
  input (§2.3).
- **Scalper:** a separate WebSocket strategy. It is off unless `SCALPER_ENABLED=true`
  (`lib/trading/config.ts:491`, `worker/index.ts:577`). Not covered here.
- `runTraderCycles()` builds one `TraderEngine` per runner and caches it
  (`lib/trading/engine.ts:2450-2518`). A second runner exists only with
  `TRADER_BASE_PARALLEL_ENABLED`. Engine state kept in memory, such as the circuit
  breaker pause timer, is lost when the worker restarts.

### 1.2 `runCycle()` steps (`lib/trading/engine.ts:160-297`)
1. Count open positions by syncing live from Hyperliquid (`:175`, `:310-467`). Each HL
   position is upserted into the position store as `hl:{symbol}:{marketId}`. A stored
   position that is missing from HL is closed as `manual`, but only after a close fill
   confirms it, or after 3 misses spread over at least 5 minutes (`:69-70`, `:416-463`).
2. Readiness gate (`:177-183`). For HL: the market is reachable, and account value is at
   least `HYPERLIQUID_MIN_ACCOUNT_VALUE_USD` (default 100, `config.ts:360`). If this
   fails, the cycle stops.
3. Move idle spot USDC into perp margin (`:187-195`).
4. **Circuit breaker** (`:198-221`, see §6.4). If it trips, the cycle only checks exits
   and then returns.
5. Fetch **aggregated news signals**: `getAggregatedMarketSignals({limit: 250,
   minAbsScore: 0.2})` (`:224-236`). These are used both for entries and for the
   signal-reversal exit.
6. **Exits:** `evaluateOpenPositions` (`:238`, `:775-1037`; see §5).
7. **Autoresearch** runs if this cycle closed anything (`:241-247`; see §3.7).
8. Fetch scanner candidates. This is for spot trading. On HL a failure is ignored. If
   the scanner returns nothing and news exists, one dummy candidate is added so the
   entry loop runs (`:258-270`).
9. **Entry loop** (`:275-292`). For each candidate it calls `tryOpenHyperliquidPosition`,
   which scans **every watch market** and picks the single best one (§3). The loop stops
   after `TRADER_MAX_NEW_ENTRIES_PER_CYCLE` entries (default **1**, `config.ts:304`). The
   candidate itself is ignored on HL. If nothing qualifies, the same scan runs again for
   each remaining scanner candidate. Most signal sources are cached, so the result is
   the same, but candles and the HL market data are fetched again each time.

**Entries per cycle:** at most `TRADER_MAX_NEW_ENTRIES_PER_CYCLE` (default 1). There is
no daily limit.

### 1.3 Watch list
- `HYPERLIQUID_WATCH_MARKETS`, default
  `BTC,ETH,SOL,HYPE,XRP,SUI,DOGE,LINK,AVAX,BNB,PAXG,TAO,ZEC,FET,BCH,WLD,AAVE,OP,ARB`
  (`config.ts:361`). Builder-dex markets are written `xyz:TSLA`.
- `TRADER_HL_SIGNAL_BLOCKLIST`, default `SPX,DJI,NDX,VIX,RUT,IXIC` (`engine.ts:1542-1547`).
  A watch market on this list is never evaluated (`engine.ts:1640`). Node 32 put `SPX`
  in the watch list, but the blocklist means it is skipped.

---

## 2. Signal sources (every input that can vote long or short)

Everything below is called from `tryOpenHyperliquidPosition` (`engine.ts:1639-1827`),
once per watch market per scan.

Before any source runs, a market is skipped if: an open position exists on the same
underlying (`:1642`); the scalper holds it (`:1651`); it closed within the last 10
minutes (`:1655`); the performance gate has benched it (`:1659-1668`); or the global
lock is set (`:1670`). After that, **if technical is neutral and there is no news
signal, the market is skipped** (`:1690`).

Composite weights are set by `SIGNAL_WEIGHT_*` and renormalised to sum to 1
(`composite-signal.ts:78-94`). A source that is missing or neutral gets weight 0, and
the remaining weights are renormalised again (`:141-156`).

| # | Source | Data | Cache | Weight env (default → share) | Live? |
|---|---|---|---|---|---|
| 1 | Technical | HL candles, **15m × 100** | none (candles fetched every scan) | `SIGNAL_WEIGHT_TECHNICAL` 0.26 → 26% (live 0.40 → about 35%) | **Live** |
| 2 | Pattern (LLM) | the same 15m candles (last 50) plus the technical readings | 15 min per symbol (`TRADER_PATTERN_CACHE_MS`), 5 min on failure | `SIGNAL_WEIGHT_PATTERN` 0.20 | **Live**, only when technical is directional |
| 3 | News | newsdesk, then `pooter.signals`, then editorial archive, then raw RSS | 2 h swarm window; 48 h editorial; 24 h newsdesk/council rows | `SIGNAL_WEIGHT_NEWS` 0.20 | **Live** |
| 4 | Market data | HL funding + OI change; Fear & Greed is fetched but **never votes** | funding 5 min, OI 3 min | `SIGNAL_WEIGHT_MARKET_DATA` 0.14 | **Live** (main dex only) |
| 5 | Wallet flow | HL `clearinghouseState` of the addresses in `WALLET_FLOW_WHALE_ADDRESSES` | 5 min | `SIGNAL_WEIGHT_WALLET_FLOW` 0.08 | **Dead unless that env var is set** |
| 6 | Web intelligence (LLM) | 2 Brave searches, then LLM extraction | 20 min | `SIGNAL_WEIGHT_WEB_INTEL` 0.12 | **Dead unless `BRAVE_SEARCH_API_KEY` is set** |
| 7 | Council deliberation (LLM) | one LLM call writing 4 "analyst" arguments | 10 min (Redis plus memory) | not weighted: changes confidence or **overrides direction** after the composite | **Live** if any provider is configured |
| – | Moral gate | – | – | – | **Dead**: commented out (`engine.ts:1855-1857`) |
| – | Risk advisory (Venice) | – | – | – | **Dead in the trader**: only `/api/trading/risk-advisor` uses it |
| – | Self-learning adaptive weights | – | – | – | **Not applied** (see §3.7) |

### 2.1 Technical (`lib/trading/technical.ts`)
- Fetch: `fetchCandles(config, symbol, "15m", 100)` from the HL `/info candleSnapshot`
  endpoint (`engine.ts:1682`, `hyperliquid.ts:1131-1171`). That covers about 25 hours.
  With fewer than 55 candles the result is neutral (`technical.ts:434`).
- Indicator votes (`technical.ts:294-421`):
  - **RSI(14)**, weight 0.15: below 35 votes long, above 65 votes short. This is
    mean-reversion.
  - **Ichimoku**, 0.20: votes run from +1 down to −1 based on cloud colour, the
    Tenkan/Kijun (TK) cross and price against the cloud.
  - **MACD(12/26/9)**, 0.225: the sign of the histogram.
  - **EMA 9/21/55**, 0.225: a golden or death cross, or full alignment.
  - **Bollinger %B**, 0.10: below 0.2 votes long, above 0.8 votes short. This is
    mean-reversion.
  - **Volume/VWAP**, 0.10: high volume with price above or below VWAP.
- Output (`technical.ts:466-509`):
  - `direction`: long if the weighted sum is above 0.1, short if below −0.1.
  - `strength` = |weighted sum|.
  - `confidence` = the share of indicator weight that agrees with the majority, **with
    abstaining (vote 0) indicators counted as agreeing** (`:476`). A weak signal can
    therefore show high confidence (node 59).

### 2.2 Pattern detector (`lib/trading/pattern-detector.ts`)
- One LLM call, `generateTextForTask({task: "tradingPatternDetection"})`, with
  temperature 0.1, max 500 tokens and an 8 s timeout (`:149-157`). It sends the last 50
  15m candles plus the technical readings.
- Provider order (`lib/ai-provider.ts:374-400`, `lib/ai-models.ts:86-103`, `:226`): the
  Agent Hub (`AGENT_HUB_URL`, the Groq/Together router on heartfelt-flow) first, then
  `AI_FAST_PROVIDER_ORDER`, default `ollama, venice, openai, anthropic` (models
  `OLLAMA_FAST_MODEL` qwen2.5:7b / `VENICE_FAST_MODEL` qwen3-4b / `OPENAI_FAST_MODEL`
  gpt-5-mini / `ANTHROPIC_FAST_MODEL` claude-haiku-4-5). An analyst endpoint goes first
  only if `ANALYST_ENABLED` includes `ta`.
- Output: `overallDirection` and the LLM's own `overallConfidence` from 0 to 1. This
  value is used as both strength and confidence (`composite-signal.ts:170-176`).
- It runs only when technical is directional (`engine.ts:1697`), and it sees the
  technical readings, so it is **not an independent vote**: it largely repeats
  technical.

### 2.3 News (`lib/trading/signals.ts:320-561`, `lib/trading/swarm-signals.ts`)
`getAggregatedMarketSignals` takes the first of these that returns data:
1. **Newsdesk:** `GET ${AGENT_HUB_URL}/v1/newsdesk/signals` with a 10 s timeout
   (`signals.ts:285-311`). These are LLM-synthesised. If it returns any signals, they
   are used exactly as given.
2. **Postgres `pooter.signals`** through `fetchAggregatedNewsSignalsFromPostgres(2)`
   (`swarm-signals.ts:430-541`):
   - Rows written by the swarm, editorial, newsdesk and council producers.
   - Each producer has its own window: 2 h for swarm, 48 h for editorial (decayed with
     an 18 h half-life), 24 h for newsdesk and council (`:417-427`).
   - Bullish and bearish strengths are summed per symbol. The result is damped by
     contradiction: `score = |net| × (1 − 0.5 × min/max)`, capped at 1.
   - If Postgres returns nothing, the swarm is computed inline from RSS
     (`signals.ts:350-371`).
3. **Editorial archive** from the indexer: confidence × significance × recency (48 h
   e-fold) × horizon weight, at least 2 observations per symbol, and SPX/DXY relayed to
   BTC/ETH at half weight (`signals.ts:388-561`).
4. **Raw RSS sentiment snapshot** (`signals.ts:213-278`).

How swarm rows get a direction:
- A **keyword count** over the cluster's canonical claim (`swarm-signals.ts:138-172`):
  bullish words against bearish words, discounted when contradictions exist. A cluster
  with 5 or more contradiction flags is dropped.
- Gold and silver flip direction on conflict words or de-escalation words (`:183-200`).
- Strength = min(0.75, 0.25 + 0.06 × item count), reduced for contradictions, plus up
  to 0.10 for source credibility (`:232-285`).
- Symbols are matched by regex, including broad macro mappings: "fed"/"inflation" →
  BTC, "war"/"sanctions" → PAXG, "tariff"/"dollar" → DXY (`swarm-signals.ts:22-79`).

How the engine uses news (`engine.ts:1556-1569`, `composite-signal.ts:178-185`):
- Signals with `contradictionPenalty > 0.7` are dropped.
- The composite uses `strength = min(1, score / 2)`, so **news strength and confidence
  are at most 0.5**.
- A news signal is never neutral. Whenever one exists, it votes.

### 2.4 Market data (`lib/trading/market-signals.ts`)
- **Fear & Greed** (alternative.me): fetched, but hard-coded neutral with strength 0, so
  it is never used for trading (`:70-100`).
- **Funding** from HL `metaAndAssetCtxs`, main dex only:
  - It is contrarian: funding above +0.01% per 8 h votes **short**, below −0.01% votes
    **long**.
  - Strength = (|f| − 0.0001) / 0.0004, capped at 1. Confidence 0.5 (`:121-180`).
- **Open interest change** against a baseline stored in Redis:
  - If OI changed by more than 2%: direction follows the sign of funding. Falling OI
    gives neutral. Confidence 0.4 (`:270-385`).
  - The baseline is **overwritten on every uncached call** (`:307`), roughly every
    3 min, so this measures a 3-minute OI change. It is rarely more than 2%.
- These are combined by weighted majority (`composite-signal.ts:308-343`). Confidence =
  (number of non-neutral sub-signals) / 3, so at most 0.67 (Fear & Greed never counts).
- `xyz:` builder-dex symbols are not in the main-dex universe, so funding and OI give
  neutral for them (GRAPEVINE node 36 notes the same).

### 2.5 Wallet flow (`lib/trading/wallet-flow.ts`)
- Reads `WALLET_FLOW_WHALE_ADDRESSES`, a comma list (`:63-69`). If it is empty the
  result is neutral, which means the source is absent.
- Otherwise at least 2 whales must hold a position, and at least 60% of them must be on
  the same side. Confidence is at most 0.7 (`:154-290`).

### 2.6 Web intelligence (`lib/trading/web-intelligence.ts`)
- Needs `BRAVE_SEARCH_API_KEY` (`:69`, `:260`). Without it the source returns null.
- Two Brave searches over the past day: "price prediction support resistance" and
  "sentiment reddit".
- Then `generateTextForTask({task: "webIntelligence"})` on the fast provider chain
  extracts sentiment, a confidence from 0 to 100, support and resistance levels, and a
  `regime` label.
- Strength gets a 1.3× boost when price is within 3% of a level (`:284-300`).
- The levels become `dynamicTpLevels` (§5). The `regime` label is stored but **not used
  in any decision**.

### 2.7 Council deliberation (`lib/trading/council-signal.ts`, `lib/trading/deliberation.ts`)
- It runs **only after the composite is already long or short** (`engine.ts:1750-1762`).
- Cache: the latest record for the symbol if under 10 min old (`council-signal.ts:155-159`).
- Otherwise one call to `generateTextForTask({task: "councilDeliberation"})` on the
  fast chain, with temperature 0.5, 1024 tokens and a 12 s timeout (`:165-172`).
- The prompt includes technical, Fear & Greed, funding, OI and news. It **does not**
  include pattern, wallet flow or web intelligence (`:60-120`). The LLM picks the
  `winningPosition` itself.
- **`argumentQuality` measures the form of the answer, not its correctness**
  (`deliberation.ts:65-87`):
  - 0.4 × min(1, unique data points / 12)
  - plus 0.3 if any argument rebuts another
  - plus 0.3 × the share of "vulnerabilities" containing a digit or a word like
    "below/above/breaks".

  Any well-formed answer with numbers in it scores about 0.6 to 0.9.
- What it does (`engine.ts:1769-1818`):
  - **Agrees** with the composite: confidence += quality × 0.25.
  - **Disagrees with quality > 0.6:** the composite's **direction is replaced** with the
    council's, and confidence is set to quality × 0.8 (for example 0.7 → 0.56).
    **Confidence is not checked against `minSignalConfidence` again** after this, so the
    trade goes ahead below the 0.75 bar.
  - **Disagrees with quality 0.3 to 0.6:** confidence −= quality × 0.2. If that drops it
    below `minSignalConfidence`, the result becomes neutral.
  - **Quality below 0.3, or HOLD:** no change.

So the council does not veto trades. At ordinary quality scores it **reverses** them.

---

## 3. From votes to an order

### 3.1 Combining votes (`composite-signal.ts:112-292`)
- **Abstention:** a source that is null or neutral is left out, and the remaining
  weights are renormalised. News always counts when present.
- **Direction** is the sign of Σ(direction × strength × weight), with a ±0.05 dead
  band (`:158-211`).
- **Confidence** is Σ(source confidence × weight), capped at 1 (`:214`):
  - It is a weighted *average* of each source's self-reported confidence, and it does
    not depend on whether the sources agree on direction.
  - Adding news (at most 0.5) or market data (at most 0.67) **lowers** confidence
    (node 59).
- **Agreement rule** (`:217-231`):
  - The winning direction needs at least `TRADER_MIN_COMPOSITE_AGREEMENT_COUNT` votes
    (default **2**).
  - **Opposing votes do not block it.** For example, 2 long against 3 short passes if
    the weighted sum is long.
  - With one source or none, the rule passes automatically. A single source then has
    its confidence capped at its strength (`:237-250`).
- **Threshold:** `confidence < minSignalConfidence` makes the result neutral (`:259`).
  Here `minSignalConfidence` is `TRADER_MIN_SIGNAL_CONFIDENCE`: default 0.82, last
  known 0.75.
- Because pattern runs only when technical is directional and sees technical's
  readings, "technical + pattern" meets the 2-vote rule from what is mostly one
  15-minute candle read.

### 3.2 Picking the trade
- Each watch market goes through: composite, then council, then (if still
  directional) it becomes a candidate.
- The **single highest-confidence** candidate across the whole watch list wins
  (`engine.ts:1820-1826`). Nothing compares it with what is already open (§7).

### 3.3 Direction mode (`engine.ts:1844-1853`)
- `TRADER_DIRECTION_MODE` takes `long-only`, `short-only` or `both`. Default `both`
  (`config.ts:318`).
- It filters only after the best candidate is chosen. If the best candidate is a
  disallowed short, the cycle opens nothing, even if a valid long existed.

### 3.4 Kelly sizing (`lib/trading/kelly.ts`, `engine.ts:1859-1917`)
**Inputs:**
- The journal is every closed position in the store (`positionsToJournal(store.getAll())`).
  Its PnL is in cash dollars, taken from HL's figure where the sync captured it
  (`trade-journal.ts:13-63`).
- `compositeConfidence` = the composite confidence clamped to 0.1–1, after any council
  change.
- `accountValueUsd`: the live HL account value. If that fails, `TRADER_MAX_PORTFOLIO_USD`.
- `stopDistancePct` = `TRADER_STOP_LOSS_PCT`.

**Win probability** (`kelly.ts:149-169`):
- With 0 trades: winProb = confidence, and the win/loss ratio is assumed to be 1.5.
- With 1 to 9 trades: 0.6 × confidence + 0.4 × historical win rate.
- With 10 or more: 0.3 × confidence + 0.7 × historical win rate.
- The history is global, or per symbol once the journal has 100 or more trades.

**Kelly fraction:**
- f* = (bp − q) / b. If it is 0 or below, the trade is skipped (`:174-189`). This is the
  only Kelly veto.
- Phase multiplier: ¼ below 10 trades, ½ from 10 to 99, ⅔ at 100 or more (`:104-108`).
- It drops to ¼ if the drawdown over the last 20 trades exceeds 15% (`:195-198`).
- The final fraction is capped at 0.25.

**Size:**
- Kelly notional = account × fraction / max(0.005, stopDistancePct), capped at
  `TRADER_MAX_POSITION_USD` (`:204-218`).
- `stopDistancePct` is the *leveraged-PnL* stop (0.08). At 3x the real price stop is
  about 2.7%, so Kelly's risk per trade is about a third of what it intends.
- **Order notional** = min(Kelly notional, `HYPERLIQUID_ENTRY_USD` × clamp(confidence,
  0.75, 1.5), `TRADER_MAX_POSITION_USD`). It is then raised to HL's minimum order
  (about $10) if needed (`engine.ts:1900-1917`).
- Confidence is at most 1, so the middle term is at most `HYPERLIQUID_ENTRY_USD`
  (default **30**, `config.ts:359`). The observed $65 positions mean
  `HYPERLIQUID_ENTRY_USD` is at least 65 on the worker. Unverified.

**Leverage:**
- Kelly sets it to max(`HYPERLIQUID_DEFAULT_LEVERAGE`, floor(notional / account)),
  capped at `TRADER_MAX_LEVERAGE` (`kelly.ts:208-215`).
- The order uses min(that, `TRADER_MAX_LEVERAGE`) (`engine.ts:1948-1954`).
- With $65 notional on a few-hundred-dollar account, that is the default leverage (3x).
  Margin is cross, except on HIP-3 markets that are isolated-only (`hyperliquid.ts:920-924`).

**Probation caps:** the code has nothing called probation. The July "probation"
(node 31) was env caps only. The things that act like probation:
- Kelly's ¼ multiplier while cold
- the drawdown override above
- the per-symbol performance gate's single "probe" trade (§6.2)

**Conviction override** (`engine.ts:1883-1898`, `:2152-2199`):
- It runs only when `TRADER_CONVICTION_SYMBOLS` lists the symbol. It replaces Kelly,
  the caps and the stops. It is off live (node 59 set the sentinel `OFF`).

### 3.5 Fee hurdle (`engine.ts:1919-1930`)
- Expected edge = notional × confidence × 0.01. Fees = notional × **0.0007**. The trade
  is skipped if edge < fees × `TRADER_FEE_HURDLE_MULTIPLIER` (default 3.0).
- This reduces to **confidence ≥ 0.21**. With HL's real round trip of **0.0009**
  (0.045% taker per side) it would be confidence ≥ 0.27.
- Entries need at least 0.75, or about 0.48 after a council override, so **the fee gate
  never blocks anything**.
- The 0.0007 constant also appears at `engine.ts:66`, where it is used for estimated
  fees in performance reporting.

### 3.6 Position and portfolio caps
- `TRADER_MAX_OPEN_POSITIONS`, default 2 (`config.ts:303`). Checked against live HL
  positions at the start of each entry attempt (`engine.ts:1536-1540`).
- `TRADER_MAX_PORTFOLIO_USD`, default 600 (`config.ts:306`). If open notional plus the
  new order is over the cap, it **throws** "portfolio limit reached". The entry loop
  records that as an error and retries the next scanner candidate (`engine.ts:1932-1941`).
- `TRADER_MAX_POSITION_USD`, default 150.
- `TRADER_MAX_LEVERAGE`, default 40.

### 3.7 Do self-learning, autoresearch or risk advisory change live parameters?
- **Autoresearch** (`lib/trading/autoresearch.ts`) is live, with limits:
  - When a cycle closes something (`engine.ts:241-247`), it checks whether
    `AUTORESEARCH_TRADES_PER_CYCLE` (default 50) closes have happened since the last
    cycle. That counter lives in memory and starts at 0 on each process start (`:29`, `:36`,
    `:281-285`).
  - If so, the LLM proposes one parameter change, and an experiment is saved to Redis
    `pooter:experiments`.
  - While an experiment has status `running`, **its signal weights replace the
    `SIGNAL_WEIGHT_*` env weights** in every composite (`engine.ts:1729`,
    `autoresearch.ts:397-411`).
  - Any stop, take-profit, min-confidence or leverage change in the experiment is **not
    applied**. The engine reads those from config.
  - When the experiment is adopted or rejected, the override stops and the env weights
    return. Adoption saves nothing that the engine reads.
  - Experiment trade counting (`:260-264`) moves about half as fast as real closes, so
    an experiment runs for about 2 × `AUTORESEARCH_MIN_EXPERIMENT_TRADES` (default 30).
  - **Check Redis `pooter:experiments` for a `running` entry to see whether live weights
    are overridden right now.**
- **Self-learning** (`lib/trading/self-learning.ts`): used only to build autoresearch's
  report and by `/api/trading/learning`. Its "adaptive weights" are never passed to the
  engine.
- **Risk advisory** (`lib/trading/risk-advisory.ts`): not imported by the engine. It is
  used only by `/api/trading/risk-advisor`.

---

## 4. Long or short, and trend/regime filters

- **Direction** is the sign of the composite's weighted score (§3.1), unless the
  council reverses it (§2.7).
- The only direction control is `TRADER_DIRECTION_MODE` (§3.3). There is no per-symbol
  setting. `TRADER_CONVICTION_DIRECTION` applies only to conviction entries.
- **There is no higher-timeframe trend or regime filter.**
  - The longest price context any source sees is 100 × 15m candles, about 25 h. The
    slowest average is the 55-period EMA on 15m, about 14 h (`technical.ts:207-228`).
  - `fetchTechnicalSignal` accepts `1h`/`4h`, but the engine always passes `15m`
    (`engine.ts:1682`).
  - Web intelligence's `regime` label is stored and never read.
  - News is a keyword-polarity score and is not tied to the price trend.
  - The council prompt gets no higher-timeframe data.
- RSI and Bollinger (25% of the technical vote together) are mean-reversion votes.
  Funding is contrarian. MACD, EMA and Ichimoku follow the trend. In a steady downtrend,
  "oversold" readings on 15m vote long with nothing on a higher timeframe to override
  them.

---

## 5. Exits (`engine.ts:775-1037`)

Each open position is checked every cycle, in this order. The first matching rule
closes it.

| Order | Rule | Condition | Env (default) |
|---|---|---|---|
| 1 | Max hold | age > max hold, close at market as `max-hold-time` | `TRADER_MAX_HOLD_MS` (604 800 000 = 7 days) |
| 2 | **Min hold** | age < min hold: **all other checks skipped**, except leveraged PnL < −50% (`stop-loss`) | `TRADER_MIN_HOLD_MS` (3 600 000 = **1 h**) |
| 3 | Signal reversal | the **news** signal for the exact symbol is opposite, \|score\| ≥ 0.65, contradiction ≤ 0.3, age ≥ 10 min | hard-coded (`:831-838`) |
| 4 | Stop loss | adverse price move ≥ `stopLossPct / leverage` | `TRADER_STOP_LOSS_PCT` (0.12) |
| 5 | Trailing stop | see below | `TRADER_TRAILING_STOP_PCT` (0.08), `TRADER_TRAILING_STOP_ACTIVATION_PCT` (0.04) |
| 6 | Dynamic TP | price reaches a web-intel level: 25% partial close, the last level closes all; levels refresh every 20 min | needs `BRAVE_SEARCH_API_KEY` |
| 7 | Scaled TP | leveraged PnL ≥ TP: 25% partial close | `TRADER_TAKE_PROFIT_PCT` (0.30) |

**The thresholds are in leveraged-PnL space.** The code divides by leverage to get a
price move (`:866-874`, `:887-889`). At 3x with the last-known settings:

| Setting | Leveraged | Price move at 3x |
|---|---|---|
| Stop | 8% | **2.67%** |
| Trail activation | 4% | 1.33% |
| Trail distance | 6% | 2.0% from the high/low water mark |
| TP1 | 20% | 6.67% (25% partial close) |
| Min-hold catastrophic exit | 50% | 16.7% |

The roughly −2.7% exits seen in the trade history match the 8% stop at 3x.

Details that affect results:
- **For the first hour the stop is not enforced.** The min-hold rule (`:800-821`) means a
  position can fall up to 16.7% in price at 3x before anything closes it. After the
  first hour, the 2.67% stop applies.
- **The trailing stop only runs while price is above the activation level** (`:890`):
  - The high water mark is updated only then, and the trailing exit is checked only
    then.
  - It can only fire if the high water mark reached about entry × 1.034 at 3x (1.33%
    activation, then a 2% retrace still above activation).
  - A trade that goes +3% and comes back below +1.33% is no longer managed by the
    trailing stop. It can drift all the way to the −2.67% stop.
- **Scaled TP always takes TP1 again** (`:991-1030`):
  - `tiers.find(t => pnlPct >= t.threshold)` returns the lowest tier that is met, so it
    is always TP1. Nothing records which tiers have been taken.
  - Each cycle above TP1 closes 25% of what is left, until a slice falls under HL's $10
    minimum. Then it is "skip" forever, or "full" if the remainder would also be under
    $10.
  - TP2, TP3 and TP-FULL can never be the tier selected.
- Stops are percentages saved on the position at entry (`stopLossPct`, `takeProfitPct`,
  `trailingStopPct`) and kept through every re-sync (`:360-369`). The activation
  threshold is always read from config.
- **Signal-flip exits:** only rule 3, which uses the news aggregate alone. The composite
  is not recomputed for open positions, and the council is not consulted on exits.
- **Time exits:** only the 7-day max hold.

Closing is a reduce-only market order with `TRADER_SLIPPAGE_BPS` (default 250)
(`:1196-1244`). The close is recorded in Postgres (§9).

---

## 6. Re-entry and churn controls

### 6.1 Cooldown after any close
- **10 minutes**, hard-coded, by underlying (PAXG and xyz:GOLD count as one), whatever
  the exit reason (`engine.ts:1595-1600`).
- There is no longer cooldown after a stop-loss specifically.
- `GLOBAL_POSITION_COOLDOWN_MS` (`global-position-lock.ts:113`) is only set by the
  scalper and scout (`scout.ts:300`, `:414`). The engine checks it but never sets it.

### 6.2 Per-symbol performance gate (`trade-journal.ts:262-306`, `engine.ts:1605-1668`)
- It looks at a symbol's last `TRADER_SYMBOL_GATE_LOOKBACK` (5) closes, and needs at
  least `TRADER_SYMBOL_GATE_MIN_TRADES` (3).
- The symbol is benched if its net is ≤ −`TRADER_SYMBOL_GATE_NET_LOSS_USD` ($2), or it
  has a losing streak of at least `TRADER_SYMBOL_GATE_LOSS_STREAK` (3).
- The bench lasts `TRADER_SYMBOL_GATE_COOLDOWN_MS` (48 h) from the last close. After
  that, one probe trade is allowed.
- Because at least 3 closes are needed, a symbol can trade 3 times in a row (each after
  a 10-minute wait) before the gate can act.

### 6.3 Direction flips on the same symbol
- **No rule prevents them.** Nothing compares a new entry's direction with the previous
  trade on that symbol.
- A long can close (stop, reversal or trail), and 10 minutes later a short can open on
  the same symbol.
- Flips come from three places:
  - the 15m composite turning over
  - the council override (§2.7)
  - the news reversal exit followed by a fresh entry

### 6.4 Circuit breaker (`engine.ts:197-221`, `moral-gate.ts:204-226`, `kelly.ts:238-246`)
- It counts consecutive losing closes (`pnlUsd < 0`) at the end of the whole journal, in
  close order.
- At `TRADER_CIRCUIT_BREAKER_LOSSES` or more (default 2, node 31 set 3), the cycle only
  manages exits. It sets an in-memory pause of `TRADER_CIRCUIT_BREAKER_PAUSE_MS` (1 h).
- When the pause ends, the streak is checked again. If it is still at or above the
  threshold, a new pause starts. **The streak only resets when a close with PnL ≥ 0 is
  added.**
  - With no open positions, nothing can add one, so trading stays halted until
    something changes.
  - A position that "disappeared" and was closed at its entry price records PnL 0. That
    also resets the streak.
- The pause timer is in memory and is lost on restart. The streak is not, because the
  journal is persisted.
- There is **no daily trade limit** and no daily loss limit.

---

## 7. Correlation

- Positions are deduplicated only by **underlying**. Underlying groups are PAXG/xyz:GOLD
  and the xyz equities with themselves (`engine-symbol.ts:124-158`, `engine.ts:1642`).
  Every other symbol is its own underlying.
- Nothing measures correlation or net beta across the book, and nothing limits mixed
  directions:
  - a long ETH and a short SOL and AVAX are allowed together
  - so are several same-direction crypto positions, which are effectively one bet
- The only limits are `TRADER_MAX_OPEN_POSITIONS` and `TRADER_MAX_PORTFOLIO_USD`.
- Each entry is chosen alone as the best signal of that cycle (§3.2), with no reference
  to open positions.

---

## 8. Environment variables the trader reads

Defaults are from code. `config.ts` is `lib/trading/config.ts`.

### Worker and runtime
| Var | Default | Where |
|---|---|---|
| `WORKER_TASKS` | `scanner,swarm` (+bridge/vault if configured) | `worker/index.ts:83` |
| `WORKER_TRADER_INTERVAL_MS` | 120000 | `worker/index.ts:564` |
| `WORKER_SWARM_INTERVAL_MS` | 300000 | `worker/index.ts:562` |
| `WORKER_SWARM_CLUSTERS` | 30 | `worker/index.ts:307` |
| `WORKER_RUN_ON_START` | true | `worker/index.ts:539` |
| `TRADER_EXECUTION_MODE` | `request` | `lib/runtime-mode.ts:21` |
| `TRADER_EXECUTION_VENUE` | `base-spot` | `config.ts:127` |
| `TRADER_DRY_RUN` | true | `config.ts:273` |
| `AGENT_PRIVATE_KEY` / `PRIVATE_KEY` | – (random if dry-run) | `config.ts:135` |
| `TRADER_POSITION_STORE_PATH` | `/tmp/pooter-trader-positions.json` (also names the Redis key) | `config.ts:280` |
| `TRADER_SCANNER_API_URL` | `https://pooter.world/api/agents/scanner?limit=50&minScore=50` | `config.ts:239` |
| `TRADER_SCANNER_TIMEOUT_MS` | 10000 | `config.ts:278` |
| `TRADER_PERFORMANCE_FEE_BPS` | 500 | `config.ts:274` |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | – | `position-store.ts:11-12`, `deliberation.ts:91-92`, `market-signals.ts:203-204` |
| `SCALPER_ENABLED` (+ `SCALPER_*`) | false | `config.ts:489-507` |

### Hyperliquid
| Var | Default | Where |
|---|---|---|
| `HYPERLIQUID_API_URL` | `https://api.hyperliquid.xyz` | `config.ts:354` |
| `HYPERLIQUID_IS_TESTNET` | false | `config.ts:355` |
| `HYPERLIQUID_ACCOUNT_ADDRESS` | – (signer address) | `config.ts:356` |
| `HYPERLIQUID_DEFAULT_MARKET` | BTC (readiness probe) | `config.ts:357` |
| `HYPERLIQUID_DEFAULT_LEVERAGE` | 20 | `config.ts:358` |
| `HYPERLIQUID_ENTRY_USD` | 30 | `config.ts:359` |
| `HYPERLIQUID_MIN_ACCOUNT_VALUE_USD` | 100 | `config.ts:360` |
| `HYPERLIQUID_WATCH_MARKETS` | 19 crypto (see §1.3) | `config.ts:361` |
| `HYPERLIQUID_BUILDER_DEXES` | `""` | `config.ts:362` |
| `TRADER_HL_SIGNAL_BLOCKLIST` | `SPX,DJI,NDX,VIX,RUT,IXIC` | `engine.ts:1543` |

### Risk, sizing and exits
| Var | Default | Where |
|---|---|---|
| `TRADER_MAX_OPEN_POSITIONS` | 2 | `config.ts:303` |
| `TRADER_MAX_NEW_ENTRIES_PER_CYCLE` | 1 | `config.ts:304` |
| `TRADER_MAX_POSITION_USD` | 150 | `config.ts:305` |
| `TRADER_MAX_PORTFOLIO_USD` | 600 | `config.ts:306` |
| `TRADER_STOP_LOSS_PCT` | 0.12 (leveraged) | `config.ts:307` |
| `TRADER_TAKE_PROFIT_PCT` | 0.30 (leveraged) | `config.ts:308` |
| `TRADER_SLIPPAGE_BPS` | 250 | `config.ts:309` |
| `TRADER_MAX_LEVERAGE` | 40 | `config.ts:310` |
| `TRADER_MIN_SIGNAL_CONFIDENCE` | 0.82 | `config.ts:311` |
| `TRADER_TRAILING_STOP_PCT` | 0.08 (leveraged) | `config.ts:312` |
| `TRADER_TRAILING_STOP_ACTIVATION_PCT` | 0.04 (leveraged) | `config.ts:313` |
| `TRADER_CIRCUIT_BREAKER_LOSSES` | 2 | `config.ts:314` |
| `TRADER_CIRCUIT_BREAKER_PAUSE_MS` | 3600000 | `config.ts:315` |
| `TRADER_MAX_HOLD_MS` | 604800000 (7 days) | `config.ts:316` |
| `TRADER_MIN_HOLD_MS` | 3600000 (1 h) | `config.ts:317` |
| `TRADER_DIRECTION_MODE` | `both` | `config.ts:318` |
| `TRADER_SYMBOL_GATE_LOOKBACK` | 5 | `config.ts:319` |
| `TRADER_SYMBOL_GATE_MIN_TRADES` | 3 | `config.ts:320` |
| `TRADER_SYMBOL_GATE_NET_LOSS_USD` | 2 | `config.ts:323` |
| `TRADER_SYMBOL_GATE_LOSS_STREAK` | 3 | `config.ts:324` |
| `TRADER_SYMBOL_GATE_COOLDOWN_MS` | 172800000 (48 h) | `config.ts:325` |
| `TRADER_CONVICTION_SYMBOLS` | `""` (off) | `config.ts:333` |
| `TRADER_CONVICTION_MIN_CONFIDENCE` | 0.9 | `config.ts:337` |
| `TRADER_CONVICTION_LEVERAGE` | 10 | `config.ts:338` |
| `TRADER_CONVICTION_MARGIN_FRACTION` | 0.5 | `config.ts:339` |
| `TRADER_CONVICTION_MAX_NOTIONAL_USD` | 0 (no cap) | `config.ts:340` |
| `TRADER_CONVICTION_STOP_PRICE_PCT` | 0.02 (price) | `config.ts:341` |
| `TRADER_CONVICTION_TRAIL_PRICE_PCT` | 0.05 (price) | `config.ts:342` |
| `TRADER_CONVICTION_TP_PRICE_PCT` | 0 (off) | `config.ts:343` |
| `TRADER_CONVICTION_DIRECTION` | `long` | `config.ts:344` |
| `TRADER_FEE_HURDLE_MULTIPLIER` | 3.0 | `engine.ts:1924` |
| `GLOBAL_POSITION_COOLDOWN_MS` | 600000 | `global-position-lock.ts:113` |
| `TRADER_MIN_SCORE` | 50 (spot scanner only) | `config.ts:302` |

### Signals
| Var | Default | Where |
|---|---|---|
| `SIGNAL_WEIGHT_TECHNICAL` | 0.26 | `composite-signal.ts:79`, `autoresearch.ts:47` |
| `SIGNAL_WEIGHT_PATTERN` | 0.20 | `composite-signal.ts:80` |
| `SIGNAL_WEIGHT_NEWS` | 0.20 | `composite-signal.ts:81` |
| `SIGNAL_WEIGHT_MARKET_DATA` | 0.14 | `composite-signal.ts:82` |
| `SIGNAL_WEIGHT_WALLET_FLOW` | 0.08 | `composite-signal.ts:83` |
| `SIGNAL_WEIGHT_WEB_INTEL` | 0.12 | `composite-signal.ts:84` |
| `TRADER_MIN_COMPOSITE_AGREEMENT_COUNT` | 2 | `composite-signal.ts:227` |
| `TRADER_PATTERN_CACHE_MS` | 900000 | `pattern-detector.ts:93` |
| `TRADER_PATTERN_FAILURE_TTL_MS` | 300000 | `pattern-detector.ts:94` |
| `AGENT_HUB_URL` / `AGENT_HUB_SECRET` | – (newsdesk + first LLM hop) | `signals.ts:286-292`, `ai-provider.ts:281-284` |
| `WALLET_FLOW_WHALE_ADDRESSES` | `""` (source off) | `wallet-flow.ts:64` |
| `BRAVE_SEARCH_API_KEY` | `""` (source off) | `web-intelligence.ts:69` |
| `AI_FAST_PROVIDER_ORDER` | `ollama,venice,openai,anthropic` | `ai-models.ts:87` |
| `*_FAST_MODEL` (`OLLAMA`/`VENICE`/`OPENAI`/`ANTHROPIC`) | qwen2.5:7b / qwen3-4b / gpt-5-mini / claude-haiku-4-5 | `ai-models.ts:98-103` |
| `ANALYST_ENABLED`, `AI_DISABLED_PROVIDERS` | – | `ai-models.ts:60`, `:138` |
| `AUTORESEARCH_TRADES_PER_CYCLE` | 50 | `autoresearch.ts:29` |
| `AUTORESEARCH_MIN_EXPERIMENT_TRADES` | 30 | `autoresearch.ts:32` |

Not read by anything (dead config): `TRADER_WATCH_MARKETS` (node 32), and the unprefixed
names `MAX_POSITION_USD` and `MIN_SIGNAL_CONFIDENCE`.

---

## 9. Where trades are recorded and how to attribute them

There are two stores:
1. **Redis position store.** The key is derived from `TRADER_POSITION_STORE_PATH`
   (`position-store.ts:20`), with the file as a fallback. This is what the engine reads
   for cooldowns, the gate, Kelly and the circuit breaker. A closed position whose id is
   reused is archived as `{id}:closed:{ts}`.
2. **Postgres `pooter.trade_decisions`.**
   - Written on entry by `createTradeDecision` (`engine.ts:2108-2138`,
     `db/trade-decisions.ts:98-148`).
   - Closed by `recordTradeDecisionClose`. It matches by cloid, then by
     wallet + symbol + openedAt, then by the latest open row (`engine.ts:1090-1128`,
     `db/trade-decisions.ts:246-275`).
   - A close that matches no row logs `CLOSE NOT RECORDED` and needs
     `scripts/reconcile-hl-fills.mjs`.

Columns that matter for attribution:
- **`signal_source`** is always `composite:long` or `composite:short` (`engine.ts:2027`).
  **It does not name the source that drove the trade.**
- **`entry_rationale`** (JSON, built at `engine.ts:1974-1999` and finalised at
  `:2083-2098`) holds the per-source detail:
  - `compositeDirection`, `compositeConfidence` (both after the council), and
    `compositeReasons` (the full list: one line per source and the council line).
  - `technicalDirection`, `technicalStrength`.
  - `patternDirection`, `patternNames`.
  - `walletFlowDirection`, `walletFlowStrength`, `whaleNetExposure`.
  - `signalSymbol`, `signalDirection` (news, bullish/bearish), `signalScore`,
    `contradictionPenalty`, `supportingClaims`.
  - `agreementMet`.
  - `deliberationOverride` (**true means the council reversed the composite**),
    `deliberationArgumentQuality`, `deliberationSummary`, `deliberationKeyContention`.
  - `kellyPhase`, `kellySizeUsd`, `actualSizeUsd`, `convictionOverride`, and
    `skippedSignals` (why every other market was skipped).
  - Market data and web intelligence directions have no field of their own. They appear
    only as text in `compositeReasons` (for example `Funding …→ contrarian short`,
    `OI …`).
- **`exit_reason`**: one of `stop-loss`, `take-profit`, `trailing-stop`,
  `signal-reversal`, `max-hold-time`, `dynamic-tp`, `manual` (the position disappeared
  from HL) or `expired` (duplicate cleanup) (`lib/trading/types.ts:62`). A catastrophic
  min-hold exit is recorded as `stop-loss`.
- **`exit_rationale`**: `{trigger, priceAtTrigger, highWaterMark, drawdownFromPeak,
  holdDurationMs, pnlUsd, pnlSource}` (`engine.ts:1050-1083`).

Example attribution query:

```sql
SELECT market_symbol, direction, opened_at, closed_at, exit_reason,
       entry_rationale->>'compositeConfidence'          AS conf,
       entry_rationale->>'technicalDirection'           AS tech,
       entry_rationale->>'patternDirection'             AS pattern,
       entry_rationale->>'signalDirection'              AS news,
       entry_rationale->>'walletFlowDirection'          AS whales,
       entry_rationale->>'deliberationOverride'         AS council_flip,
       entry_rationale->>'deliberationArgumentQuality'  AS council_q,
       exit_rationale->>'pnlUsd'                        AS pnl_usd,
       exit_rationale->>'holdDurationMs'                AS hold_ms
FROM pooter.trade_decisions
WHERE lower(wallet) = lower('0x38501DEB0984E651fE5275359904C76e6F7f764d')
ORDER BY opened_at DESC
LIMIT 50;
```

---

## 10. Gaps and likely causes of churn (facts from the code)

1. **The council can reverse a trade's direction on form alone.** A disagreeing council
   answer with argumentQuality above 0.6 replaces the composite's direction. Quality
   measures structure (data-point count, a rebuttal, digits in "vulnerabilities"), not
   correctness. After a reversal, confidence (quality × 0.8) is not checked against
   `TRADER_MIN_SIGNAL_CONFIDENCE` (`engine.ts:1783-1794`). The council LLM runs at
   temperature 0.5 with a 10-minute cache, so the same symbol can come out differently
   from one hour to the next. *Check `deliberationOverride` on the ZEC and HYPE trades.*
2. **No higher-timeframe context.** Every price input is 15m candles covering at most
   about 25 h. Several votes are mean-reversion (RSI, Bollinger) or contrarian
   (funding). Nothing stops longs in a daily downtrend.
3. **No rule against same-symbol flips and only a 10-minute cooldown.** After any close,
   including a stop-loss, the same underlying can be re-entered in the opposite
   direction 10 minutes later. The performance gate needs at least 3 closes in its
   window before it can bench a symbol.
4. **"Confidence" does not measure agreement.** It is a weighted average of each
   source's self-reported confidence, and technical counts abstaining indicators as
   agreeing. The 2-vote agreement rule ignores opposing votes, and technical + pattern
   (an LLM reading the same candles and the technical readings) meets it alone. This is
   the problem node 59 already recorded. It has not been changed.
5. **The exits are lopsided.**
   - During the 1-hour min hold the 2.67% stop is not enforced; the only exit is a
     −16.7% price move.
   - After the first hour the trailing stop protects gains only while price stays above
     +1.33%, so a +3% move can turn into a full stop-out.
   - Scaled take-profit takes TP1 again every cycle, so TP2/TP3/TP-FULL are never
     reached.
6. **The fee gate never blocks anything.** It reduces to confidence ≥ 0.21 and uses
   0.0007 against HL's real 0.0009.
7. **No correlation or net-exposure control.** Each entry is the cycle's best single
   signal. Long ETH with short SOL and AVAX is allowed.
8. **Signal-reversal exits use news alone.** The news aggregate is keyword polarity on
   RSS clusters plus decayed editorials. With |score| ≥ 0.65 it can close a position
   after the first hour, and a new entry can follow 10 minutes later.
9. **Several inputs are dead or do nothing:**
   - Fear & Greed is hard-coded neutral.
   - The OI baseline is overwritten every call, so it measures a 3-minute change.
   - Funding and OI are main-dex only, so they are neutral for `xyz:`.
   - Wallet flow and web intelligence are off unless their env vars are set.
   - The moral gate, risk advisory and self-learning weights are not in the live path.
   - Kelly sizes against the leveraged stop (0.08) as if it were a price distance.
10. **The circuit breaker latches.** Once the loss streak reaches the threshold it
    re-arms every hour until a close with PnL ≥ 0 appears. If trading continued through
    runs of consecutive losses, check `TRADER_CIRCUIT_BREAKER_LOSSES` on the worker and
    whether any closes recorded PnL 0 (the "disappeared" path).
11. **Autoresearch can override live weights without anyone noticing.** While an
    experiment is `running` in Redis `pooter:experiments`, its LLM-proposed weights
    replace `SIGNAL_WEIGHT_*`.

Possible changes, listed only (not made, not evaluated here):
- Recheck `minSignalConfidence` after a council change, or remove the council's power
  to reverse direction.
- Add a higher-timeframe trend filter (1h/4h EMA or Ichimoku) as a gate on direction.
- Add a per-symbol rule against reversing direction within N hours, and a longer
  cooldown after a stop-loss.
- Fix trailing-stop activation so it stays armed once reached, and record which TP
  tiers have been taken.
- Enforce the hard stop during min hold, or shorten the min hold.
- Set the fee constant to 0.0009 and base the hurdle on stop and target distance.
- Limit net directional exposure across correlated crypto.
- Add per-source direction fields (market data, web intelligence) to `entry_rationale`,
  and put the deciding source in `signal_source`.
