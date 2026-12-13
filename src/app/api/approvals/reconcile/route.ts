import { NextResponse } from "next/server";
/** Legacy callers must not create or revive suspended tool calls. */
export async function POST() {
  return NextResponse.json({ error: "Approval pauses have been retired. Continue in the conversation." }, { status: 410 });
}
