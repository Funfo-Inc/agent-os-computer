import { NextResponse, type NextRequest } from "next/server";

import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { canRunAgent, type TenantRole } from "@/lib/agents/run-access";
import { resolveMemberLabels } from "@/lib/drive/member-labels";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 15;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Chat apps whose turns act as the member who connected them. */
const MEMBER_PLATFORMS = new Set(["wechat"]);

/**
 * POST /api/runtime/channel-member
 *
 * Runtime → control plane: "which Agent OS member does a turn on this agent's
 * chat-app connection act as?" Only WeChat answers today. Its connection reaches
 * exactly one person, the WeChat account that scanned the QR code, and the member
 * who started that connection is stamped on it (`connectedByUserId`, the
 * channels route). The runtime puts the member on each WeChat turn, so the
 * member-only tools (`agent_run`, `task_manage`, the Project tools, …) work
 * there as they do in web chat (docs/integrations/channels.md).
 *
 * Nothing proves the scanner is that member: the connect card asks them to scan
 * with their own WeChat. A member who left the agent computer, or lost run access
 * to the agent, gets no member, and the turn falls back to the web-app-only tools.
 *
 * Auth: bearer + X-Mastra-Auth = the runtime gateway secret.
 *
 * Body: { tenantId, agentSlug, platform }
 * Response: { member: { userId, email } | null }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    tenantId?: unknown;
    agentSlug?: unknown;
    platform?: unknown;
  } | null;

  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  const platform = stringValue(body?.platform);
  if (!tenantId || !agentSlug || !platform) {
    return NextResponse.json(
      { error: "tenantId, agentSlug and platform are required" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (!MEMBER_PLATFORMS.has(platform)) return noMember();

  const admin = supabaseAdmin();
  const { data: connection, error } = await admin
    .from("channel_connections")
    .select("status, metadata")
    .eq("tenant_id", tenantId)
    .eq("agent_slug", agentSlug)
    .eq("platform", platform)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!connection || connection.status !== "active") return noMember();
  const userId = metadataString(connection.metadata, "connectedByUserId");
  if (!userId) return noMember();

  // Still a member of this agent computer, and still allowed to run the agent.
  const { data: membership } = await admin
    .from("tenant_members")
    .select("role")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!membership) return noMember();
  const { data: agent } = await admin
    .from("agents")
    .select("id, run_visibility, owner_user_id, status")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();
  if (!agent || agent.status === "deleted") return noMember();
  const allowed = await canRunAgent({
    agentId: agent.id,
    runVisibility: agent.run_visibility,
    ownerUserId: agent.owner_user_id,
    userId,
    tenantId,
    callerRole: membership.role as TenantRole,
  });
  if (!allowed) return noMember();

  const labels = await resolveMemberLabels(admin, [userId]);
  return NextResponse.json(
    { member: { userId, email: labels[userId]?.email ?? null } },
    { headers: NO_STORE },
  );
}

function noMember() {
  return NextResponse.json({ member: null }, { headers: NO_STORE });
}

function metadataString(metadata: unknown, key: string): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  return stringValue((metadata as Record<string, unknown>)[key]);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
