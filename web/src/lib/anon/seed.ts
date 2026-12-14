// §2a seed: browser side. The seed is keccak256 of a deterministic wallet
// signature, or (when the wallet's two signatures differ) the output of a
// pooter.world WebAuthn PRF passkey, or as a last resort a random seed the
// user must back up to a file. The seed is never sent anywhere.

import { bytesToHex, hexToBytes, keccak256, type Hex } from "viem";

export const PRF_SALT = "pooter.anon.seed.v1";

export function seedFromSignature(sig: Hex): Hex {
  return keccak256(sig);
}

/** Sign the identity message twice; a match means the seed is recoverable. */
export async function seedFromWallet(
  sign: () => Promise<Hex>,
): Promise<{ deterministic: true; seed: Hex } | { deterministic: false }> {
  const first = await sign();
  const second = await sign();
  if (first.toLowerCase() !== second.toLowerCase()) return { deterministic: false };
  return { deterministic: true, seed: seedFromSignature(first) };
}

// ── WebAuthn PRF passkey ─────────────────────────────────────────────────────

function rpId(): string {
  const host = window.location.hostname;
  return host === "pooter.world" || host.endsWith(".pooter.world") ? "pooter.world" : host;
}

function random(n: number): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(new ArrayBuffer(n));
  crypto.getRandomValues(b);
  return b;
}

function toB64url(buf: ArrayBuffer): string {
  let s = "";
  for (const byte of new Uint8Array(buf)) s += String.fromCharCode(byte);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

type PrfExtensionResults = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } };

export function passkeysAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential !== "undefined";
}

/**
 * Register a new pooter.world passkey with PRF. Returns its id, or null if
 * the browser or authenticator doesn't support PRF.
 */
export async function createPrfPasskey(): Promise<string | null> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "pooter.world", id: rpId() },
      user: {
        id: random(16),
        name: "pooter.world anonymous identity",
        displayName: "pooter.world anonymous identity",
      },
      challenge: random(32),
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) return null;
  const ext = cred.getClientExtensionResults() as PrfExtensionResults;
  if (!ext.prf?.enabled) return null;
  return toB64url(cred.rawId);
}

/**
 * seed = keccak256(PRF(credential, "pooter.anon.seed.v1")). With no id the
 * browser offers any pooter.world passkey (a synced one on a new device).
 */
export async function seedFromPasskey(credentialId?: string): Promise<{ seed: Hex; credentialId: string } | null> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      rpId: rpId(),
      allowCredentials: credentialId ? [{ type: "public-key", id: fromB64url(credentialId) }] : [],
      userVerification: "required",
      extensions: {
        prf: { eval: { first: new TextEncoder().encode(PRF_SALT) } },
      } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) return null;
  const first = (cred.getClientExtensionResults() as PrfExtensionResults).prf?.results?.first;
  if (!first) return null;
  return { seed: keccak256(bytesToHex(new Uint8Array(first))), credentialId: toB64url(cred.rawId) };
}

// ── Random seed + backup file ────────────────────────────────────────────────

const BACKUP_TYPE = "pooter.world anonymous identity backup";

export function randomSeed(): Hex {
  return bytesToHex(random(32));
}

export function backupFileContents(seed: Hex): string {
  return JSON.stringify(
    {
      type: BACKUP_TYPE,
      version: 1,
      warning: "Anyone with this file can post as your anonymous handles. Keep it private.",
      seed,
    },
    null,
    2,
  );
}

export function downloadBackup(seed: Hex): void {
  const blob = new Blob([backupFileContents(seed)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "pooter-anonymous-identity.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseBackup(text: string): Hex | null {
  try {
    const parsed = JSON.parse(text) as { type?: string; seed?: string };
    if (parsed.type !== BACKUP_TYPE || typeof parsed.seed !== "string") return null;
    if (!/^0x[0-9a-fA-F]{64}$/.test(parsed.seed)) return null;
    hexToBytes(parsed.seed as Hex);
    return parsed.seed.toLowerCase() as Hex;
  } catch {
    return null;
  }
}
