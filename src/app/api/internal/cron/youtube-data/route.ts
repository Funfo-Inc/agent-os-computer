import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { sweepYoutubeConnections } from "@/lib/serverless/youtube-data-deletion";
import { mintYoutubeAccessToken } from "@/lib/serverless/youtube-oauth";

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
 * The YouTube connection's standing duties (docs/data-deletion.md, "YouTube"),
 * once a day: re-check every consent that has gone a week without a refresh,
 * and record the weekly aging job for each connected agent. The deletions
 * themselves are run by the data-deletion cron. Safe to run by hand with the
 * gateway secret.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    const result = await sweepYoutubeConnections({
      mint: (tenantId, agentId) => mintYoutubeAccessToken(tenantId, agentId),
      budgetMs: 240_000,
    });
    if (result.connections > 0) console.info("[youtube-data]", JSON.stringify(result));
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[youtube-data] failed", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: NO_STORE });
  }
}
