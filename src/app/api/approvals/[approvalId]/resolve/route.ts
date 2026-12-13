import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export async function POST() {
  return NextResponse.json(
    { error: "Approval pauses have been retired. Continue in the conversation." },
    { status: 410, headers: { "Cache-Control": "no-store" } },
  );
}
