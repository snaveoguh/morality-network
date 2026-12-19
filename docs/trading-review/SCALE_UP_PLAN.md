# Treasury scale-up plan — pooter.world trading agents

> Status: **PROPOSAL, nothing changed.** Written 2026-12-19 on a docs-only branch.
> No code, config, env var, key, contract or live position was touched to write it.
> Nothing in here goes ahead until Hugo approves it.
>
> Companion docs (other sessions, same metrics):
> `docs/trading-review/AGENT_BASELINE.md` (what the agents have actually done) and
> `docs/trading-review/SKILLS_TO_CONFIG.md` (trading skills → config).
> Gates below use the same metrics: **net PnL after fees and funding, fee rate,
> maker share, liquidations, win rate, avg win / avg loss.**

---

## 0. Summary

- **Recommended first stage: Stage 0 — add no capital.** Ship the missing hard limits
  first (section 4) and run them on the current treasury for 30 days. The most recent
  record is negative: since sizing moved to $100 on 2026-12-06 it was 7 wins / 15 losses,
  −$16.08 plus $4.90 fees (GRAPEVINE node 109). Earlier, the 90-day audit found an edge
  of about $0.11 per trade before fees, almost all from one month (node 53). Neither is
  net-positive after fees and funding.
- **Scale capital, never leverage.** Hugo's own two years: liquidations were 77% of
  losses, while direction calls became profitable. So every stage keeps leverage at or
  below today's 5x. Treasury growth only buys bigger notional at the same or lower
  leverage and the same or lower risk per trade as a percentage of equity.
- **The four worst gaps** (full ranked list in section 5):
  1. Stops exist only in the worker's memory loop, every 120 s, and are switched off
     for the first hour of every trade. When the worker is down, nothing protects open
     positions. It was down for about 15 hours on 2026-12-18 (node 119).
  2. There is no daily loss limit and no drawdown halt based on equity.
  3. The documented kill switch (`TRADER_DRY_RUN=true`) leaves open live positions
     unmanaged instead of closing them, and nothing closes all positions at once.
  4. If the worker's env vars are ever lost, the defaults are 40x max leverage, 20x
     default leverage and $150/$600 caps, and the scalper always uses each market's
     maximum leverage.
- **The vault contracts are unaudited** and deployed on testnets only. They are not on
  the live money path today, and they must stay off it (and away from anyone else's
  money) until audited.

---

## 1. How capital reaches the agents today

```
Hugo (main HL key, ~/.pooter-hl-main.key on the Mac)
   │  deposits USDC to the Hyperliquid main account (manual, off-repo)
   ▼
Hyperliquid main account  (0x6Fe2…1e42, node 109)
   │  approveAgent("pooter-trader")  — web/scripts/hl-approve-agent.mjs:26
   ▼
Agent (API) wallet 0xAbf6…f4aa — key in AGENT_PRIVATE_KEY on Railway
   pooter-indexer / production / pooter-agent-worker
   • trades the main account (perps, main dex + xyz builder dex)
   • sweeps spot USDC → perp margin each cycle   — engine.ts:190-200, hyperliquid.ts:418-432
   • moves USDC main dex → xyz dex for margin     — hyperliquid.ts:483-492
   • cannot withdraw (HL agent-wallet model; hl-approve-agent.mjs:5-6)
```

The Base → Arbitrum → Hyperliquid vault rail (`docs/BASE_HL_VAULT_BUILD_SPEC.md`,
`contracts/src/HLStrategyManager.sol`) is **not** the live path: it is off unless
`TRADER_VAULT_RAIL_ENABLED=true` (`web/src/lib/trading/config.ts:196`), and the contracts
are on Base Sepolia / Arbitrum Sepolia only (`web/src/app/vault/page.tsx:80`).

### Live configuration (as last recorded in GRAPEVINE)

| Setting | Live value | Source |
|---|---|---|
| Position size cap `TRADER_MAX_POSITION_USD` | $65 | node 109 |
| Leverage `TRADER_MAX_LEVERAGE` | 5x | node 109 |
| Stops | price mode: stop 4%, trail 2% after 2.5%, TP 8% | node 109 |
| Loss per stopped trade | ≈ $2.66 (65 × 4.09% incl. fees) | node 109 |
| Conviction override | disarmed (`TRADER_CONVICTION_SYMBOLS=OFF`) | node 59 |
| Portfolio cap / max open | last recorded $240 / 6 (node 30-era); confirm | GRAPEVINE 2026-07-24 |

