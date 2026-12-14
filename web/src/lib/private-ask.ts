import "server-only";

import { createHash, createHmac, randomBytes } from "node:crypto";
import { sql } from "./db";

// ============================================================================
// Private Ask (Tier A, docs/PRIVACY_SPEC.md §5): quotas for
// POST /api/ask/private.
//
// Visitors are counted by SHA-256 of their IP under a salt that changes every
// UTC day (HMAC of the day under PRIVATE_ASK_IP_SALT), so counts from one day
// cannot be joined to the next and the raw IP is never stored. Counters live
// in Postgres (pooter.private_ask_counters, migration 020) so they survive
// deploys; if Postgres cannot answer, an in-memory counter (same hashed keys)
// takes over for that instance.
// ============================================================================

export interface PrivateAskStore {
  /** Add `by` to the counter and return the new value. */
  increment(day: string, key: string, by: number): Promise<number>;
}

export interface PrivateAskLimits {
  perIp: number;
  global: number;
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function privateAskEnabled(): boolean {
  return process.env.PRIVATE_ASK_ENABLED?.trim() === "true";
}

export function privateAskLimits(): PrivateAskLimits {
  return {
    perIp: intEnv("PRIVATE_ASK_DAILY_PER_IP", 20),
    global: intEnv("PRIVATE_ASK_DAILY_CAP", 1000),
  };
}

export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** The visitor's IP as Cloudflare and Railway pass it on. Used only to hash. */
export function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

// Without a configured secret, a random one per process: limits then count
// per instance and reset on deploy, but a public-repo constant would let
// anyone with the table reverse every IPv4 hash.
const processSecret = randomBytes(32).toString("hex");

function saltSecret(): string {
  return process.env.PRIVATE_ASK_IP_SALT?.trim() || process.env.SESSION_SECRET?.trim() || processSecret;
}

/** SHA-256 of the IP under that day's salt. */
export function hashIpForDay(ip: string, day: string, secret = saltSecret()): string {
  const salt = createHmac("sha256", secret).update(`private-ask:${day}`).digest("hex");
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex");
}

export function memoryPrivateAskStore(): PrivateAskStore {
  const counts = new Map<string, number>();
  return {
    async increment(day, key, by) {
      for (const k of counts.keys()) if (!k.startsWith(`${day}|`)) counts.delete(k);
      const next = (counts.get(`${day}|${key}`) ?? 0) + by;
      counts.set(`${day}|${key}`, next);
      return next;
    },
  };
}

let prunedDay = "";

export function postgresPrivateAskStore(): PrivateAskStore {
  return {
    async increment(day, key, by) {
      if (prunedDay !== day) {
        // Yesterday's rows are kept for the day boundary; older ones go.
        prunedDay = day;
        void sql`DELETE FROM pooter.private_ask_counters WHERE day < (${day}::date - 1)`.catch(() => {
          prunedDay = "";
        });
      }
      const rows = await sql<{ count: number }[]>`
        INSERT INTO pooter.private_ask_counters (day, key, count)
        VALUES (${day}, ${key}, ${by})
        ON CONFLICT (day, key) DO UPDATE SET count = pooter.private_ask_counters.count + EXCLUDED.count
        RETURNING count`;
      return Number(rows[0]?.count ?? by);
    },
  };
}

const fallbackStore = memoryPrivateAskStore();

export type PrivateAskQuota = { ok: true } | { ok: false; reason: "ip" | "global" };

/** Count one question against the IP-hash's and the site's daily quota. */
export async function consumePrivateAskQuota(
  ip: string,
  options: { store?: PrivateAskStore; limits?: PrivateAskLimits; now?: number } = {},
): Promise<PrivateAskQuota> {
  const limits = options.limits ?? privateAskLimits();
  const day = utcDay(options.now);
  const key = `ip:${hashIpForDay(ip, day)}`;
  const run = async (store: PrivateAskStore): Promise<PrivateAskQuota> => {
    if ((await store.increment(day, key, 1)) > limits.perIp) return { ok: false, reason: "ip" };
    if ((await store.increment(day, "global", 1)) > limits.global) return { ok: false, reason: "global" };
    return { ok: true };
  };
  if (options.store) return run(options.store);
  if (process.env.DATABASE_URL) {
    try {
      return await run(postgresPrivateAskStore());
    } catch {
      // Postgres down or migration 020 not applied: count in memory.
    }
  }
  return run(fallbackStore);
}
