import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { runSpecialistAutoUpdate } from "@/lib/specialists/auto-update";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 300;

const NO_STORE = { "Cache-Control": "no-store" } as const;

function timingSafeBearerMatch(secret: string, header: string | null): boolean {
  const token = typeof header === "string" ? header.replace(/^Bearer\s+/i, "").trim() : "";
  try {
    const a = Buffer.from(secret, "utf8");
    const b = Buffer.from(token, "utf8");
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function isAuthorized(request: NextRequest): boolean {
  const env = serverEnv();
  const authHeader = request.headers.get("authorization");
  const cronSecret = env.cronSecret;
  if (cronSecret && cronSecret.length >= 16 && timingSafeBearerMatch(cronSecret, authHeader)) {
    return true;
  }
  const gateway = env.runtimeGatewaySecret;
  if (gateway && gateway.length >= 16 && timingSafeBearerMatch(gateway, authHeader)) {
    return true;
  }
  return false;
}

/**
 * Specialist auto-update sweep: applies template version bumps to installed
 * instances whose users haven't customized the changed fields, notifying the
 * owner via the inbox instead of a blocking "update available" click.
 * Customized/legacy/CLI instances stay on the manual flow. Invoked by
 * Vercel Cron (see vercel.json); mechanics in
 * src/lib/specialists/auto-update.ts and docs/plans/fleet-auto-update.md.
 *
 * DISARMED by default: no-ops unless SPECIALIST_AUTO_UPDATE=1.
 */
async function handle(request: NextRequest): Promise<Response> {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (process.env.SPECIALIST_AUTO_UPDATE !== "1") {
    return NextResponse.json(
      { disabled: true, note: "set SPECIALIST_AUTO_UPDATE=1 to arm the specialist auto-update" },
      { headers: NO_STORE },
    );
  }
  try {
    const tally = await runSpecialistAutoUpdate();
    return NextResponse.json(tally, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function GET(request: NextRequest): Promise<Response> {
  return handle(request);
}

export async function POST(request: NextRequest): Promise<Response> {
  return handle(request);
}
