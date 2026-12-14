#!/usr/bin/env node
/**
 * Audit pooter.trade_decisions against Hyperliquid.
 *
 * 1. Closes with no exit_rationale.pnlUsd: broken down by exit_reason,
 *    venue, month, wallet and whether exit_rationale exists at all, so you
 *    can see which close path drops PnL. Known gaps in code: scout.ts never
 *    writes pnlUsd; engine.ts and scalper.ts omit it when the PnL was not
 *    computed; backfills may import rows without it.
 * 2. Rows still open (closed_at IS NULL) compared with the account's live
 *    Hyperliquid positions. Rows with no matching exchange position are
 *    stale.
 *
 * Read-only unless you pass --close-stale --apply. Then stale rows are
 * closed with exit_reason 'reconcile:exchange-flat' and no pnlUsd (the
 * PnL is unknown; reconcile-hl-fills.mjs can match fills afterwards).
 *
 *   DATABASE_URL='...' HYPERLIQUID_ACCOUNT_ADDRESS=0x... \
 *     node scripts/audit-trade-decisions.mjs [--close-stale [--apply]]
 */
import postgres from "postgres";

const HL_INFO = "https://api.hyperliquid.xyz/info";
const args = new Set(process.argv.slice(2));
const closeStale = args.has("--close-stale");
const apply = args.has("--apply");

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}
const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });

function norm(raw) {
  return String(raw)
    .toUpperCase()
    .replace(/^HL:/, "")
    .replace(/^[A-Z0-9]+:/, "")
    .replace(/-PERP$/, "")
    .replace(/-USD[CT]?$/, "");
}

async function exchangeOpen(user) {
  const dexes = [undefined, ...(process.env.HYPERLIQUID_BUILDER_DEXES ?? "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean)];
  const open = new Set();
  for (const dex of dexes) {
    const res = await fetch(HL_INFO, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "clearinghouseState", user, ...(dex ? { dex } : {}) }),
    });
    if (!res.ok) throw new Error(`clearinghouseState ${dex ?? "main"} ${res.status}`);
    const state = await res.json();
    for (const p of state.assetPositions ?? []) {
      if (p.position?.coin && Number(p.position.szi) !== 0) open.add(norm(p.position.coin));
    }
  }
  return open;
}

try {
  const [totals] = await sql`
    SELECT count(*)::int AS closed,
           count(*) FILTER (WHERE exit_rationale ? 'pnlUsd')::int AS priced,
           count(*) FILTER (WHERE NOT (exit_rationale ? 'pnlUsd') OR exit_rationale IS NULL)::int AS unpriced
    FROM pooter.trade_decisions WHERE closed_at IS NOT NULL`;
  console.log(`Closed rows: ${totals.closed}   with pnlUsd: ${totals.priced}   without: ${totals.unpriced}\n`);

  const breakdowns = {
    "exit_reason": sql`coalesce(exit_reason, '(null)')`,
    "venue": sql`coalesce(venue, '(null)')`,
    "month closed": sql`to_char(closed_at, 'YYYY-MM')`,
    "wallet": sql`lower(wallet)`,
    "exit_rationale present": sql`CASE WHEN exit_rationale IS NULL THEN 'no rationale' ELSE 'rationale, no pnlUsd' END`,
  };
  for (const [name, expr] of Object.entries(breakdowns)) {
    const rows = await sql`
      SELECT ${expr} AS k,
             count(*) FILTER (WHERE exit_rationale IS NULL OR NOT (exit_rationale ? 'pnlUsd'))::int AS unpriced,
             count(*) FILTER (WHERE exit_rationale ? 'pnlUsd')::int AS priced
      FROM pooter.trade_decisions
      WHERE closed_at IS NOT NULL
      GROUP BY 1 ORDER BY 2 DESC LIMIT 20`;
    console.log(`Unpriced vs priced closes by ${name}:`);
    for (const r of rows) console.log(`  ${String(r.k).padEnd(44)} unpriced ${String(r.unpriced).padStart(5)}   priced ${String(r.priced).padStart(5)}`);
    console.log();
  }

  const openRows = await sql`
    SELECT id, wallet, market_symbol, venue, opened_at
    FROM pooter.trade_decisions WHERE closed_at IS NULL ORDER BY opened_at`;
  const user = process.env.HYPERLIQUID_ACCOUNT_ADDRESS?.trim();
  if (!user) {
    console.log(`${openRows.length} rows open in Postgres. Set HYPERLIQUID_ACCOUNT_ADDRESS to compare with the exchange.`);
  } else {
    const live = await exchangeOpen(user);
    console.log(`Exchange shows ${live.size} open: ${[...live].join(", ") || "(none)"}`);
    const stale = openRows.filter((r) => !live.has(norm(r.market_symbol)));
    console.log(`Postgres has ${openRows.length} open rows; ${stale.length} have no exchange position:`);
    for (const r of stale) console.log(`  ${r.opened_at.toISOString()}  ${r.market_symbol.padEnd(12)} ${r.venue}  ${r.wallet}  ${r.id}`);

    if (closeStale && stale.length) {
      if (!apply) {
        console.log("\nDry run: pass --apply to close these rows.");
      } else {
        const ids = stale.map((r) => r.id);
        const res = await sql`
          UPDATE pooter.trade_decisions
          SET closed_at = NOW(), exit_reason = 'reconcile:exchange-flat',
              exit_rationale = ${sql.json({ trigger: "reconcile:exchange-flat", reconciledAt: new Date().toISOString() })},
              updated_at = NOW()
          WHERE id IN ${sql(ids)} AND closed_at IS NULL`;
        console.log(`\nClosed ${res.count} stale rows.`);
      }
    }
  }
} finally {
  await sql.end();
}
