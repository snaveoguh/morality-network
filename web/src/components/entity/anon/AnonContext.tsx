"use client";

import { createContext, useContext } from "react";
import type { Address, Hex } from "viem";
import type { PendingPost, SeedRecord } from "@/lib/anon/store";

export interface AnonContextValue {
  entityHash: Hex;
  seed: SeedRecord | null;
  setSeed: (record: SeedRecord) => Promise<void>;
  myHandle: Address | null;
  pending: PendingPost[];
  reloadPending: () => Promise<void>;
  setBatchInterval: (ms: number) => void;
  /** Refetch the anon thread. */
  refetch: () => void;
}

export const AnonContext = createContext<AnonContextValue | null>(null);

export function useAnonContext(): AnonContextValue {
  const ctx = useContext(AnonContext);
  if (!ctx) throw new Error("AnonContext missing");
  return ctx;
}
