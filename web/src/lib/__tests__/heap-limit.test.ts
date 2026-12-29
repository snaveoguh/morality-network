import { describe, expect, it } from "vitest";
import { readContainerLimitBytes, resolveHeapOptions } from "../../../scripts/heap-limit.mjs";

const GB = 1024 ** 3;
const V2 = "/sys/fs/cgroup/memory.max";
const V1 = "/sys/fs/cgroup/memory/memory.limit_in_bytes";

function limit(files: Record<string, string>, constrainedBytes = 0) {
  return readContainerLimitBytes({
    read: (path: string) => files[path] ?? null,
    totalBytes: 64 * GB,
    constrainedBytes,
  });
}

describe("readContainerLimitBytes", () => {
  it("reads cgroup v2, then v1, then Node's own value", () => {
    expect(limit({ [V2]: String(2 * GB), [V1]: String(3 * GB) })).toBe(2 * GB);
    expect(limit({ [V1]: String(2 * GB) })).toBe(2 * GB);
    expect(limit({}, 2 * GB)).toBe(2 * GB);
  });

  it("returns null when there is no limit", () => {
    expect(limit({})).toBeNull();
    expect(limit({ [V2]: "max" })).toBeNull();
    expect(limit({ [V1]: "9223372036854771712" }, 2 ** 64)).toBeNull();
  });
});

describe("resolveHeapOptions", () => {
  it("lowers a platform value above the safe ceiling", () => {
    const result = resolveHeapOptions("--max-old-space-size=4096", 2 * GB);
    expect(result).toEqual({
      heapMb: 1024,
      requestedMb: 4096,
      limitMb: 2048,
      nodeOptions: "--max-old-space-size=1024",
    });
  });

  it("keeps a platform value at or below the ceiling", () => {
    expect(resolveHeapOptions("--max-old-space-size=900", 2 * GB).heapMb).toBe(900);
    expect(resolveHeapOptions("--max-old-space-size=4096", 24 * GB).heapMb).toBe(4096);
  });

  it("keeps every other flag and handles underscores and repeats", () => {
    expect(
      resolveHeapOptions(
        '--require "/a b.cjs" --max_old_space_size=512 --dns-result-order=ipv4first --max-old-space-size=8000',
        2 * GB,
      ).nodeOptions,
    ).toBe('--require "/a b.cjs" --dns-result-order=ipv4first --max-old-space-size=1024');
  });

  it("drops a percentage flag, which would override the ceiling", () => {
    expect(resolveHeapOptions("--max-old-space-size-percentage=90", 2 * GB).nodeOptions).toBe(
      "--max-old-space-size=1024",
    );
  });

  it("falls back to 2048 without a limit, and never raises above it by default", () => {
    expect(resolveHeapOptions(undefined, null).heapMb).toBe(2048);
    expect(resolveHeapOptions(undefined, 24 * GB).heapMb).toBe(2048);
    expect(resolveHeapOptions("--max-old-space-size=4096", null).heapMb).toBe(4096);
  });
});
