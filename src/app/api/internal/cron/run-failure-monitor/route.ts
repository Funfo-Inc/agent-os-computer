import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import {
  sendPlatformWideAlertEmail,
  type AlertEmailResult,
} from "@/lib/observability/alert-email";
import {
  summarizeFailedRuns,
  type FailedRunRow,
} from "@/lib/observability/run-failure-summary";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

// Cron fires every 5 minutes (vercel.json); the lookback overlaps by a minute
// so a slow tick can't open a blind spot. The overlap can double-report a
// boundary-straddling run — acceptable, since the `fatal` tier counts tenants,
// not exact runs.
const DEFAULT_LOOKBACK_MINUTES = 6;

/**
 * Fleet-wide failed-run monitor. Sweeps `background_agent_runs` for rows that
 * flipped to `failed` in the lookback window — across ALL tenant runtimes —
 * and summarizes them by tenant. Failures spanning several tenants escalate
 * to `fatal`, which emails: that's the "platform-wide incident" signal (bad image rollout, provider outage, LLM provider down)
 * as opposed to one tenant's misconfigured agent.
 *
 * Auth mirrors the other internal crons: Vercel Cron's CRON_SECRET bearer, or
 * the org-wide runtime gateway secret for manual/app-internal invocation
 * (`?minutes=N` widens the window for a manual backfill sweep).
 */
export async function GET(request: NextRequest): Promise<Response> {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const minutes = lookbackMinutes(request);
  const since = new Date(Date.now() - minutes * 60_000).toISOString();

  const { data, error } = await supabaseAdmin()
    .from("background_agent_runs")
    .select("id, tenant_id, agent_id, trigger_kind, last_error")
    .eq("status", "failed")
    .gte("updated_at", since)
    .limit(1000);
  if (error) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: 500, headers: NO_STORE },
    );
  }

  const summary = summarizeFailedRuns((data ?? []) as FailedRunRow[]);

  // Only the `fatal` tier emails (sendPlatformWideAlertEmail checks); every
  // failed run is already a Sentry issue in the runtime fleet project. The
  // email never throws, and reports its status in the response.
  const emailed: AlertEmailResult =
    summary.totalFailed > 0
      ? await sendPlatformWideAlertEmail({ summary, windowMinutes: minutes })
      : { sent: false, reason: "no failures" };

  return NextResponse.json(
    {
      ok: true,
      window_minutes: minutes,
      summary,
      alert_email: emailed,
    },
    { headers: NO_STORE },
  );
}

function lookbackMinutes(request: NextRequest): number {
  const raw = Number(request.nextUrl.searchParams.get("minutes"));
  if (!Number.isFinite(raw)) return DEFAULT_LOOKBACK_MINUTES;
  return Math.min(60, Math.max(1, Math.trunc(raw)));
}

function authorized(request: NextRequest): boolean {
  const env = serverEnv();
  const bearer = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (env.cronSecret && env.cronSecret.length >= 16 && timingSafeMatch(env.cronSecret, bearer)) {
    return true;
  }
  const org = env.runtimeGatewaySecret;
  const xAuth = request.headers.get("x-mastra-auth");
  if (xAuth && timingSafeMatch(org, xAuth)) return true;
  return timingSafeMatch(org, bearer);
}

function timingSafeMatch(secret: string, token: string): boolean {
  try {
    const a = Buffer.from(secret, "utf8");
    const b = Buffer.from(token, "utf8");
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}
