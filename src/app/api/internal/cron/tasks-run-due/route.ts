import { timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { serverEnv } from "@/env";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import {
  runDueAgentTickets,
  runDueDriveWatchTickets,
} from "@/lib/tasks/run-due-agent-tickets";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;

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

function bearerToken(header: string | null): string {
  return typeof header === "string" ? header.replace(/^Bearer\s+/i, "").trim() : "";
}

/**
 * Drives both schedule- and drive-watch-triggered task ticket runs.
 *
 * Invoked by:
 *   - **Each tenant's runtime task dispatcher** (the primary trigger since the
 *     cron moved on-runtime; see apps/mastra-runtime/src/task-dispatcher.ts and
 *     projects.md §7.3): POST `{ tenant_id }` authenticated by that tenant's
 *     own gateway secret (resolved via `workspace_runtime_secrets` with the
 *     legacy `workspace_runtimes.runtime_auth_secret` fallback — see
 *     `isRuntimeRequestAuthorized`). The secret
 *     only authorizes its OWN tenant's dispatch, and each such call stamps
 *     `workspace_runtimes.task_dispatcher_at` so the watchdog below can tell
 *     dispatcher-covered tenants apart.
 *   - **Vercel Cron** (see `vercel.json`) — demoted to the WATCHDOG: a GET with
 *     `Authorization: Bearer ${CRON_SECRET}` sweeps globally, but the sweep
 *     skips tenants whose dispatcher stamped within the freshness window — it
 *     only fires for runtimes that are asleep, down, or on a pre-dispatcher
 *     image (wake-latency late, never dropped).
 *   - App-internal nudges (e.g. the drive-watch settle nudge) via POST with
 *     `X-Mastra-Auth`/`Bearer ${RUNTIME_GATEWAY_SECRET}` and an optional
 *     `{ tenant_id }`. Org-secret calls do NOT stamp the dispatcher heartbeat.
 *
 * The legacy Supabase pg_cron path has been retired.
 */
export async function GET(request: NextRequest): Promise<Response> {
  if (!authorizedPrincipal(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  return runScan({ excludeDispatcherCovered: true });
}

export async function POST(request: NextRequest): Promise<Response> {
  let parsed: unknown;
  try {
    const text = await request.text();
    parsed = text.length > 0 ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const body =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as { limit?: unknown; tenant_id?: unknown })
      : {};

  const limit =
    typeof body.limit === "number" && Number.isFinite(body.limit) ? body.limit : undefined;
  const tenantId =
    typeof body.tenant_id === "string" && body.tenant_id.length > 0 ? body.tenant_id : undefined;

  let principal = authorizedPrincipal(request);
  if (!principal && tenantId) {
    // Per-tenant dispatcher: its gateway secret lives in
    // workspace_runtime_secrets (legacy column fallback) — resolved by the
    // shared helper. Reading only workspace_runtimes.runtime_auth_secret here
    // 401'd every post-cleanup tenant, so no dispatcher could ever
    // stamp its heartbeat and the watchdog fired everything.
    principal = (await isRuntimeRequestAuthorized(request, tenantId)) ? "tenant" : null;
  }
  if (!principal) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  // A tenant's own secret can only dispatch that tenant.
  if (principal === "tenant" && !tenantId) {
    return NextResponse.json({ error: "tenant_id required" }, { status: 400, headers: NO_STORE });
  }

  if (principal === "tenant" && tenantId) {
    // Heartbeat for the watchdog: this tenant's runtime dispatcher is alive,
    // so the global sweep can leave its tickets alone.
    await supabaseAdmin()
      .from("workspace_runtimes")
      .update({ task_dispatcher_at: new Date().toISOString() })
      .eq("tenant_id", tenantId);
  }

  // A global scan is only reachable with platform credentials (cron/org); it
  // applies the same dispatcher-covered exclusion as the GET watchdog.
  return runScan({ limit, tenantId, excludeDispatcherCovered: !tenantId });
}

async function runScan(input: {
  limit?: number;
  tenantId?: string;
  excludeDispatcherCovered?: boolean;
}): Promise<Response> {
  try {
    const [{ results: scheduleResults }, { results: driveResults }] = await Promise.all([
      runDueAgentTickets(input),
      runDueDriveWatchTickets(input),
    ]);
    return NextResponse.json(
      { ok: true, schedule: scheduleResults, drive_watch: driveResults },
      { headers: NO_STORE },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { ok: false, error: message.slice(0, 600) },
      { status: 500, headers: NO_STORE },
    );
  }
}

type Principal = "cron" | "org" | "tenant";

function authorizedPrincipal(request: NextRequest): Principal | null {
  const env = serverEnv();
  const authHeader = request.headers.get("authorization");

  // Vercel Cron: passes `Authorization: Bearer ${CRON_SECRET}` when the
  // CRON_SECRET env var is set on the project.
  const cronSecret = env.cronSecret;
  if (
    cronSecret &&
    cronSecret.length >= 16 &&
    timingSafeMatch(cronSecret, bearerToken(authHeader))
  ) {
    return "cron";
  }

  // App-internal nudges (org-wide runtime gateway secret).
  const org = env.runtimeGatewaySecret;
  const xAuth = request.headers.get("x-mastra-auth");
  if (xAuth && timingSafeMatch(org, xAuth)) return "org";
  if (timingSafeMatch(org, bearerToken(authHeader))) return "org";

  return null;
}

