// Salted, daily-rotated IP hash for rate limits (§6). Raw IPs are never
// stored or logged. With RELAYER_IP_SALT unset, each process makes a random
// salt (counters then reset on restart, which only loosens the limit).

import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { utcDay } from "./rate-limit";

let processSalt: string | null = null;

function fallbackSalt(): string {
  if (!processSalt) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    processSalt = bytesToHex(bytes);
  }
  return processSalt;
}

export function hashIp(ip: string, salt: string, nowMs: number): string {
  const s = salt || fallbackSalt();
  return bytesToHex(sha256(utf8ToBytes(`${s}|${utcDay(nowMs)}|${ip}`)));
}

/** Client IP from the proxy headers (Cloudflare first). Read, hashed, dropped. */
export function clientIp(headers: Headers): string {
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}
