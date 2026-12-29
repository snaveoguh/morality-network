/**
 * Picks V8's old-space ceiling (--max-old-space-size) for the web server from
 * the memory the container really has.
 *
 * V8 collects lazily while it is far from its ceiling. With a ceiling above
 * the container limit it lets garbage pile up until the kernel SIGKILLs the
 * process, so the ceiling has to sit below the limit with room to spare.
 */
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";

const MB = 1024 * 1024;

/** Used when no container limit can be found (the previous fixed fallback). */
export const DEFAULT_HEAP_MB = 2048;

/**
 * Share of the container the old space may use. The rest is for memory the
 * ceiling does not cover: V8's young generation, Buffers, image rendering
 * (WebAssembly), native libraries, malloc fragmentation and the start.mjs
 * process itself. That was 250-400 MB in most load runs, with spikes to
 * about 650 MB (GRAPEVINE node 122).
 */
export const HEAP_SHARE = 0.5;

const HEAP_FLAG = /(^|\s)--max[-_]old[-_]space[-_]size=(\d+)(?=\s|$)/g;
// Newer Node versions let a percentage override the size above.
const HEAP_PERCENT_FLAG = /(^|\s)--max[-_]old[-_]space[-_]size[-_]percentage=\S+/g;

function readText(path) {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return null;
  }
}

/**
 * The container memory limit in bytes, or null when there is none.
 * cgroup v2, then v1, then Node's own reading. "max", and v1's huge
 * "unlimited" number, are above the machine's memory and count as no limit.
 */
export function readContainerLimitBytes({
  read = readText,
  totalBytes = totalmem(),
  constrainedBytes = process.constrainedMemory?.() ?? 0,
} = {}) {
  const candidates = [
    read("/sys/fs/cgroup/memory.max"),
    read("/sys/fs/cgroup/memory/memory.limit_in_bytes"),
    constrainedBytes,
  ];
  for (const candidate of candidates) {
    const bytes = Number(candidate); // "max" -> NaN, missing file -> 0
    if (Number.isFinite(bytes) && bytes > 0 && bytes <= totalBytes) return bytes;
  }
  return null;
}

/**
 * Returns the NODE_OPTIONS for the web server and the chosen ceiling.
 * A platform value is kept when it is at or below the safe ceiling and
 * lowered to it when above. Every other flag is left alone.
 */
export function resolveHeapOptions(nodeOptions, limitBytes) {
  const options = nodeOptions ?? "";
  // V8 uses the last flag when it is repeated.
  const requestedMb = Number([...options.matchAll(HEAP_FLAG)].at(-1)?.[2] ?? 0) || null;
  const limitMb = limitBytes ? Math.floor(limitBytes / MB) : null;
  const safeMb = limitMb ? Math.floor(limitMb * HEAP_SHARE) : Infinity;
  const heapMb = Math.min(requestedMb ?? DEFAULT_HEAP_MB, safeMb);

  const rest = options.replace(HEAP_FLAG, "").replace(HEAP_PERCENT_FLAG, "").trim();
  return {
    heapMb,
    requestedMb,
    limitMb,
    nodeOptions: [rest, `--max-old-space-size=${heapMb}`].filter(Boolean).join(" "),
  };
}
