import { NextResponse } from "next/server";
export async function POST() {
  return NextResponse.json({ error: "This approval link has retired. Ask the agent for a new TikTok posting form." }, { status: 410 });
}
export const GET = POST;
