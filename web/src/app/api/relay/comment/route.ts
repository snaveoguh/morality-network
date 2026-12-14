// POST /api/relay/comment — accept an anonymous post for the relayer queue
// (docs/PRIVACY_SPEC.md §2c, §2h, §6).
//
// Privacy rules for this route:
//   * Never reads the session or cookies, even when present.
//   * No request logging: no IP, no body, no user agent. Errors log the
//     error class only. The IP is hashed with a daily salt for the rate
//     limits and then dropped.
//   * Returns 202 once queued; the batch submitter sends it on a later tick.

import { NextResponse } from "next/server";
import { anonChainId, anonCommentsAddress, DEFAULT_EST_POST_COST_WEI } from "@/lib/anon/config";
import { clientIp, hashIp } from "@/lib/anon/ip-hash";
import { CAP_REACHED_MESSAGE, estimatePostCostWei } from "@/lib/anon/rate-limit";
import { currentDifficulty, onchainPrecheck } from "@/lib/anon/relay-server";
import { enqueueWithLimits } from "@/lib/anon/relay-store";
import { checkPayloadShape, validateRelayPayload } from "@/lib/anon/validate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 16 * 1024;

function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const contract = anonCommentsAddress;
  if (!contract || !process.env.DATABASE_URL) return reply(404, { error: "Not found" });

  const nowMs = Date.now();
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return reply(413, { error: "Request too large" });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return reply(400, { error: "Body must be JSON" });
    }

    const difficultyInput = checkPayloadShape(body, {
      nowSeconds: Math.floor(nowMs / 1000),
      batchIntervalMs: 0, // deadline is checked properly below
    });
    if (!difficultyInput.ok) return reply(400, { error: difficultyInput.error });

    const difficulty = await currentDifficulty(difficultyInput.payload.entityHash, nowMs);
    if (difficulty.paused) return reply(429, { error: CAP_REACHED_MESSAGE });

    const validation = await validateRelayPayload(body, {
      nowSeconds: Math.floor(nowMs / 1000),
      batchIntervalMs: difficulty.cfg.batchIntervalMs,
      chainId: anonChainId,
      verifyingContract: contract,
      powBits: difficulty.bits,
    });
    if (!validation.ok) return reply(400, { error: validation.error, bits: difficulty.bits });
    const payload = validation.payload;

    const precheck = await onchainPrecheck(payload);
    if (precheck === "nonce already used") return reply(202, { status: "landed" });
    if (precheck) return reply(400, { error: precheck });

    const result = await enqueueWithLimits({
      payload,
      ipHash: hashIp(clientIp(request.headers), difficulty.cfg.ipSalt, nowMs),
      limits: {
        perHandlePerMin: difficulty.cfg.ratePerHandlePerMin,
        perHandlePerDay: difficulty.cfg.ratePerHandlePerDay,
        perIpPerDay: difficulty.cfg.ratePerIpPerDay,
        ipShareBps: difficulty.cfg.ipShareBps,
        dailyCapWei: difficulty.cfg.dailySpendCapWei,
      },
      slowMode: difficulty.slowMode,
      estPostCostWei: estimatePostCostWei(difficulty.spend.spentWei, difficulty.spend.landed, DEFAULT_EST_POST_COST_WEI),
      nowMs,
    });

    if (result.status === "limited") return reply(429, { error: result.verdict.message, reason: result.verdict.reason });
    return reply(202, { status: result.status, batchIntervalMs: difficulty.cfg.batchIntervalMs });
  } catch (error) {
    console.error(`[relay] comment failed: ${error instanceof Error ? error.name : typeof error}`);
    return reply(500, { error: "Relay error. Your signed post is kept and will be retried." });
  }
}
