---
name: pooter-trader-ops
description: Operating the pooter.world Hyperliquid trader: which Railway worker executes trades, the kill switch, how code reaches it, and that Hyperliquid is the PnL authority over the database. Load before changing `web/src/lib/trading/`, the worker, trader env vars, /markets or /pipe PnL figures, or when asked why the trader did or didn't trade.
---

# pooter.world: trader ops

## Where trades execute
- The live trader is `pooter-agent-worker` in Railway project `pooter-indexer` (production). It has the database and runs `WORKER_TASKS` including `trader`.
- No other service should trade. `disciplined-serenity` (faithful-purpose) must keep `TRADER_EXECUTION_MODE=disabled` and `TRADER_DRY_RUN=true`; enabling it once ran two traders on one HL account.
- Kill switch (instant, no code change): set `TRADER_DRY_RUN=true` on `pooter-agent-worker`. Ask first unless it's an emergency, then tell Hugo straight away.
- Code: `web/src/lib/trading/` (engine, hyperliquid, kelly, config, signals), worker entry `web/src/worker/index.ts`.

## Shipping trader code
- Merging to `main` does NOT update the worker. It needs `railway up` from `web/` of a checkout synced to `main` (see `pooter-deploy`). Say clearly when a fix is merged but not live.
- Check both `tsc -p tsconfig.json` and `tsc -p tsconfig.worker.json`; worker relative dynamic imports need `.js` extensions.
- Breaker state is in memory; a restart clears it.

## Hyperliquid is the PnL authority
- HL is the source of truth for prices, fills and realised PnL. `pooter.trade_decisions` is a journal, not a ledger.
- When DB and HL disagree, HL wins: reconcile with `web/scripts/reconcile-hl-fills.mjs` / `enrich-closes-from-fills.mjs` (HL `userFills`). Archive rows before any DB surgery.
- `hl:<sym>:<id>` base ids are reused across position lifecycles; never assume one is free.
- Builder-dex positions (xyz:GOLD etc.) are only visible when `HYPERLIQUID_BUILDER_DEXES=xyz` is set on the reading service.
- HL rejects orders under $10 notional; size partial closes accordingly.
- Coins with `szDecimals` 0 (e.g. DOGE): never strip zeros from whole numbers when formatting sizes.

## Public copy
- Signals and trades are information, not advice. No buy/sell inducements for crypto pairs (see `pooter-mo-token` on FCA promotion rules).
