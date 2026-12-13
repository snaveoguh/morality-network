import { NextRequest, NextResponse } from "next/server";

import { linkWallet } from "@/lib/account-wallets";
import { getAccountById } from "@/lib/accounts";
import { getAuthContext } from "@/lib/auth-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/account/wallet/link  { address, signature, nonce, origin }
 *
 * Links a self-custody wallet. The body carries a public address and a
 * signature — never a private key or mnemonic. If a request ever arrives here
 * containing key material, that is a client bug and the key is burned.
 *
 * Session cookie or bearer token (identity contract v1).
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthContext(request);
  if (!auth?.accountId) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const account = await getAccountById(auth.accountId);
  if (!account) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  let body: {
    address?: string;
    signature?: string;
    nonce?: string;
    origin?: string;
    makePrimary?: boolean;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { address, signature, nonce } = body;
  const origin = body.origin === "connected" ? "connected" : "generated";
  // A wallet made here exists to receive MO, so it asks to become primary by
  // default. A connected wallet is usually linked so it can sign in; it only
  // asks to be the payout address when the user says so. Either way, once a
  // primary exists the change is delayed and emailed (lib/account-wallets).
  const makePrimary = origin === "generated" ? body.makePrimary !== false : body.makePrimary === true;
  if (!address || !signature || !nonce) {
    return NextResponse.json({ error: "Missing address, signature or nonce" }, { status: 400 });
  }

  const result = await linkWallet({
    accountId: auth.accountId,
    email: account.email,
    address,
    signature,
    nonce,
    origin,
    makePrimary,
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ status: "linked", wallet: result.wallet });
}
