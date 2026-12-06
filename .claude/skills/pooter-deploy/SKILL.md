---
name: pooter-deploy
description: How pooter.world code reaches dev, prod and the workers: dev -> main promotion, the Railway project map, re-linking after a manual deploy, and deploying the trader worker with `railway up` from `web/`. Load before any deploy, push to `dev` or `main`, `railway up`/`railway link`, or when Hugo says "deploy to dev", "push to prod" or "ship the worker".
---

# pooter.world: deploy

## Branches
- Never work on `main`. Branch off `dev` (`feat/…`, `fix/…`, `chore/…`), merge into `dev`, test on https://dev.pooter.world, then fast-forward `main` from `dev`.
- "deploy to dev" = push the tested work to `dev`. "push to prod" = promote `dev -> main`.
- Never force-push, never rebase a published branch.
- Pushing `main` deploys prod automatically (GitHub integration on `faithful-purpose`). Verify https://pooter.world afterwards (`npm run smoke:prod` from `web/`).

## Railway map
| Project | Role |
|---|---|
| `faithful-purpose` | PROD: pooter.world web (`morality-network` service), deploys from GitHub `main` |
| `earnest-love` | DEV: dev.pooter.world (`dev` environment), polypooter sidecar |
| `pooter-indexer` | indexer, Postgres, `pooter-agent-worker` (the live trader) |
| `heartfelt-flow` | Agent Hub LLM router |

## Manual web deploy (only if GitHub auto-deploy failed)
```bash
railway link -p faithful-purpose -e production -s morality-network && railway up --detach
```
Afterwards ALWAYS re-link to production:
```bash
railway link -p faithful-purpose -e production -s morality-network
```

## Workers have no GitHub integration
- `pooter-agent-worker` (pooter-indexer / production) only changes on `railway up` run from the `web/` subdirectory of a checkout synced to `main`. Merging to `main` does NOT ship worker code.
- pooter1 (`agents/pooter1/`) redeploys the same way (`railway up` from a `git archive` export). A pooter1 redeploy runs a comment pass that posts on-chain, so say so before doing it.
- The same `web/` build serves both: `scripts/start.mjs` starts the worker when `WORKER_TASKS` is set, Next.js otherwise.

## Before deploying
- Run `tsc --noEmit` (both `tsconfig.json` and `tsconfig.worker.json` if worker code changed), eslint on changed files, vitest.
- Worker `tsc` uses Node16 resolution: relative dynamic imports need `.js` extensions.
- Ask before any prod deploy, env change or worker redeploy. Log it with `pooter-grapevine`.
