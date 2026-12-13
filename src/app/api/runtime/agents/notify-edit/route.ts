import { NextResponse, type NextRequest } from "next/server";

import { notifyAgentEditedBySlug } from "@/lib/api/agent-edit-guard";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/agents/notify-edit
 *
 * Runtime-only callback: `agent_update` succeeded, so tell the agent's owner if
 * the person who asked for it wasn't them. The chat twin of the notification
 * the UI edit routes fire — without it, "somebody else changed your agent"
 * would only be visible for edits made through the agent page, and the chat
 * path is the one an admin's assistant actually uses.
 *
 * The body names only the agent: what changed is read back from the agent's
 * version history (the save `agent_update` just made), the same as for the UI
 * routes.
 *
 * Best-effort by contract. The edit has already happened by the time this is
 * called, so every failure mode here — unknown slug, an owner who left, a
 * Supabase hiccup — answers 200 and drops the notification rather than handing
 * the runtime an error it would have to surface as a failed save.
 *
 * Auth: per-tenant gateway secret.
 * Body: { tenantId, actingUserId, slug }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    actingUserId?: unknown;
    slug?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const actingUserId = stringValue(body?.actingUserId);
  const slug = stringValue(body?.slug);

  if (!tenantId) {
    return NextResponse.json({ error: "tenantId is required" }, { status: 400, headers: NO_STORE });
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!actingUserId || !slug) {
    return NextResponse.json(
      { error: "actingUserId and slug are required" },
      { status: 400, headers: NO_STORE },
    );
  }

  // The id ends up in the owner's notification and its email, where a name is
  // looked up for it. Without this check it could be anyone's account id, in
  // any agent computer, and that person's name would be printed.
  const { data: member, error: memberError } = await supabaseAdmin()
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("user_id", actingUserId)
    .maybeSingle();
  if (memberError) {
    return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
  }
  if (!member) {
    return NextResponse.json(
      { error: "actingUserId is not a member of this agent computer" },
      { status: 400, headers: NO_STORE },
    );
  }

  await notifyAgentEditedBySlug({ tenantId, agentSlug: slug, actorUserId: actingUserId });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
