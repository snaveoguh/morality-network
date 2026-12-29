import { NextResponse } from "next/server";
import { getOperatorAuthState } from "@/lib/operator-auth";
import { OPERATOR_VARYING_HEADERS } from "@/lib/trading/account-visibility";

export const dynamic = "force-dynamic";

/** Is the current session the operator? Lets a page pick sign-in or content. */
export async function GET(request: Request) {
  const { authorized, address } = await getOperatorAuthState(request);
  return NextResponse.json({ operator: authorized, address }, { headers: OPERATOR_VARYING_HEADERS });
}
