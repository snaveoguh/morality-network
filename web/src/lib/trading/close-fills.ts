/**
 * close-fills.ts — why and at what price a position closed on the exchange,
 * from its fills. With exchange-side stops most stop-outs happen between
 * cycles, and must not be journalled as "manual".
 */

import { parseAgentCloid } from "./agent-cloid";
import type { PortFill } from "./hl-port";
import type { Position } from "./types";

export interface CloseSummary {
  reason: NonNullable<Position["exitReason"]>;
  exitPriceUsd: number;
  closedPnlUsd: number;
}

export function summarizeCloseFills(
  fills: PortFill[],
  position: { symbol: string; isShort: boolean; openedAt: number; entryPriceUsd: number; stopPricePct?: number },
): CloseSummary | null {
  const closing = fills.filter(
    (fill) =>
      fill.symbol === position.symbol &&
      fill.time >= position.openedAt &&
      fill.isBuy === position.isShort &&
      /close|>|liquidat|settle|deleverag/i.test(fill.dir),
  );
  const size = closing.reduce((sum, fill) => sum + fill.size, 0);
  if (size <= 0) return null;

  const last = closing[closing.length - 1];
  const lastOrder = closing.filter((fill) => fill.oid === last.oid);
  const lastSize = lastOrder.reduce((sum, fill) => sum + fill.size, 0);
  const exitPriceUsd = lastOrder.reduce((sum, fill) => sum + fill.px * fill.size, 0) / lastSize;

  const role = parseAgentCloid(last.cloid)?.role;
  const adverse =
    ((exitPriceUsd - position.entryPriceUsd) / position.entryPriceUsd) * (position.isShort ? 1 : -1);
  let reason: CloseSummary["reason"] = "manual";
  if (closing.some((fill) => fill.liquidated)) reason = "liquidation";
  else if (role === "stop") reason = "stop-loss";
  else if (role === "kill") reason = "kill-switch";
  // A triggered stop may not echo its client order ID on the fill; an exit at
  // about the stop distance is then the best evidence there is.
  else if (position.stopPricePct && adverse >= position.stopPricePct * 0.9) reason = "stop-loss";

  return {
    reason,
    exitPriceUsd,
    closedPnlUsd: closing.reduce((sum, fill) => sum + fill.closedPnl, 0),
  };
}
