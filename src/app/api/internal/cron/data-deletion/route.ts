import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { runDueDeletionJobs } from "@/lib/data-deletion";
import { captureHandledError } from "@/lib/observability/sentry-server";
import { sweepTiktokPostSettings } from "@/lib/tiktok/post-settings-sweep";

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
 * Finishes the data deletions that are owed (docs/data-deletion.md): runs the
 * remaining steps of every due job, and reports any job past its deadline as
 * an error. Unlike the retention sweeps this one wakes a sleeping agent
 * computer: a deletion someone asked for does not wait for the next visit.
 * Every five minutes; safe to run by hand with the gateway secret.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  // Small leftovers with a time limit of their own. Never in the way of the jobs.
  await sweepTiktokPostSettings().catch((error) => {
    console.error("[data-deletion] tiktok post settings sweep failed", error);
    captureHandledError(error, { route: "/api/internal/cron/data-deletion", tags: { sweep: "tiktok_post_settings" } });
  });
  try {
    const result = await runDueDeletionJobs({ budgetMs: 240_000 });
    if (result.ran > 0 || result.overdue > 0) {
      console.info("[data-deletion]", JSON.stringify(result));
    }
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[data-deletion] failed", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: NO_STORE });
  }
}
