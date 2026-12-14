import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

// ============================================================================
// Private AI calls (private Ask, POST /api/ask/private; docs/PRIVACY_SPEC.md §5).
//
// Code inside runPrivateAI() runs with a request-scoped marker that
// ai-provider.ts checks:
//   - its own log lines are not written (they can carry a provider's error
//     body, which might quote the prompt);
//   - the spend meter row keeps provider, model, tokens, cost, status and
//     latency, but no error text and no request metadata.
// The marker also records which provider answered, so the route can log
// {ts, status, provider, latency} and nothing else.
// ============================================================================

export interface PrivateAICall {
  provider: string | null;
  status: string | null;
}

const storage = new AsyncLocalStorage<PrivateAICall>();

export function runPrivateAI<T>(fn: (call: PrivateAICall) => Promise<T>): Promise<T> {
  const call: PrivateAICall = { provider: null, status: null };
  return storage.run(call, () => fn(call));
}

/** The current private call, or undefined outside runPrivateAI(). */
export function privateAICall(): PrivateAICall | undefined {
  return storage.getStore();
}