---

## 2. Control inventory

Status key: **present** = exists and enforced in code; **partial** = exists but can be
bypassed, is advisory, or doesn't survive a restart; **missing** = not there.

### 2.1 Who can move funds

| Actor | Can do | Where | Status |
|---|---|---|---|
| HL main key (Hugo) | Everything: withdraw, transfer, approve/revoke agents | key file read at `web/scripts/hl-approve-agent.mjs:12-18` | **partial**: one key, plaintext file on the laptop, no multisig or second approver. Same pattern that `SECURITY_BASELINE.md:60-62` ranks #1 for the ledger key |
| HL agent key | Trade, spot↔perp class transfer, main↔builder-dex send to its own account. No withdraw | `hyperliquid.ts:426`, `hyperliquid.ts:485-491`, `config.ts:134-152` | **partial**: on Railway, which leaked env vars in October (node 73). It falls back to the generic `PRIVATE_KEY` if `AGENT_PRIVATE_KEY` is unset (`config.ts:135`) |
| Old direct-key wallet `0x3850…764d` | Full control of whatever it still holds | node 93 / node 73 | **confirm it is empty**; its key sat in Railway during the breach |
| `HLStrategyManager` owner | Upgrade implementation (UUPS), swap operator / hot wallet / escrow, pause | `HLStrategyManager.sol:70-72`, `:159-183` | **partial**: single owner, no timelock, unaudited |
| `HLStrategyManager` operator | Release escrow funds to the hot wallet; pull back from it | `HLStrategyManager.sol:74-81`, `:104-124` | **partial**: once released, funds sit in an EOA (`strategyHotWallet`). The HL deployment record is only the operator's word (`:83-89`) |

### 2.2 Deposit and withdraw paths

| Path | Status | Notes |
|---|---|---|
| Deposit: Hugo → HL main account (manual) | **present** | Off-repo. Spot USDC is swept to perp margin automatically each cycle (`engine.ts:190-200`): a deposit becomes tradable margin within one cycle. Usually intended, but there is no cap on how much of a deposit becomes tradable |
| Withdraw: HL main key → wallet (manual) | **present** | Main key only. No time-lock or allow-list, which is normal for HL |
| Vault rail deposit (Base vault → bridge → Arb escrow → hot wallet → HL) | **missing on mainnet** | Testnet only (`vault/page.tsx:80`), unaudited. `releaseRouteToHotWallet` hands funds to an EOA (`HLStrategyManager.sol:74-81`) |
| Vault rail withdraw (HL → hot wallet → escrow → Base) | **partial / testnet** | `pullbackToTransitEscrow` needs the hot wallet's prior ERC-20 approval (`:106`). The "HL Risk Keeper" that should unwind on withdrawal pressure is spec only (`BASE_HL_VAULT_BUILD_SPEC.md:520-530`) |

### 2.3 Agent key permissions and expiry

| Control | Status | Where |
|---|---|---|
| Agent cannot withdraw | **present** (by HL design) | `hl-approve-agent.mjs:5-6` |
| Agent key separated from funds key | **present** since node 93 | node 93 |
| Agent expiry | **missing**: approved with name `pooter-trader` and no `valid_until`, so it lasts until revoked or replaced | `hl-approve-agent.mjs:26` |
| Rotation policy | **missing** ("Unknown") | `SECURITY_BASELINE.md:24` |
| Dev/preview can't reach the live key | **present** (post-mortem fix) | `POST_MORTEM_TRADING_BOT.md:124-129` |
| Dev/prod data isolation | **partial**: dev and prod share one Postgres (`trade_decisions`) | node 119 |

### 2.4 Exposure caps

