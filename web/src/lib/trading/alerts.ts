/**
 * alerts.ts — operator alerts for the trading agents.
 *
 * Two channels: `log` (default) and `email`, which uses the Resend account the
 * newsletter and login emails already use. Alerts never throw and never block
 * trading for longer than SEND_TIMEOUT_MS.
 *
 * Worker logs are streamed to the public /bots page, so alert text must not
 * contain wallet balances or keys. Percentages and symbols are fine.
 */

export type AlertKind =
  | "stop-failed"
  | "reconcile-failed"
  | "halt"
  | "liquidation"
  | "worker-down"
  | "close-all"
  | "liquidation-distance"
  | "entry-uncertain";

export interface TraderAlert {
  kind: AlertKind;
  severity: "warning" | "critical";
  title: string;
  detail?: string;
  /** Alerts with the same key are sent once per cooldown. Defaults to kind + title. */
  dedupeKey?: string;
}

export type AlertSink = (alert: TraderAlert) => Promise<void>;

const SEND_TIMEOUT_MS = 8_000;
const COOLDOWN_MS = 30 * 60_000;
const lastSent = new Map<string, number>();

async function sendEmail(alert: TraderAlert): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const to = (process.env.TRADER_ALERT_EMAIL_TO ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  if (!apiKey || to.length === 0) {
    console.error("[alert] TRADER_ALERTS_CHANNEL=email needs RESEND_API_KEY and TRADER_ALERT_EMAIL_TO; alert was only logged");
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.NEWSLETTER_FROM || "pooter <daily@pooter.world>",
      to,
      subject: `[pooter trader] ${alert.severity.toUpperCase()}: ${alert.title}`,
      text: `${alert.title}\n\n${alert.detail ?? ""}\n\nKind: ${alert.kind}\nTime: ${new Date().toISOString()}`,
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Resend responded ${response.status}`);
}

export const sendTraderAlert: AlertSink = async (alert) => {
  const line = `[alert] ${alert.severity.toUpperCase()} ${alert.kind}: ${alert.title}${alert.detail ? ` — ${alert.detail}` : ""}`;
  if (alert.severity === "critical") console.error(line);
  else console.warn(line);

  if (process.env.TRADER_ALERTS_CHANNEL?.trim().toLowerCase() !== "email") return;

  const key = alert.dedupeKey ?? `${alert.kind}:${alert.title}`;
  const previous = lastSent.get(key);
  if (previous !== undefined && Date.now() - previous < COOLDOWN_MS) return;
  lastSent.set(key, Date.now());
  try {
    await sendEmail(alert);
  } catch (error) {
    // Let the next occurrence try again instead of waiting out the cooldown.
    lastSent.delete(key);
    console.error(`[alert] email failed: ${error instanceof Error ? error.message : String(error)}`);
  }
};

/** Test helper. */
export function resetAlertCooldowns(): void {
  lastSent.clear();
}
