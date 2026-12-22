import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TraderExecutionConfig } from "../trading/types";

const api = vi.hoisted(() => ({
  order: vi.fn(),
  cancel: vi.fn(),
  info: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
vi.mock("../trading/hyperliquid", async (original) => ({
  ...(await original<typeof import("../trading/hyperliquid")>()),
  getHyperliquidClients: () => ({ exchangeClient: api, infoClient: api.info, leverageByAsset: new Map() }),
}));
const { createHlPort, toSizeString } = await import("../trading/hl-port");

const market = { symbol: "ETH", marketId: 1, priceUsd: 4_000, szDecimals: 4, maxLeverage: 25, dayNotionalVolumeUsd: null, openInterest: null };
const user = `0x${"22".repeat(20)}` as const;
const config = {
  dryRun: false,
  privateKey: `0x${"11".repeat(32)}`,
  hyperliquid: { accountAddress: user, builderDexes: ["xyz"] },
} as unknown as TraderExecutionConfig;
const port = createHlPort(config);
const statuses = (...rows: unknown[]) => ({ response: { data: { statuses: rows } } });

beforeEach(() => {
  api.order.mockReset();
  api.info = { clearinghouseState: vi.fn(), frontendOpenOrders: vi.fn() };
});

describe("live port", () => {
  const stop = { market, isBuy: false, size: 0.0162, triggerPx: 3_840, slippageBps: 1_000, cloid: `0x${"cd".repeat(16)}` as const };

  it("sends a reduce-only market trigger with a bounded worst price", async () => {
    api.order.mockResolvedValue(statuses("waitingForTrigger"));
    await port.placeStop(stop);
    expect(api.order).toHaveBeenCalledWith({
      grouping: "na",
      orders: [{ a: 1, b: false, p: "3456", s: "0.0162", r: true, t: { trigger: { isMarket: true, triggerPx: "3840", tpsl: "sl" } }, c: stop.cloid }],
    });
  });

  it("accepts a resting stop and refuses anything it does not recognise", async () => {
    api.order.mockResolvedValue(statuses({ resting: { oid: 7 } }));
    await expect(port.placeStop(stop)).resolves.toBeUndefined();
    api.order.mockResolvedValue(statuses({ error: "Invalid TP/SL price" }));
    await expect(port.placeStop(stop)).rejects.toThrow("Invalid TP/SL price");
    api.order.mockResolvedValue(statuses("somethingNew"));
    await expect(port.placeStop(stop)).rejects.toThrow();
  });

  it("reads the master account on every dex and reports a dex it could not read", async () => {
    api.info.clearinghouseState.mockImplementation(async (args: { user: string; dex?: string }) => {
      expect(args.user).toBe(user);
      if (args.dex) throw new Error("timeout");
      return {
        time: 5,
        withdrawable: "10",
        marginSummary: { accountValue: "358" },
        assetPositions: [{ position: { coin: "ETH", szi: "-0.0162", entryPx: "4000", positionValue: "64.8", leverage: { type: "cross", value: 5 }, maxLeverage: 25, liquidationPx: null } }],
      };
    });
    const account = await port.readAccount();
    expect(account.failedDexes).toEqual(["xyz"]);
    expect(account.positions).toMatchObject([{ symbol: "ETH", isShort: true, size: 0.0162, liquidationPx: null, leverage: 5 }]);
    expect(account.positions[0].markPx).toBeCloseTo(4_000, 6);
  });

  it("throws when the main account cannot be read", async () => {
    api.info.clearinghouseState.mockRejectedValue(new Error("502"));
    await expect(port.readAccount()).rejects.toThrow("502");
  });

  it("does not lose a lot to floating point", () => {
    expect(toSizeString(0.1 + 0.2, market)).toBe("0.3");
    expect(toSizeString(0.29999999999999998, market)).toBe("0.3");
    expect(toSizeString(680, { szDecimals: 0 })).toBe("680");
  });
});