| Control | Status | Where / why |
|---|---|---|
| Per-position notional cap | **partial**: `maxPositionUsd` is applied (`engine.ts:1910-1916`), but the conviction override replaces it with `equity × marginFraction × leverage` (`engine.ts:2190-2216`), and the exchange minimum can raise it (`engine.ts:1924`). Fixed USD, not % of equity | `config.ts:305` |
| Total (portfolio) cap | **partial**: summed on *entry* notional, not mark (`engine.ts:1939`). Conviction entries bypass it explicitly (`engine.ts:1940-1945`). The scalper sizes on its own path (`scalper.ts:566-569`) | `config.ts:306` |
| Max open positions | **present** | `engine.ts:1545`, `config.ts:303` |
| Max leverage | **partial**: `genericOrderLeverage` caps at `TRADER_MAX_LEVERAGE`, the HL market max, and `1/(3×stop)` in price mode (`leverage.ts:9-21`). Code defaults are unsafe: `TRADER_MAX_LEVERAGE` 40 (`config.ts:310`), `HYPERLIQUID_DEFAULT_LEVERAGE` 20 (`config.ts:368`), and Kelly *floors* leverage at the default (`kelly.ts:210-215`). The scalper uses the market's max leverage (`scalper.ts:571-572`). Conviction leverage only clamps to the HL max (`engine.ts:2197-2198`) | |
| Margin mode | **partial**: orders are **cross** margin unless the market is isolated-only (`hyperliquid.ts:931`). `leverage.ts` and the conviction log reason about *isolated* liquidation distance (`engine.ts:2210`), which isn't how the account is liquidated. In cross, all positions share one margin pool, so one bad move can take the whole account | |
| Liquidation buffer check on the actual position | **missing**: nothing reads HL's `liquidationPx` after a fill and acts if it sits too close to the stop | — |

### 2.5 Stops, drawdown limits and halts

| Control | Status | Where |
|---|---|---|
| Stop-loss / trailing / TP | **partial**: software only. Evaluated once per worker cycle (`WORKER_TRADER_INTERVAL_MS`, default 120 s, `web/src/worker/index.ts:564`). No exchange-side trigger orders exist anywhere in `hyperliquid.ts`. Orders are `FrontendMarket` (`hyperliquid.ts:1042`) | `engine.ts:860-900` |
| Min-hold suppresses stops | **gap**: for the first `TRADER_MIN_HOLD_MS` (default 1 h) all exits are skipped unless leveraged PnL < −50% (`engine.ts:803-826`). At 5x, the 4% stop is ignored in the first hour and only a 10% price move exits | `config.ts:317` |
| Loss-streak circuit breaker | **partial**: N consecutive losses → 1 h pause (`engine.ts:203-224`). Held in memory, so a restart clears it (node 107 rollback note). It counts losses, not dollars | `config.ts:314-315` |
| Per-symbol performance gate | **present**: bench a symbol after net loss or a loss streak | `trade-journal.ts` `gatedSymbols()`, node 53 |
| Kelly drawdown override | **partial**: >15% drawdown over last 20 trades → quarter-Kelly (`kelly.ts:194-197`). Sizing hint only; final size is `min(kelly, entry×mult, cap)` so it rarely binds | |
| Daily loss limit with auto-halt | **missing** | — |
| Equity drawdown (peak-to-trough) halt | **missing** | — |
| Min account value gate | **present**: no live trading below `HYPERLIQUID_MIN_ACCOUNT_VALUE_USD` (`engine.ts:755-763`) | `config.ts:370` |
| AI risk advisory | **partial**: fail-open by design ("if Venice is down… engine runs unconstrained") | `risk-advisory.ts:4` |

### 2.6 Kill switches

| Switch | Status | Problem |
|---|---|---|
| `TRADER_DRY_RUN=true` (documented kill switch, nodes 31/32) | **partial** | Needs a redeploy. In dry-run, positions are read from the store, not HL (`engine.ts:306`, `:475`), and closes are simulated (`engine.ts:1219-1225`). **Open live positions are left on HL with no stop management.** |
| `TRADER_EXECUTION_MODE≠worker` | **partial** | Stops the trader task (`worker/index.ts:337-339`). Same problem: nothing manages open positions |
| `POST /api/trading/close-position {symbol}` | **partial** | One symbol at a time, `CRON_SECRET` bearer (`close-position/route.ts:16-23`). No close-all |
| Revoke agent on HL (main key) | **present (manual)** | Stops new orders but also stops the bot closing them |
| `HLStrategyManager.pause()` | **present (testnet)** | `HLStrategyManager.sol:177-179`. Doesn't touch HL positions |
| One "flatten everything and stay halted" action that survives restarts | **missing** | — |

