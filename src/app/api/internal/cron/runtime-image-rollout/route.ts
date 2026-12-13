import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { runImageRollout } from "@/lib/runtime/image-rollout";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// One live redeploy waits for the NEW container and may roll back
// (image-rollout.ts TICK_BUDGET_MS); same cap as the manual update route.
export const maxDuration = 800;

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
 * Fleet image rollout: converge every unpinned cloud tenant onto the
 * `is_latest` runtime image — canary wave first, sleeping tenants staged
 * (config-only, boots on next wake), awake tenants redeployed in idle
 * windows with a health gate and rollback-on-failure. Invoked by Vercel
 * Cron (see vercel.json) with `Authorization: Bearer ${CRON_SECRET}`.
 * Full mechanics: src/lib/runtime/image-rollout.ts and
 * docs/plans/fleet-auto-update.md.
 *
 * DISARMED by default: no-ops unless FLEET_AUTO_UPDATE=1 is set on the
 * deployment, so shipping this route changes nothing until the flag is
 * flipped deliberately.
 */
async function handle(request: NextRequest): Promise<Response> {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (process.env.FLEET_AUTO_UPDATE !== "1") {
    return NextResponse.json(
      { disabled: true, note: "set FLEET_AUTO_UPDATE=1 to arm the fleet image rollout" },
      { headers: NO_STORE },
    );
  }
  try {
    const tally = await runImageRollout();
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
