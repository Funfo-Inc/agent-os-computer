import { NextResponse, type NextRequest } from "next/server";

import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { japanMonth, LINE_QUOTA_ALERT_KIND } from "@/lib/channels/line-quota-alert";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const LEVELS = new Set(["low", "out"]);

/**
 * POST /api/runtime/line/quota-alert
 *
 * Runtime-only callback from `apps/mastra-runtime/src/line-quota.ts`: an
 * agent's LINE Official Account has used 80% of its monthly message allowance
 * (`low`), or a push just failed because it used all of it (`out`). After
 * `out`, every counted send fails and the person writing in sees nothing, so
 * the owner has to hear it somewhere other than LINE.
 *
 * Goes to the agent's owner, or the agent computer owner when the agent has
 * none. One notification per agent, level and month (Japan time): the runtime
 * asks again after restarts, and the allowance only resets monthly.
 *
 * Auth: per-tenant gateway secret, same guard as the other runtime callbacks.
 *
 * Body: { tenantId, agentSlug, level: "low" | "out", limit?: number | null, used?: number | null }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    level?: unknown;
    limit?: unknown;
    used?: unknown;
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
  const level = stringValue(body.level);
  if (!agentSlug || !level || !LEVELS.has(level)) {
    return NextResponse.json(
      { error: "agentSlug and level (low or out) are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  const limit = countValue(body.limit);
  const used = countValue(body.used);
  const month = japanMonth();

  const admin = supabaseAdmin();

  const { data: recent, error: recentError } = await admin
    .from("inbox_notifications")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("kind", LINE_QUOTA_ALERT_KIND)
    .eq("payload->>agentSlug", agentSlug)
    .eq("payload->>level", level)
    .eq("payload->>month", month)
    .limit(1);
  if (recentError) {
    console.error("[/api/runtime/line/quota-alert] recency check", recentError);
    return NextResponse.json({ error: recentError.message }, { status: 500, headers: NO_STORE });
  }
  if ((recent ?? []).length > 0) {
    return NextResponse.json({ ok: true, notified: false }, { headers: NO_STORE });
  }

  const { data: agentRow } = await admin
    .from("agents")
    .select("name, owner_user_id")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle<{ name: string | null; owner_user_id: string | null }>();

  const recipient = agentRow?.owner_user_id ?? (await workspaceOwnerUserId(tenantId));
  if (!recipient) {
    // A memberless agent computer has nobody to tell; the runtime logged it.
    return NextResponse.json({ ok: true, notified: false }, { headers: NO_STORE });
  }

  const { error: insertError } = await createInboxNotifications(admin, {
    tenant_id: tenantId,
    user_id: recipient,
    kind: LINE_QUOTA_ALERT_KIND,
    payload: {
      agentSlug,
      agentName: agentRow?.name ?? agentSlug,
      level,
      limit,
      used,
      month,
    },
  });
  if (insertError) {
    console.error("[/api/runtime/line/quota-alert] notification insert", insertError);
    return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, notified: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function countValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}