### 2.7 Monitoring and alerts

| Control | Status | Where |
|---|---|---|
| Dashboards (/markets, /pipe, metrics-v2 reconciled to HL fills) | **present** | `web/src/app/api/trading/metrics-v2/route.ts` |
| Logs | **partial**: Railway only, short retention | `SECURITY_BASELINE.md:112-123` |
| Alerts (fill, stop, breaker trip, liquidation, worker down, equity drop) | **missing**: "No alerting" | `ISO27001_GAP.md:52`. Nothing in `web/src/lib` or `web/src/worker` pages anyone |
| Fee accounting | **partial**: the engine's fee gate assumes 0.035% taker per side (`engine.ts:65-67`, `:1927`). Node 109's replay used 0.09% round trip, which matches HL base-tier taker (~0.045%). All orders are taker, so maker share is ~0% |

### 2.8 Contracts

`HLStrategyManager.sol` and the rest of the vault stack are **unaudited**, upgradeable by a
single owner (UUPS, `HLStrategyManager.sol:70-72`), deployed on testnets only, and the
HL leg is bookkeeping the operator attests to (`:83-89`). They are fine for testnet
experiments. They are not fit to hold the treasury, and certainly not depositor money.
Before anyone else's capital: an external audit, a multisig owner, a timelock on upgrades,
and the Risk Keeper from the spec actually built.

---

## 3. Capacity check

Source: Hyperliquid public info API (`metaAndAssetCtxs` for the main dex and `dex: "xyz"`,
plus `l2Book` per market), one snapshot at **2026-12-19 22:27 UTC (a Saturday)**. That
means stock perps on `xyz` show weekend books. Read-only, no keys.

**Method.** Base size = **$65 notional**, today's per-position cap (node 109). For 1×, 3×,
10× and 30× that size ($65 / $195 / $650 / $1,950), walk the visible book from mid and
report the worse of buy and sell, in bps. These figures include half the spread. Depth is
the smaller side's notional within ±10 bp and ±50 bp of mid, from the 20 levels `l2Book`
returns, so wide-book numbers are a floor. MMR = maintenance margin at the market's max
leverage = 1 / (2 × max leverage). Funding is the current hourly rate × 8.

