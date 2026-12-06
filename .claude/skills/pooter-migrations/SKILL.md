---
name: pooter-migrations
description: How SQL migrations in `web/migrations/` are numbered, written and applied to Postgres for pooter.world, and the rule never to run them against prod without asking. Load before adding a table or column, editing `web/migrations/`, running `scripts/migrate.js`, or touching any pooter.world database.
---

# pooter.world: migrations

## Writing one
- Files live in `web/migrations/`, named `NNN_short_name.sql`, zero-padded and next in sequence (check `ls web/migrations` on `dev` first; another branch may have taken the number).
- Everything is in the `pooter` schema (`pooter.table_name`).
- Make SQL idempotent: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`.
- Start the file with a comment: what it adds, which code writes it, and why.
- Prefer additive changes. Keep row types in `web/src/lib/db.ts` in sync.
- Never edit a migration that has been applied anywhere; add a new one.

## Applying
- Runner: `DATABASE_URL=… node web/scripts/migrate.js`. It applies every `.sql` file not yet in `pooter.schema_migrations`, in filename order, one transaction each, recording filename + sha256 checksum.
- It applies ALL pending files. A database can be behind (dev once had 013–016 pending), so list what is pending before running. To apply only one file, mirror `migrate.js` for that file and record it in `pooter.schema_migrations` the same way.
- Code must not depend on a table before the migration is applied; guard reads where the table may be missing, and keep `next build` working without `DATABASE_URL`.

## Safety
- NEVER apply a migration to the prod database (pooter-indexer Postgres) without Hugo's explicit go-ahead in this session. Dev first.
- Never print `DATABASE_URL` or other secrets.
- Write the unwind (`DROP …; DELETE FROM pooter.schema_migrations WHERE filename = '…';`) into the GRAPEVINE node's rollback.
