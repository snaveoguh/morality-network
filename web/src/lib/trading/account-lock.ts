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
