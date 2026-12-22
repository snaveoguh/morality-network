/**
 * account-lock.ts — one writer at a time on the Hyperliquid account.
 *
 * An entry and its stop, a stop reconciliation and a close-all must not
 * interleave: a reconciler that reads between an entry fill and its stop would
 * place a second stop. The engine, scalper and scout share one worker process,
 * so an in-process queue is enough. Not re-entrant: hold it only in the public
 * functions that say they take it.
 */

let tail: Promise<unknown> = Promise.resolve();

export function withAccountLock<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task, task);
  tail = run.catch(() => undefined);
  return run;
}

/**
 * An entry that waits for a maker fill holds the lock for up to its timeout.
 * Close-all raises this so such an entry stops waiting at its next poll.
 */
let abortedAt = 0;

export function abortEntries(): void {
  abortedAt += 1;
}

/** Current abort counter; an entry compares it with the value it started with. */
export function entryAbortCount(): number {
  return abortedAt;
}
