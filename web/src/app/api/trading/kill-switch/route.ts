import { NextResponse } from "next/server";
import { verifyOperatorAuth } from "@/lib/operator-auth";
import { sendTraderAlert } from "@/lib/trading/alerts";
import { readGuards } from "@/lib/trading/guards";
import { postgresRiskStore, type RiskState } from "@/lib/trading/risk-store";
import { HEARTBEAT_STALE_MS } from "@/lib/trading/watchdog";

export const dynamic = "force-dynamic";

/**
 * Operator control of the trading kill switch.
 *
 *   GET                                      status of every account
 *   POST {"action":"halt","reason":"…"}      stop new entries
 *   POST {"action":"resume"}                 allow entries, restart the loss counters
 *   POST {"action":"close-all","confirm":"CLOSE ALL"}
 *                                            halt, then the worker closes every position
 *
 * Add "account":"mainnet:0x…" when more than one account has been recorded.
 * This service only writes the request; the worker holds the key and acts on it.
 */

const noStore = { headers: { "cache-control": "no-store" } };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, ...noStore });

const workerAlive = (state: RiskState) =>
  state.heartbeatAt !== null && Date.now() - state.heartbeatAt.getTime() < HEARTBEAT_STALE_MS;

function summary(state: RiskState) {
  const loss = (from: number | null) =>
    from && state.nav !== null ? Number(Math.max(0, 1 - state.nav / from).toFixed(4)) : null;
  return {
    account: state.accountKey,
    halted: state.halted,
    haltKind: state.haltKind,
    haltReason: state.haltReason,
    haltedAt: state.haltedAt,
    dailyLossPct: loss(state.dayStartNav),
    drawdownPct: loss(state.peakNav),
    workerAlive: workerAlive(state),
    heartbeatAt: state.heartbeatAt,
    closeAll: state.closeAllStatus && {
      status: state.closeAllStatus,
      requestedAt: state.closeAllRequestedAt,
      detail: state.closeAllDetail,
    },
  };
}

export async function GET(request: Request) {
  const denied = await verifyOperatorAuth(request);
  if (denied) return denied;
  try {
    return reply({
      enabledOnThisService: readGuards().killSwitch,
      accounts: (await postgresRiskStore.list()).map(summary),
    });
  } catch (error) {
    console.error(`[kill-switch] ${error instanceof Error ? error.message : error}`);
    return reply({ error: "Risk state unavailable" }, 503);
  }
}

export async function POST(request: Request) {
  const denied = await verifyOperatorAuth(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as {
    action?: unknown;
    account?: unknown;
    reason?: unknown;
    confirm?: unknown;
  } | null;
  const action = body?.action;
  if (action !== "halt" && action !== "resume" && action !== "close-all") {
    return reply({ error: "action must be halt, resume or close-all" }, 400);
  }
  if (action === "close-all" && body?.confirm !== "CLOSE ALL") {
    return reply({ error: 'close-all needs "confirm":"CLOSE ALL"' }, 400);
  }
  if (!readGuards().killSwitch) {
    // Without the flag the worker ignores the state, so accepting would be a lie.
    return reply({ error: "TRADER_KILL_SWITCH_ENABLED is off; set it on the web service and the worker" }, 409);
  }

  try {
    const accounts = await postgresRiskStore.list();
    const matches = body?.account ? accounts.filter((a) => a.accountKey === body.account) : accounts;
    if (matches.length !== 1) {
      return reply(
        {
          error: matches.length === 0 ? "No such account has been recorded by the worker" : 'Several accounts: add "account"',
          accounts: accounts.map((a) => a.accountKey),
        },
        409,
      );
    }
    const [state] = matches;
    const key = state.accountKey;
    const reason = typeof body?.reason === "string" ? body.reason.slice(0, 200) : "operator request";
    const now = new Date();

    if (action === "resume") {
      if (state.closeAllStatus === "requested" || state.closeAllStatus === "running") {
        return reply({ error: "A close-all is still in progress" }, 409);
      }
      await postgresRiskStore.patch(key, {
        halted: false,
        haltKind: null,
        haltReason: null,
        haltedAt: null,
        rebaseline: true,
      });
    } else {
      await postgresRiskStore.patch(key, {
        halted: true,
        haltKind: action === "halt" ? "manual" : "close-all",
        haltReason: reason,
        haltedAt: now,
        ...(action === "close-all"
          ? { closeAllStatus: "requested" as const, closeAllRequestedAt: now, closeAllDetail: null }
          : {}),
      });
    }

    await sendTraderAlert({
      kind: action === "close-all" ? "close-all" : "halt",
      severity: "warning",
      title: { halt: "Trading halted by an operator", resume: "Trading resumed by an operator", "close-all": "Close-all requested by an operator" }[action],
      detail: action === "resume" ? undefined : reason,
      dedupeKey: `operator:${action}:${now.getTime()}`,
    });

    const alive = workerAlive(state);
    return reply(
      {
        ok: true,
        action,
        account: key,
        workerAlive: alive,
        ...(action === "close-all" && !alive
          ? { warning: "The worker is not reporting. Close positions on Hyperliquid with the main wallet." }
          : {}),
      },
      action === "close-all" ? 202 : 200,
    );
  } catch (error) {
    console.error(`[kill-switch] ${error instanceof Error ? error.message : error}`);
    return reply({ error: "Risk state unavailable" }, 503);
  }
}
