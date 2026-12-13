import "server-only";

const RESEND_API_KEY = process.env.RESEND_API_KEY?.trim();
const ACCOUNT_FROM = process.env.ACCOUNT_FROM || "pooter <accounts@pooter.world>";
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://pooter.world";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
}

/**
 * Tell the account owner a payout-wallet change is scheduled. Best-effort:
 * a mail failure is logged and never blocks the change itself (the delay
 * still protects the user; the email is what makes the delay useful).
 */
export async function sendPrimaryChangeNotice(params: {
  to: string;
  address: string;
  effectiveAt: Date;
}): Promise<void> {
  const when = params.effectiveAt.toLocaleString("en-GB", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Europe/London",
  });
  const accountUrl = `${SITE_URL}/account`;

  if (!RESEND_API_KEY) {
    console.warn(
      `[account] RESEND_API_KEY unset — payout wallet change notice not sent (${params.address}, ${when})`,
    );
    return;
  }

  const html = `<!doctype html>
<html><body style="margin:0;padding:32px;background:#f4f1ea;font-family:Georgia,'Times New Roman',serif;color:#111">
  <div style="max-width:520px;margin:0 auto;background:#fffdf7;border:2px solid #111;padding:32px">
    <p style="margin:0 0 16px;font-size:18px;font-weight:bold">Your payout wallet is changing</p>
    <p style="margin:0 0 12px;line-height:1.5">A new wallet was set as the payout address on your pooter.world account:</p>
    <p style="margin:0 0 12px;font-family:monospace;font-size:13px;word-break:break-all">${escapeHtml(params.address)}</p>
    <p style="margin:0 0 12px;line-height:1.5">It takes over on <strong>${escapeHtml(when)}</strong> (UK time). Until then your MO stays claimable to your current wallet.</p>
    <p style="margin:0 0 20px;line-height:1.5">If this wasn't you, sign in and cancel it now, then secure this email account.</p>
    <a href="${accountUrl}" style="display:inline-block;background:#111;color:#fffdf7;padding:12px 20px;text-decoration:none;font-family:Arial,sans-serif;font-size:12px;letter-spacing:0.12em;text-transform:uppercase">Review on your account</a>
  </div>
</body></html>`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${RESEND_API_KEY}` },
      body: JSON.stringify({
        from: ACCOUNT_FROM,
        to: [params.to],
        subject: "Your pooter.world payout wallet is changing",
        html,
      }),
    });
    if (!res.ok) console.error("[account] Resend error (primary notice):", await res.text());
  } catch (err) {
    console.error("[account] primary notice send failed:", err);
  }
}