| Market | Max lev | MMR | Spread (bp) | Slip $65 | $195 | $650 | $1,950 | Depth ±10 bp | Depth ±50 bp (visible) | 24 h volume | OI | Funding /8 h |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BTC | 40 | 1.25% | 0.2 | 0.1 | 0.1 | 0.4 | 0.5 | $4.0M | $4.0M | $2.1B | $2.3B | 0.010% |
| ETH | 25 | 2.0% | 0.6 | 0.3 | 0.3 | 0.3 | 0.3 | $7.0M | $8.5M | $1.1B | $1.2B | 0.010% |
| SOL | 20 | 2.5% | 0.2 | 0.1 | 0.1 | 0.1 | 0.1 | $260k | $260k | $128M | $279M | 0.008% |
| ZEC | 10 | 5.0% | 0.2 | 0.1 | 0.1 | 0.1 | 0.1 | $30k | $30k | $98M | $179M | 0.010% |
| HYPE | 10 | 5.0% | 0.2 | 0.1 | 0.2 | 0.3 | 0.8 | $28k | $28k | $208M | $1.2B | 0.010% |
| XRP | 20 | 2.5% | 0.1 | 0.1 | 0.3 | 0.4 | 0.7 | $140k | $140k | $29M | $59M | 0.008% |
| DOGE | 10 | 5.0% | 0.4 | 0.2 | 0.3 | 0.7 | 0.8 | $70k | $70k | $8.4M | $22M | 0.010% |
| PAXG | 10 | 5.0% | 0.3 | 0.1 | 0.1 | 0.3 | 0.4 | $120k | $120k | $1.0M | $18M | 0.010% |
| LINK | 10 | 5.0% | 0.3 | 0.1 | 0.1 | 0.2 | 0.7 | $27k | $27k | $3.9M | $27M | 0.010% |
| AVAX | 10 | 5.0% | 0.3 | 0.2 | 0.2 | 0.5 | 1.1 | $94k | $94k | $3.4M | $10M | 0.004% |
| BNB | 10 | 5.0% | 0.7 | 0.3 | 0.3 | 0.4 | 0.6 | $147k | $147k | $5.1M | $19M | 0.010% |
| SUI | 10 | 5.0% | 0.2 | 0.9 | 1.0 | 1.1 | 1.3 | $41k | $41k | $4.4M | $13M | 0.010% |
| AAVE | 10 | 5.0% | 0.5 | 0.3 | 0.3 | 0.4 | 0.7 | $25k | $25k | $11M | $42M | −0.030% |
| WLD | 10 | 5.0% | 0.8 | 0.4 | 0.4 | 0.7 | 1.2 | $23k | $26k | $11M | $28M | 0.007% |
| BCH | 10 | 5.0% | 0.5 | 0.3 | 0.3 | 0.9 | 1.9 | $22k | $56k | $0.9M | $2.9M | 0.008% |
| TAO | 5 | 10% | 1.7 | 0.8 | 0.8 | 1.3 | 1.9 | $24k | $42k | $13M | $25M | 0.010% |
| FET | 5 | 10% | 1.5 | 0.8 | 0.8 | 2.4 | **5.3** | **$4k** | $14k | $4.2M | $2.5M | **0.045%** |
| OP | 5 | 10% | 1.6 | 0.8 | 0.8 | 1.2 | 3.2 | **$3k** | $43k | $0.5M | $1.3M | 0.010% |
| ARB | 10 | 5.0% | 1.8 | 1.5 | 2.1 | 2.6 | 3.7 | $16k | $48k | $3.3M | $4.6M | 0.010% |
| xyz:GOLD | 25 | 2.0% | 0.3 | 0.1 | 0.1 | 0.1 | 0.1 | $260k | $260k | $7.2M | $214M | 0.005% |
| xyz:SILVER | 25 | 2.0% | 0.2 | 0.1 | 0.2 | 0.3 | 0.3 | $188k | $188k | $6.2M | $102M | 0.005% |
| xyz:SP500 | 50 | 1.0% | 0.3 | 0.1 | 0.1 | 0.1 | 0.1 | $262k | $262k | $72M | $462M | 0.005% |
| xyz:XYZ100 | 30 | 1.67% | 0.4 | 0.2 | 0.2 | 0.2 | 0.4 | $1.3M | $1.3M | $67M | $508M | 0.005% |
| xyz:NVDA | 10 | 5.0% | 0.7 | 0.4 | 0.4 | 0.5 | 0.9 | $236k | $384k | $41M | $410M | −0.017% |
| xyz:TSLA | 20 | 2.5% | 0.3 | 0.1 | 0.1 | 0.1 | 0.1 | $49k | $49k | $6.4M | $50M | −0.007% |
| xyz:AAPL | 20 | 2.5% | 0.9 | 0.4 | 0.4 | 0.4 | 0.4 | $132k | $138k | $11M | $78M | −0.011% |
| xyz:MSFT | 20 | 2.5% | 1.3 | 0.7 | 0.7 | 0.9 | 1.0 | $52k | $52k | $1.9M | $20M | 0.005% |
| xyz:META | 20 | 2.5% | 0.7 | 0.4 | 0.4 | 0.4 | 0.4 | $61k | $61k | $2.7M | $33M | 0.003% |
| xyz:GOOGL | 20 | 2.5% | 1.1 | 0.5 | 0.6 | 0.8 | 0.9 | $177k | $177k | $18M | $252M | −0.014% |
| xyz:MSTR | 10 (isolated only) | 5.0% | 1.3 | 0.6 | 0.6 | 0.6 | 1.1 | $62k | $62k | $7.2M | $34M | −0.014% |

