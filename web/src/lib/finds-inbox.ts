import "server-only";

import { Redis } from "@upstash/redis";

// Storage for the front page's two forms. Kept apart from
// newsletter:subscribers: that list gets The Daily Pooter, a market brief,
// which is not what people sign up for here.

const SUBSCRIBERS_KEY = "finds:subscribers";
const LEADS_KEY = "finds:leads";
const MAX_LEADS = 5_000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface Lead {
  what: string;
  link: string | null;
  at: string;
}

function getRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? new Redis({ url, token }) : null;
}

export function parseEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

export function parseLead(value: unknown): { what: string; link: string | null } | { error: string } {
  const { what, link } = (value ?? {}) as { what?: unknown; link?: unknown };
  const text = typeof what === "string" ? what.trim() : "";
  if (text.length < 10) return { error: "Tell us a little more about what happened." };
  if (text.length > 4_000) return { error: "That’s too long. Keep it under 4,000 characters." };
  const raw = typeof link === "string" ? link.trim() : "";
  if (!raw) return { what: text, link: null };
  try {
    const url = new URL(raw);
    if (raw.length <= 2_000 && (url.protocol === "http:" || url.protocol === "https:")) {
      return { what: text, link: url.href };
    }
  } catch {
    // Falls through to the same message.
  }
  return { error: "That link doesn’t look right. It should start with https://" };
}

/** False when storage isn't configured. */
export async function addSubscriber(email: string): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  await redis.sadd(SUBSCRIBERS_KEY, email);
  return true;
}

/** False when storage isn't configured. */
export async function addLead(lead: Lead): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  await redis.lpush(LEADS_KEY, JSON.stringify(lead));
  await redis.ltrim(LEADS_KEY, 0, MAX_LEADS - 1);
  return true;
}

/** Newest first; null when storage isn't configured. */
export async function listLeads(limit = 100): Promise<Lead[] | null> {
  const redis = getRedis();
  if (!redis) return null;
  return redis.lrange<Lead>(LEADS_KEY, 0, limit - 1);
}
