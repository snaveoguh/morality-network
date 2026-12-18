import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  SERIES_TTL_FAILED_MS,
  SERIES_TTL_OK_MS,
  backoffDelayMs,
  fetchAllSeries,
  parseRetryAfterMs,
  portwatchStats,
  resetPortwatchCooldown,
  resetSeriesCache,
  type PortwatchIo,
  type SeriesFetcher,
} from "../bearometer/global-supply-fetchers";
import { DATA_INDICATORS } from "../bearometer/global-supply-taxonomy";
import type { SeriesPoint } from "../bearometer/global-supply-score";

const QUOTA_429 = JSON.stringify({
  error: {
    code: 429,
    message: "Unable to perform query. Too many requests.",
    details: ["API calls quota exceeded (11321 request units)! maximum allowed request units (10000) per Minute. Retry after 60 sec."],
  },
});
const OK = JSON.stringify({ features: [{ attributes: { days: 14, avg_total: 100 } }] });

function fakeIo(responses: Array<string | Error>, start = 1_000_000): PortwatchIo & { calls: number; slept: number[]; clock: { t: number } } {
  const clock = { t: start };
  const io = {
    calls: 0,
    slept: [] as number[],
    clock,
    fetchText: async () => {
      const r = responses[Math.min(io.calls, responses.length - 1)];
      io.calls += 1;
      if (r instanceof Error) throw r;
      return r;
    },
    sleep: async (ms: number) => {
      io.slept.push(ms);
      clock.t += ms;
    },
    now: () => clock.t,
    random: () => 0.5,
  };
  return io;
}

describe("backoff", () => {
  it("grows exponentially, is capped and jittered", () => {
    expect(backoffDelayMs(0, 500, 8000, () => 0.999)).toBe(499);
    expect(backoffDelayMs(3, 500, 8000, () => 0.999)).toBe(3996);
    expect(backoffDelayMs(10, 500, 8000, () => 0.999)).toBe(7992);
    expect(backoffDelayMs(3, 500, 8000, () => 0)).toBe(0);
  });

  it("reads ArcGIS retry-after text", () => {
    expect(parseRetryAfterMs(QUOTA_429)).toBe(60_000);
    expect(parseRetryAfterMs("no hint")).toBeNull();
  });
});

describe("portwatchStats", () => {
  beforeEach(() => resetPortwatchCooldown());

  it("backs off between attempts when an instance refuses, then succeeds", async () => {
    const io = fakeIo([JSON.stringify({ error: { code: 500, message: "Invalid URL" } }), new Error("ECONNRESET"), OK]);
    const json = await portwatchStats({ where: "1=1" }, io);
    expect(json.features?.length).toBe(1);
    expect(io.calls).toBe(3);
    expect(io.slept).toEqual([250, 500]); // random 0.5 × 500, × 1000
  });

  it("stops at the first 429 and makes no request until the retry-after has passed", async () => {
    const io = fakeIo([QUOTA_429, OK]);
    await expect(portwatchStats({ where: "1=1" }, io)).rejects.toThrow(/rate-limited/);
    expect(io.calls).toBe(1);

    io.clock.t += 30_000;
    await expect(portwatchStats({ where: "1=1" }, io)).rejects.toThrow(/rate-limited until/);
    expect(io.calls).toBe(1);

    io.clock.t += 31_000;
    await expect(portwatchStats({ where: "1=1" }, io)).resolves.toBeTruthy();
    expect(io.calls).toBe(2);
  });

  it("gives up after a bounded number of attempts", async () => {
    const io = fakeIo([JSON.stringify({ error: { code: 400 } })]);
    await expect(portwatchStats({ where: "1=1" }, io)).rejects.toThrow(/portwatch query failed/);
    expect(io.calls).toBe(4);
  });
});

describe("fetchAllSeries fallback", () => {
  beforeEach(() => resetSeriesCache());

  const defs = DATA_INDICATORS.filter((d) => ["bci-us", "bci-germany", "hormuz-transits"].includes(d.id));
  const points: SeriesPoint[] = [{ date: "2026-10", value: 99 }];

  it("fetches each series on its own, so one failure does not blank the others", async () => {
    const fetcher: SeriesFetcher = async (def) => {
      if (def.id === "bci-germany") throw new Error("HTTP 500");
      return points;
    };
    const r = await fetchAllSeries(defs, { fetcher, now: () => 0 });
    expect(r.series["bci-us"]).toEqual(points);
    expect(r.series["hormuz-transits"]).toEqual(points);
    expect(r.series["bci-germany"]).toBeNull();
    expect(r.failed).toEqual(["bci-germany"]);
  });

  it("keeps the last good value with its age, and retries a failure after a short TTL", async () => {
    let t = 0;
    let fail = false;
    let calls = 0;
    const fetcher: SeriesFetcher = async () => {
      calls += 1;
      if (fail) throw new Error("HTTP 503");
      return points;
    };
    const one = [defs[0]];

    await fetchAllSeries(one, { fetcher, now: () => t });
    expect(calls).toBe(1);

    // Inside the success TTL: served from cache, no request.
    t = SERIES_TTL_OK_MS - 1;
    await fetchAllSeries(one, { fetcher, now: () => t });
    expect(calls).toBe(1);

    // Expired, and the source now fails: the old points stay, marked not ok.
    t = SERIES_TTL_OK_MS;
    fail = true;
    const failed = await fetchAllSeries(one, { fetcher, now: () => t });
    expect(calls).toBe(2);
    expect(failed.series[one[0].id]).toEqual(points);
    expect(failed.status[one[0].id]).toMatchObject({ ok: false, fetchedAt: new Date(0).toISOString(), error: "HTTP 503" });

    // A failure is retried after the short TTL, not 30 minutes.
    t += SERIES_TTL_FAILED_MS - 1;
    await fetchAllSeries(one, { fetcher, now: () => t });
    expect(calls).toBe(2);
    t += 1;
    fail = false;
    const back = await fetchAllSeries(one, { fetcher, now: () => t });
    expect(calls).toBe(3);
    expect(back.status[one[0].id]).toMatchObject({ ok: true, error: null });
  });

  it("treats an empty response as a failure", async () => {
    const r = await fetchAllSeries([defs[0]], { fetcher: async () => [], now: () => 0 });
    expect(r.failed).toEqual([defs[0].id]);
    expect(r.status[defs[0].id].error).toMatch(/no data/);
  });
});

describe("host cool-down after HTTP 429", () => {
  it("makes no further request to a host that answered 429 until its Retry-After has passed", async () => {
    const { fetchOecdBusinessConfidence } = await import("../bearometer/global-supply-fetchers");
    const fetchMock = vi.fn(async () => new Response("slow down", { status: 429, headers: { "retry-after": "120" } }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(fetchOecdBusinessConfidence("USA")).rejects.toThrow(/HTTP 429/);
      expect(fetchMock).toHaveBeenCalledTimes(1); // no retry on 429
      await expect(fetchOecdBusinessConfidence("DEU")).rejects.toThrow(/rate-limited until/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("request headers", () => {
  it("sends a concrete Accept-Language (OECD answers '*' with HTTP 500)", async () => {
    const { fetchFaoFoodPriceIndex } = await import("../bearometer/global-supply-fetchers");
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("2026-10,130.1\n", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await fetchFaoFoodPriceIndex();
      const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
      expect(headers["Accept-Language"]).toBe("en");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
