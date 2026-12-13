import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { sweepObservabilityArchives } from "@/lib/observability/archive-sweep";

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
 * Daily observability retention sweep: export event days older than the
 * retention window to Parquet partitions on R2 and prune them from each
 * tenant's hot store. Passive — never wakes a sleeping runtime; missed days
 * catch up on a later run. See docs/plans/observability-history.md.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const tally = await sweepObservabilityArchives();
  return NextResponse.json({ ok: tally.errors.length === 0, ...tally }, { headers: NO_STORE });
}
