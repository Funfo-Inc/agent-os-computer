import { NextResponse, type NextRequest } from "next/server";

import { authorizeRuntimeActingUser } from "@/lib/api/runtime-agent-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/runtime/workspace/security-report
 *
 * Runtime-only callback: the control-plane half of the admin-only
 * `security_report` tool (docs/plans/admin-agent-ops-redesign.md). Read-only
 * posture checks over data that exists only here — agent visibility ×
 * tool-risk, MCP connection state, membership. The runtime half (missing
 * credentials, workspace-file secret scan) lives in the runtime's
 * `/admin/ops/security-report`.
 *
 * Authorization mirrors the human Audit/Settings pages this report parallels:
 * gateway secret proves the calling runtime, and the ACTING USER must hold
 * the workspace owner/admin role — a member chatting with an agent that
 * somehow carries the tool gets a 403, not a report.
 */

/**
 * Tools whose effects leave the workspace (outbound messages, public posts,
 * external writes) or reconfigure the fleet — on a workspace-PUBLIC agent any
 * member can fire them, which is what makes the combination worth flagging.
 * The outward set mirrors the runtime's ASSESSMENT_GUARDED_TOOL_IDS; the
 * admin set is the fleet-reconfiguration surface.
 */
const OUTWARD_TOOL_IDS = new Set([
  "send_email",
  "line_notify",
  "line_push",
  "line_rich_menu",
  "freee_receipt_upload",
  "gbp_reply_review",
  "gbp_post",
  "gbp_update_listing",
  "gbp_add_photo",
  "gbp_delete",
]);
// skill_upsert is deliberately absent: it joined the baseline every agent
// carries (DEFAULT_AGENT_BASE_TOOLS), so flagging it on public agents would
// flag the whole fleet. Skill writes stay versioned/rollbackable via
// skill_history, which bounds the blast radius the flag existed for.
const ADMIN_SURFACE_TOOL_IDS = new Set([
  "agent_create",
  "agent_update",
  "agent_share",
]);

function riskTools(toolNames: readonly string[]): { outward: string[]; adminSurface: string[] } {
  const outward: string[] = [];
  const adminSurface: string[] = [];
  for (const id of toolNames) {
    if (OUTWARD_TOOL_IDS.has(id) || id.startsWith("browser_")) outward.push(id);
    if (ADMIN_SURFACE_TOOL_IDS.has(id)) adminSurface.push(id);
  }
  return { outward, adminSurface };
}

const INVITATION_STALE_DAYS = 14;

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { actor } = authorized;
  if (actor.tenantRole !== "owner" && actor.tenantRole !== "admin") {
    return NextResponse.json(
      { error: "security_report is available to agent computer owners/admins only" },
      { status: 403, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  const [agentsRes, mcpRes, membersRes, invitationsRes] = await Promise.all([
    admin
      .from("agents")
      .select("slug, name, run_visibility, status, tool_names")
      .eq("tenant_id", actor.tenantId),
    admin
      .from("agent_mcp_servers")
      .select("id, name, lane, oauth_status, oauth_error, agent_id")
      .eq("tenant_id", actor.tenantId),
    admin.from("tenant_members").select("user_id, role").eq("tenant_id", actor.tenantId),
    admin
      .from("tenant_invitations")
      .select("email, role, status, created_at, expires_at")
      .eq("tenant_id", actor.tenantId)
      .eq("status", "pending"),
  ]);
  const firstError = agentsRes.error ?? mcpRes.error ?? membersRes.error ?? invitationsRes.error;
  if (firstError) {
    return NextResponse.json({ error: firstError.message }, { status: 500, headers: NO_STORE });
  }

  // 1. Workspace-public agents carrying outward-acting or fleet-admin tools.
  const visibilityRisks = (agentsRes.data ?? [])
    .filter((agent) => agent.run_visibility === "public" && agent.status !== "archived")
    .flatMap((agent) => {
      const { outward, adminSurface } = riskTools(agent.tool_names ?? []);
      if (outward.length === 0 && adminSurface.length === 0) return [];
      return [
        {
          slug: agent.slug,
          name: agent.name,
          outwardTools: outward,
          adminSurfaceTools: adminSurface,
          note: "Workspace-public: every member can run this agent, and with it these tools. If that is not intended, set run_visibility to 'private' or share it with specific members instead.",
        },
      ];
    });

  // 2. MCP connections that are not currently usable.
  const pendingConnections = (mcpRes.data ?? [])
    .filter((row) => row.oauth_status != null && row.oauth_status !== "connected")
    .map((row) => ({
      name: row.name,
      lane: row.lane,
      status: row.oauth_status,
      error: row.oauth_error,
    }));

  // 3. Membership posture.
  const members = membersRes.data ?? [];
  const now = Date.now();
  const staleCutoff = now - INVITATION_STALE_DAYS * 86_400_000;
  const invitations = (invitationsRes.data ?? []).map((inv) => ({
    email: inv.email,
    role: inv.role,
    createdAt: inv.created_at,
    expiresAt: inv.expires_at,
    stale: Date.parse(inv.created_at) < staleCutoff,
    expired: Date.parse(inv.expires_at) < now,
  }));

  return NextResponse.json(
    {
      visibilityRisks,
      pendingConnections,
      membership: {
        total: members.length,
        owners: members.filter((m) => m.role === "owner").length,
        admins: members.filter((m) => m.role === "admin").length,
        pendingInvitations: invitations,
      },
    },
    { headers: NO_STORE },
  );
}
