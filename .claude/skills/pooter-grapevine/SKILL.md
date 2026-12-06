---
name: pooter-grapevine
description: Append a node to GRAPEVINE.md, the append-only change log for pooter.world, for every change (code, deploy, env var, DB surgery, migration, content). Load whenever you commit, merge, deploy or change anything on pooter.world, before reporting the work as done, or when asked how to roll something back.
---

# pooter.world: GRAPEVINE

`GRAPEVINE.md` at the repo root is the project's memory. The vine grows **up only**.

## Rules
- Every change gets a new node at the TOP, directly under the header's `---`. Never edit or delete an older node; corrections go in a new node that names the old one.
- Number = highest existing node + 1 (`grep -m1 '^## ▲ node' GRAPEVINE.md`). If two branches clash on a number, renumber yours when merging.
- Add the node in the same commit (or PR) as the change. Env, DB and deploy changes with no code still get a node.
- Facts only: what you ran, what you checked, what you did NOT check or deploy.
- No secrets, keys, tokens, connection strings or personal emails. Short hashes and deploy ids are fine.

## Format
```markdown
## ▲ node N · short headline of the outcome
- **when** — YYYY-MM-DD
- **what** — what changed, in concrete terms (files, functions, values).
- **why** — the problem or request, with the evidence (logs, numbers).
- **where** — branch; files; Railway project/service; what checks ran (tsc, eslint, vitest, next build) and what was not run or not deployed.
- **rollback** — exact steps: `git revert <commit>`, env var to restore, SQL to unwind, redeploy needed.
```

## To roll back
Find the node, run its `rollback`, then add a new node recording the rollback.
