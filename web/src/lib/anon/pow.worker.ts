// Web Worker: mines the §2h proof of work off the main thread.
// Started by lib/anon/pow-client.ts with `new Worker(new URL(...))`.

import { minePow } from "./pow";
import type { Address, Hex } from "viem";

interface MineRequest {
  entityHash: Hex;
  content: string;
  handle: Address;
  bits: number;
}

self.onmessage = (event: MessageEvent<MineRequest>) => {
  const { entityHash, content, handle, bits } = event.data;
  const pow = minePow(entityHash, content, handle, bits, (tried) => {
    self.postMessage({ type: "progress", tried });
  });
  self.postMessage({ type: "done", pow });
};