Margin tiers: on every market that has a tiered table, max leverage only drops at
positions of **$3M or more** (BTC: 40x → 20x above $150M). No stage in this plan comes
near a tier boundary.

**What it means**

- **Liquidity doesn't limit this ramp.** Even at 30× today's size ($1,950) slippage is
  ≤ 1 bp on BTC/ETH/SOL/ZEC/GOLD/SP500 and ≤ 2 bp on everything except FET (5.3), ARB (3.7)
  and OP (3.2). Taker fees (~4.5 bp per side) cost more than slippage on every liquid
  market, which is why maker share is a gate.
- **The constraint is risk, not capacity.** At Stage 3 (10× T0) with a 0.3× equity
  position cap, a single position is in the low thousands of dollars on any plausible T0,
  well inside the 30× column.
- **Thin markets to cap or drop before scaling:** FET, OP (±10 bp depth under $5k),
  ARB, BCH, TAO, WLD, AAVE, LINK, HYPE, ZEC (±10 bp depth $16–30k). Stage 3 adds a
  per-market notional cap = the size at which modelled slippage reaches 10 bp. FET also
  carries 0.045%/8 h funding (~49%/yr) against longs.
- **Stock perps (`xyz:`) are weekend books here.** Re-run on a US weekday before
  relying on them. Gaps at the Monday open can jump past a software stop, so an
  exchange-side stop and the liquidation buffer matter most on these.
- **Max leverage limits that matter:** TAO, FET and OP allow only 5x (MMR 10%), so at
  the plan's 5x a position on them sits at the exchange max, where liquidation is only
  ~10% away in isolated terms. Cap these at 3x or drop them.
- Re-run before each promotion with the new stage's sizes (script kept outside the repo:
  read-only `metaAndAssetCtxs` + `l2Book` calls, walking the book on both sides).

---

## 4. Gated ramp

### 4.1 Principles

1. **Capital up, leverage flat.** Max leverage stays ≤ 5x through every stage, and
   effective account leverage (gross notional ÷ equity) gets *tighter* as stages rise.
2. **Risk is a % of equity, set in code.** No stage depends on someone remembering to
   change a dollar figure in Railway env.
3. **Every gate is a number** computed from HL fills (the metrics-v2 / AGENT_BASELINE
   method), net of fees **and funding**, over closed trades on the *current* config.
   A material config change (stops, sizing rule, signal weights, market list) restarts
   the count.
4. **Promotion is Hugo's decision.** Passing a gate makes a stage *eligible*, never
   automatic.

### 4.2 Definitions

- **T0** = treasury equity on the day this plan is approved.
- **Net PnL** = Σ closedPnl − fees − funding, from HL fills (all accounts in
  `TRADER_ARCHIVED_WALLETS` excluded except the live one).
- **Fee rate** = fees ÷ gross |closedPnl| (also report fees ÷ notional).
- **Maker share** = maker-filled notional ÷ total filled notional.
- **Max drawdown** = worst peak-to-trough of account equity (not trade sum), in %.
- **Expectancy t-stat** = mean(net PnL per trade) ÷ (stdev ÷ √n).
- **Risk per trade** = equity loss if the stop fills at its price plus 1 bp slippage + fees.

### 4.3 Stages

| | **Stage 0: harden** | **Stage 1: 2× T0** | **Stage 2: 5× T0** | **Stage 3: 10× T0** |
|---|---|---|---|---|
| New capital | none | +1× T0 | +3× T0 | +5× T0 |
| **Gate to enter** (measured at the previous stage) | Hugo approves this plan | All Stage-0 code limits live ≥ 30 days, none failed to fire in a drill | see rows below | see rows below |
| Min closed trades | — | 100 | 200 more at Stage 1 size | 300 more at Stage 2 size |
| Min calendar time | — | 30 days | 60 days | 90 days |
| Net PnL after fees + funding | — | > 0, and > 0 over the last 50 trades | > 0, ≥ +5% on stage-start equity | > 0, ≥ +8% on stage-start equity |
| Expectancy t-stat | — | ≥ 1.0 | ≥ 1.5 | ≥ 2.0 |
| Max drawdown (equity) | — | ≤ 15% | ≤ 12% | ≤ 10% |
| Liquidations | — | **0** | **0** | **0** |
| Fee rate (fees ÷ gross PnL) | — | ≤ 40% | ≤ 30% | ≤ 25% |
| Maker share (by notional) | — | ≥ 25% | ≥ 50% | ≥ 60% |
| Avg win ÷ avg loss | — | ≥ 1.0 if win rate ≥ 55%, else ≥ 1.3 | same | same |
| No single symbol > 50% of net PnL | — | ✔ | ✔ | ✔ |
| Capacity re-check at the new size (section 3) | — | ✔ | ✔ | ✔ + per-market caps |

