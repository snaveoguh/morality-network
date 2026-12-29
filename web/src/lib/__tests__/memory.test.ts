import { afterEach, describe, expect, it, vi } from "vitest";
import { detachStrings, processFileCache, processGlobal } from "../memory";

describe("detachStrings", () => {
  it("returns an equal deep copy", () => {
    const xml = `<rss>${"x".repeat(10_000)}<guid>abc-123</guid></rss>`;
    const start = xml.indexOf("abc");
    const item = { id: xml.slice(start, start + 7), tags: ["a"], bias: { lean: 1 } };
    const copy = detachStrings(item);
    expect(copy).toEqual(item);
    expect(copy).not.toBe(item);
    expect(copy.tags).not.toBe(item.tags);
  });
});

describe("processGlobal", () => {
  it("initialises once and returns the same value for a key", () => {
    let calls = 0;
    const a = processGlobal("test.memory", () => ({ n: ++calls }));
    const b = processGlobal("test.memory", () => ({ n: ++calls }));
    expect(a).toBe(b);
    expect(calls).toBe(1);
  });
});

describe("processFileCache", () => {
  afterEach(() => vi.useRealTimers());

  it("shares one load between concurrent callers and bundled copies", async () => {
    const load = vi.fn(async () => ({ items: {} }));
    const a = processFileCache("test.shared", 1000, load);
    const b = processFileCache("test.shared", 1000, load);
    const [x, y] = await Promise.all([a.get(), b.get()]);
    expect(x).toBe(y);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("drops the value after the TTL and loads again on the next call", async () => {
    vi.useFakeTimers();
    let n = 0;
    const cache = processFileCache("test.ttl", 1000, async () => ({ n: ++n }));
    expect((await cache.get()).n).toBe(1);
    vi.advanceTimersByTime(999);
    expect((await cache.get()).n).toBe(1);
    vi.advanceTimersByTime(1);
    expect((await cache.get()).n).toBe(2);
  });

  it("keeps a value set while a load is running, and retries a failed load", async () => {
    let finish!: (v: string) => void;
    const cache = processFileCache("test.race", 1000, () => new Promise<string>((r) => (finish = r)));
    const pending = cache.get();
    cache.set("saved");
    finish("from file");
    expect(await pending).toBe("saved");

    const load = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue("ok");
    const flaky = processFileCache<string>("test.flaky", 1000, load);
    await expect(flaky.get()).rejects.toThrow("x");
    expect(await flaky.get()).toBe("ok");
  });
});
