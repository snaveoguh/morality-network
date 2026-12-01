// Devnet mock-USDC faucet relay for Claim Ledger markets.
// Forwards a wallet address to the pm-AMM team's devnet faucet (1,000 mUSDC
// per wallet per hour, enforced upstream). Play money only — the upstream
// URL is a constant and nothing here can reach another cluster.

import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { rateLimit } from "@/lib/rate-limit";
import { DEVNET_FAUCET_URL } from "@/lib/pm-amm/config";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const limited = rateLimit(request, { maxRequests: 5, windowMs: 60_000 });
  if (limited) return limited;

  let wallet = "";
  try {
    const body = (await request.json()) as { wallet?: unknown };
    wallet = typeof body.wallet === "string" ? body.wallet.trim() : "";
    new PublicKey(wallet); // throws on anything that is not a public key
  } catch {
    return NextResponse.json({ ok: false, error: "invalid wallet address" }, { status: 400 });
  }

  try {
    const upstream = await fetch(DEVNET_FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet }),
      signal: AbortSignal.timeout(25_000),
    });
    const data = (await upstream.json().catch(() => ({}))) as {
      ok?: boolean;
      signature?: string;
      amount?: number;
      error?: string;
    };
    if (!upstream.ok || !data.ok) {
      return NextResponse.json(
        {
          ok: false,
          error:
            upstream.status === 429
              ? "This wallet has already used the faucet in the last hour."
              : typeof data.error === "string"
                ? data.error.slice(0, 200)
                : "The devnet faucet did not send funds. Try again later.",
        },
        { status: upstream.status === 429 ? 429 : 502 },
      );
    }
    return NextResponse.json({
      ok: true,
      amount: typeof data.amount === "number" ? data.amount : 1000,
      signature: typeof data.signature === "string" ? data.signature : null,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: "The devnet faucet could not be reached." },
      { status: 502 },
    );
  }
}
