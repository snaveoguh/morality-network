// Runs once when the Next.js server starts (Node runtime only).
//
// Keeps the expensive crawls warm so no visitor waits for them: the news
// feed (86 RSS sources plus scrapers) and governance proposals are loaded at
// boot and refreshed every few minutes in the background, and the home page
// "Your day" brief is written from the fresh feed. The caches serve the last
// result instantly while refreshing (see lib/ttl-cache.ts and fetchAllFeeds
// in lib/rss.ts).

const WARM_INTERVAL_MS = 4 * 60 * 1000;

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // `next build` also loads this file; only warm a running server.
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  await startAnonRelayTick();
  await startTraderWatchdog();

  if (process.env.WARM_CACHES === "false") return;

  const { fetchAllFeeds } = await import("./lib/rss");
  const { fetchAllProposals } = await import("./lib/governance");
  const { getDayBrief } = await import("./lib/day-brief");

  const warm = () => {
    fetchAllProposals().catch((error) => console.warn("[warm] proposals failed:", error));
    fetchAllFeeds()
      .then(() => getDayBrief("all"))
      .catch((error) => console.warn("[warm] feed or day brief failed:", error));
  };

  warm();
  setInterval(warm, WARM_INTERVAL_MS).unref();
}

// Anonymous comments relayer (docs/PRIVACY_SPEC.md §6): submit the queued
// batch every RELAYER_BATCH_INTERVAL_MS (default 30 s). Off unless
// NEXT_PUBLIC_ANON_COMMENTS_ADDRESS, RELAYER_PRIVATE_KEY and DATABASE_URL are
// all set. Runs in the web process because the relayer key lives only on the
// web service; a Postgres advisory lock keeps replicas from double-sending.
// GET /api/cron/anon-relay runs the same batch by hand.
async function startAnonRelayTick() {
  const { anonCommentsAddress, getRelayerConfig, getRelayerPrivateKey } = await import("./lib/anon/config");
  if (!anonCommentsAddress || !getRelayerPrivateKey() || !process.env.DATABASE_URL) return;

  const { runRelayBatch } = await import("./lib/anon/relay-submitter");
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runRelayBatch()
      .catch((error) => console.error(`[relay] tick failed: ${error instanceof Error ? error.name : typeof error}`))
      .finally(() => {
        running = false;
      });
  };
  setInterval(tick, getRelayerConfig().batchIntervalMs).unref();
}

// Alerts when the trading worker stops sending heartbeats. Off unless
// TRADER_WATCHDOG_ENABLED is set. It runs on the web service because a worker
// cannot report its own death; /api/trading/watchdog is the same check for
// something outside Railway to call.
async function startTraderWatchdog() {
  const { readGuards } = await import("./lib/trading/guards");
  if (!readGuards().watchdog || !process.env.DATABASE_URL) return;

  const { checkHeartbeats } = await import("./lib/trading/watchdog");
  setInterval(() => {
    checkHeartbeats().catch((error) =>
      console.error(`[watchdog] check failed: ${error instanceof Error ? error.message : typeof error}`),
    );
  }, 60_000).unref();
}
