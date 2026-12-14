// Browser side of the §2h proof of work: runs pow.worker.ts and reports
// progress as a 0..1 estimate (expected hashes = 2^bits).

import type { Address, Hex } from "viem";

export function minePowInWorker(
  input: { entityHash: Hex; content: string; handle: Address; bits: number },
  onProgress?: (fraction: number) => void,
): Promise<Hex> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./pow.worker.ts", import.meta.url), { type: "module" });
    const expected = 2 ** input.bits;
    worker.onmessage = (event: MessageEvent<{ type: string; tried?: number; pow?: Hex }>) => {
      if (event.data.type === "progress" && event.data.tried !== undefined) {
        onProgress?.(Math.min(0.99, event.data.tried / expected));
      } else if (event.data.type === "done" && event.data.pow) {
        onProgress?.(1);
        worker.terminate();
        resolve(event.data.pow);
      }
    };
    worker.onerror = (event) => {
      worker.terminate();
      reject(new Error(event.message || "proof of work failed"));
    };
    worker.postMessage(input);
  });
}
