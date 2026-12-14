// Browser-only IndexedDB storage for anonymous comments.
//
//   kv       "seed"   → SeedRecord (the §2a seed; NEVER sent anywhere)
//            "optIn"  → boolean (the "Post anonymously" switch, per device)
//   pending  key = `${handle}:${nonce}` → PendingPost (§2g posting state:
//            the signed payload, kept until it lands, retried verbatim)
//   visited  entityHash → last visit ms (for the /account "Your anonymous
//            posts" panel, §2g; capped at 200)

import type { Address, Hex } from "viem";

const DB_NAME = "pooter-anon";
const DB_VERSION = 1;
const VISITED_CAP = 200;

export type SeedSource = "wallet" | "passkey" | "backup";

export interface SeedRecord {
  seed: Hex;
  source: SeedSource;
  /** base64url credential id, for the passkey path. */
  credentialId?: string;
}

export type PendingStatus = "posting" | "expired" | "rejected" | "paused";

export interface PendingPost {
  key: string;
  entityHash: Hex;
  handle: Address;
  nonce: Hex;
  deadline: number;
  parentId: string;
  content: string;
  /** The exact JSON body sent to /api/relay/comment. Resent byte for byte. */
  body: string;
  lastSubmitMs: number;
  status: PendingStatus;
  error?: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("pending")) db.createObjectStore("pending", { keyPath: "key" });
      if (!db.objectStoreNames.contains("visited")) db.createObjectStore("visited");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

async function run<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
  } finally {
    db.close();
  }
}

export async function loadSeed(): Promise<SeedRecord | null> {
  const value = await run<SeedRecord | undefined>("kv", "readonly", (s) => s.get("seed"));
  return value ?? null;
}

export async function saveSeed(record: SeedRecord): Promise<void> {
  await run("kv", "readwrite", (s) => s.put(record, "seed"));
}

export async function clearSeed(): Promise<void> {
  await run("kv", "readwrite", (s) => s.delete("seed"));
}

export async function loadOptIn(): Promise<boolean> {
  return (await run<boolean | undefined>("kv", "readonly", (s) => s.get("optIn"))) === true;
}

export async function saveOptIn(on: boolean): Promise<void> {
  await run("kv", "readwrite", (s) => s.put(on, "optIn"));
}

export function pendingKey(handle: Address, nonce: Hex): string {
  return `${handle.toLowerCase()}:${nonce.toLowerCase()}`;
}

export async function listPending(entityHash: Hex): Promise<PendingPost[]> {
  const all = await run<PendingPost[]>("pending", "readonly", (s) => s.getAll());
  return all
    .filter((p) => p.entityHash.toLowerCase() === entityHash.toLowerCase())
    .sort((a, b) => a.lastSubmitMs - b.lastSubmitMs);
}

export async function putPending(post: PendingPost): Promise<void> {
  await run("pending", "readwrite", (s) => s.put(post));
}

export async function deletePending(key: string): Promise<void> {
  await run("pending", "readwrite", (s) => s.delete(key));
}

export async function recordVisit(entityHash: Hex): Promise<void> {
  const key = entityHash.toLowerCase();
  await run("visited", "readwrite", (s) => s.put(Date.now(), key));
  const keys = await run<IDBValidKey[]>("visited", "readonly", (s) => s.getAllKeys());
  if (keys.length <= VISITED_CAP) return;
  const values = await run<number[]>("visited", "readonly", (s) => s.getAll());
  const oldest = keys
    .map((k, i) => ({ k, t: values[i] ?? 0 }))
    .sort((a, b) => a.t - b.t)
    .slice(0, keys.length - VISITED_CAP);
  for (const { k } of oldest) await run("visited", "readwrite", (s) => s.delete(k));
}
