import { NextResponse, type NextRequest } from "next/server";

import { workspaceOwnerUserId } from "@/lib/agents/ownership";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { LARK_SIGNIN_ENDED_KIND } from "@/lib/channels/lark-signin-ended";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const REASONS = new Set(["expired", "removed"]);

/** One notification per agent and person in this long. */
const REPEAT_WINDOW_MS = 6 * 60 * 60 * 1000;

const USER_NAME_MAX = 120;

/**
 * POST /api/runtime/lark/signin-ended
 *
 * Runtime-only callback from `apps/mastra-runtime/src/lark-signin-watch.ts`: a
 * person's own Lark sign-in on an agent ended without anyone choosing it. Lark
 * ends a sign-in that goes 7 days without use (`expired`), and lark-cli
 * removes one when Lark refuses to renew it (`removed`). Until the person
 * signs the agent in again, its commands as that person fail, and in a task or
 * a channel turn nobody is there to see that, so the owner has to hear it
 * here.
 *
 * Goes to the agent's owner, or the agent computer owner when the agent has
 * none. One notification per agent and person every 6 hours: the runtime asks
 * again after restarts and until it gets an answer, and a sign-in that ends
 * again later is worth saying again.
 *
 * Auth: per-tenant gateway secret, same guard as the other runtime callbacks.
 *
 * Body: { tenantId, agentSlug, userOpenId, userName?: string, reason: "expired" | "removed" }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    userOpenId?: unknown;
    userName?: unknown;
    reason?: unknown;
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
  const userOpenId = stringValue(body.userOpenId);
  const reason = stringValue(body.reason);
  if (!agentSlug || !userOpenId || !reason || !REASONS.has(reason)) {
    return NextResponse.json(
      { error: "agentSlug, userOpenId and reason (expired or removed) are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  // Cut by character, so a long name never ends on half an emoji.
  const userName = Array.from(stringValue(body.userName) ?? "")
    .slice(0, USER_NAME_MAX)
    .join("");

  const admin = supabaseAdmin();

  const { data: recent, error: recentError } = await admin
    .from("inbox_notifications")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("kind", LARK_SIGNIN_ENDED_KIND)
    .eq("payload->>agentSlug", agentSlug)
    .eq("payload->>userOpenId", userOpenId)
    .gte("created_at", new Date(Date.now() - REPEAT_WINDOW_MS).toISOString())
    .limit(1);
  if (recentError) {
    console.error("[/api/runtime/lark/signin-ended] recency check", recentError);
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
    kind: LARK_SIGNIN_ENDED_KIND,
    payload: {
      agentSlug,
      agentName: agentRow?.name ?? agentSlug,
      userOpenId,
      userName,
      reason,
    },
  });
  if (insertError) {
    console.error("[/api/runtime/lark/signin-ended] notification insert", insertError);
    return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true, notified: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