### 4.4 Hard limits that must be in code (and tested) before each stage

"In code" means enforced in the engine with a hard cap that env can only *tighten*:
an env value above the cap is clamped and logged. Each limit has a unit test.

| Limit | **Before Stage 1** | **Before Stage 2** | **Before Stage 3** |
|---|---|---|---|
| Max risk per trade (% equity at stop) | 1.0% | 0.75% | 0.5% |
| Max position notional (× equity) | 0.5× | 0.4× | 0.3× and ≤ the 10 bp-slippage size for that market |
| Max total gross exposure (× equity, at mark) | 2.0× | 1.75× | 1.5× |
| Max leverage per position (and ≤ 3x where HL max is 5x: TAO, FET, OP) | 5x | 5x | 5x (consider 3x) |
| Daily loss limit → auto-halt (flatten optional, no new entries until manual reset) | 3% of day-start equity | 2.5% | 2% |
| Weekly loss limit → auto-halt | 6% | 5% | 4% |
| Equity drawdown from stage peak → halt + rollback review | 15% | 12% | 10% |
| Liquidation buffer: HL `liquidationPx` distance ≥ k × stop distance, checked after every fill and every cycle; reduce if breached | k = 3 | k = 3 | k = 4 |
| Exchange-side reduce-only stop (trigger) placed with every entry | required | required | required |
| Halt state persisted (DB/Redis), survives restart | required | required | required |
| Close-all + halt kill switch (one authenticated call) | required | required | required |
| Alerts: entry/exit, stop, halt, breaker, liquidation, worker heartbeat missed > 10 min, equity −5% intraday | required | required | required |
| Fail-closed defaults (no env → leverage ≤ 3x, tiny caps or dry-run) | required | required | required |
| Conviction path obeys every cap above (or is deleted) | required | required | required |
| Scalper obeys the same caps and shares the exposure counter | required (or keep `SCALPER_ENABLED=false`) | required | required |
| Post-only (ALO) entries with taker fallback, to reach the maker-share gate | required | required | required |
| Fee model = actual HL tier from fills | required | required | required |
| Agent key with `valid_until` expiry ≤ 90 days, documented rotation | — | required | required |
| Main key off plaintext disk (hardware wallet or encrypted secret store) | — | required | required |
| Excess treasury kept off-exchange; HL holds ≤ 2× what the caps can use | — | required | required |
| Independent review of the risk module (second person or external) | — | — | required |

### 4.5 Rollback rules

Rollback means: halt new entries, let exchange stops and normal exits run (or flatten
on a hard halt), and withdraw capital back to the previous stage's size within 24 h.

| Trigger | Action |
|---|---|
| **Any liquidation**, any size | Hard halt, flatten, back to **Stage 0** at T0 size. Write a post-mortem before re-entry |
| A hard limit failed to fire, or a position found above a cap | Hard halt, back to **Stage 0**. Fix and add a test before resuming |
| Equity drawdown from stage peak > the stage's limit | Halt, back **one stage** |
| Daily loss limit hit twice in 7 days | Back **one stage** |
| Rolling 50-trade net PnL after fees + funding < 0 | Freeze at current stage (no promotion). Still < 0 after 100 trades → back one stage |
| Maker share or fee rate outside the stage's gate for 30 days | Freeze; outside for 60 days → back one stage |
| Key incident (leak suspected, Railway breach, lost device) | Revoke the agent from the main key, flatten, move funds off HL, back to Stage 0 |
| Worker down > 30 min with open positions and no exchange stops | Treat as a failed hard limit (above) |

Re-entry after any rollback re-runs the *full* gate for that stage from zero.

