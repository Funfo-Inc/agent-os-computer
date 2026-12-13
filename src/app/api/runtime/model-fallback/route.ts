import { NextResponse, type NextRequest } from "next/server";

import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

export const MODEL_FALLBACK_KIND = "model_fallback_engaged";

/**
 * How long one alert covers.
 *
 * Mirrors `FALLBACK_ALERT_COOLDOWN_MS` in the runtime, and is the backstop
 * that matters: the runtime's counter lives in process memory, so a restart
 * (or a redeploy mid-episode) would otherwise re-alert immediately. Six hours
 * is longer than a ChatGPT rolling usage window, so a workspace that stays
 * over its limit gets a few reminders a day rather than one per model call.
 */
const ALERT_WINDOW_MS = 6 * 60 * 60 * 1000;

/**
 * POST /api/runtime/model-fallback
 *
 * Runtime-only callback: a `codex/*` agent's call failed over to the
 * workspace's `CODEX_FALLBACK_MODEL` (see
 * `apps/mastra-runtime/src/codex-fallback-alert.ts`). Notifies the workspace
 * owner, because the failover is otherwise invisible and moves spend off the
 * flat-rate ChatGPT subscription onto the workspace's own API key.
 *
 * Auth: per-tenant gateway secret, same guard as the other runtime callbacks.
 *
 * Rate-limited to one notification per workspace per `ALERT_WINDOW_MS` — the
 * failover repeats on every model call until the subscription's quota resets,
 * so an un-throttled alert would be thousands of emails, not one warning.
 *
 * Body: { tenantId, agentSlug, primaryModel, fallbackModel }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    primaryModel?: unknown;
    fallbackModel?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid body" }, { status: 400, headers: NO_STORE });
  }

  const tenantId = stringValue(body.tenantId);
  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const agentSlug = stringValue(body.agentSlug);
  const primaryModel = stringValue(body.primaryModel);
  const fallbackModel = stringValue(body.fallbackModel);
  if (!agentSlug || !fallbackModel) {
    return NextResponse.json(
      { error: "agentSlug and fallbackModel are required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  const since = new Date(Date.now() - ALERT_WINDOW_MS).toISOString();
  const { data: recent, error: recentError } = await admin
    .from("inbox_notifications")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("kind", MODEL_FALLBACK_KIND)
    .gte("created_at", since)
    .limit(1);
  if (recentError) {
    console.error("[/api/runtime/model-fallback] recency check", recentError);
    return NextResponse.json({ error: recentError.message }, { status: 500, headers: NO_STORE });
  }
  if ((recent ?? []).length > 0) {
    return NextResponse.json({ ok: true, notified: false }, { headers: NO_STORE });
  }

  const owner = await workspaceOwnerUserId(tenantId);
  if (!owner) {
    // A memberless workspace has nobody to tell; the runtime already logged it.
    return NextResponse.json({ ok: true, notified: false }, { headers: NO_STORE });
  }

  // The agent's display name makes the card readable ("Lark スペシャリスト
  // switched…"); the slug stands in when no mirror row exists yet.
  const { data: agentRow } = await admin
    .from("agents")
    .select("name")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();

  const { error: insertError } = await createInboxNotifications(admin, {
    tenant_id: tenantId,
    user_id: owner,
    kind: MODEL_FALLBACK_KIND,
    payload: {
      agentSlug,
      agentName: agentRow?.name ?? agentSlug,
      primaryModel,
      fallbackModel,
    },
  });
  if (insertError) {
    console.error("[/api/runtime/model-fallback] notification insert", insertError);
    return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, notified: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
