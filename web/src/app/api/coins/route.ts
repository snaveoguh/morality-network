import { NextResponse } from "next/server";
import { getCoins } from "@/lib/coins";

export const revalidate = 120;

export async function GET() {
  const payload = await getCoins();
  return NextResponse.json(payload, {
    headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=300" },
  });
}