---

## 5. Missing safeguards, ranked by severity

| # | Severity | Gap | Evidence |
|---|---|---|---|
| 1 | **Critical** | No exchange-side stops. Stops are polled every 120 s by one worker and suppressed for the first hour of each trade (only a −50% leveraged loss exits). Worker down = no protection. | `hyperliquid.ts` has no trigger orders; `engine.ts:803-826`; worker interval `worker/index.ts:564`; ~15 h outage 2026-12-18 (node 119) |
| 2 | **Critical** | No daily loss limit and no equity-drawdown auto-halt. The only halt is a loss-count breaker held in memory. | `engine.ts:203-224`; node 107 |
| 3 | **Critical** | Kill switch doesn't flatten. `TRADER_DRY_RUN=true` leaves live positions unmanaged, and there is no close-all. | `engine.ts:306`, `:475`, `:1219`; `close-position/route.ts` |
| 4 | **Critical** | Fail-open defaults: 40x max / 20x default leverage, $150/$600 caps if env is lost, Kelly floors leverage at the default, scalper uses market max leverage. | `config.ts:305-310`, `:368`; `kelly.ts:210-215`; `scalper.ts:571-572` |
| 5 | **High** | Conviction override bypasses per-position and portfolio caps. Disarmed only by an env sentinel; armed once already at ~10x and ~$1,560 on a ~$312 account. | `engine.ts:1890-1945`; nodes 57, 59 |
| 6 | **High** | No alerting at all: no notification on fills, stops, breaker trips, liquidations, worker death or equity drops. | `ISO27001_GAP.md:52` |
| 7 | **High** | Cross margin with isolated-margin maths: the liquidation buffer is never checked against HL's real `liquidationPx`, and all positions share one margin pool. | `hyperliquid.ts:931`; `leverage.ts:4-6`; `engine.ts:2210` |
| 8 | **High** | Funds key: single key, plaintext file on the laptop, no multisig. Agent approval never expires, no rotation policy. | `hl-approve-agent.mjs:12-26`; `SECURITY_BASELINE.md:24` |
| 9 | **Medium** | Caps are fixed USD on entry notional, not % of equity at mark. The scalper sizes on a separate path. | `engine.ts:1939`; `scalper.ts:566-569` |
| 10 | **Medium** | Fee model understates taker fees (0.035% vs ~0.045%), and maker share is ~0% (all `FrontendMarket`). Edge estimates and the fee gate are optimistic. | `engine.ts:65-67`; `hyperliquid.ts:1042`; node 109 |
| 11 | **Medium** | Dev and prod share one Postgres (trade records), the same failure class as the March post-mortem. | node 119; `POST_MORTEM_TRADING_BOT.md` |
| 12 | **Medium** | Vault contracts unaudited, single-owner UUPS, HL leg is attestation only, hot wallet is an EOA. Not live today; blocks any external capital. | `HLStrategyManager.sol:70-124` |
| 13 | **Low** | AI risk advisory is fail-open; old wallet `0x3850…` from the breach not confirmed empty. | `risk-advisory.ts:4`; node 93 |

## 6. Recommended first step

**Stage 0. No new capital yet.** In order:

1. Exchange-side reduce-only stop with every entry, and stops active from the first second
   (drop or narrow the min-hold suppression). Fixes #1.
2. Persisted halt state, a daily loss limit and an equity drawdown limit in % of equity,
   plus a close-all + halt endpoint. Fixes #2 and #3.
3. Fail-closed defaults and hard caps that env can only tighten; conviction and scalper
   routed through the same caps. Fixes #4, #5 and #9.
4. Heartbeat and loss alerts to Hugo's phone (Telegram or email via the existing Resend key).
   Fixes #6.
5. Post-only entries and a fee model taken from actual fills. Fixes #10 and starts the
   maker-share gate.

Each item is a separate small PR through `dev`. Run them on today's treasury for 30 days
with one live kill-switch drill (flatten and halt on a tiny position). If
`AGENT_BASELINE.md` then shows a net-positive record after fees and funding that meets
the Stage 1 gate, Stage 1 (2× T0) becomes eligible for Hugo's decision.
