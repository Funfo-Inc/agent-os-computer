import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeProjectAccess } from "@/lib/api/runtime-agent-auth";
import { agentSafeDisplayNames } from "@/lib/api/user-display-name";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/projects/members/list
 *
 * Runtime-only callback behind the `project_member_list` agent tool: who is on
 * a Project and with what role. `read` is enough — seeing the roster is the
 * same bar as seeing the content. Users are identified by user_id + display
 * name, never by email (see `agentSafeDisplayNames`).
 *
 * Body: { tenantId, actingUserId, agentSlug, projectId }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeProjectAccess(request, body, "read");
  if (!authorized.ok) return authorized.response;
  const { projectId } = authorized;

  const { data, error } = await supabaseAdmin()
    .from("project_members")
    .select("member_kind, user_id, agent_slug, role, created_at")
    .eq("tenant_id", authorized.actor.tenantId)
    .eq("project_id", projectId)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });

  const rows = data ?? [];
  const names = await agentSafeDisplayNames(rows.map((row) => row.user_id as string | null));

  const members = rows.map((row) => ({
    kind: row.member_kind as "user" | "agent",
    user_id: (row.user_id as string | null) ?? null,
    agent_slug: (row.agent_slug as string | null) ?? null,
    name:
      row.member_kind === "user"
        ? names.get(row.user_id as string) ?? null
        : (row.agent_slug as string | null) ?? null,
    role: row.role as string,
    added_at: (row.created_at as string | null) ?? null,
  }));

  return NextResponse.json({ project_id: projectId, members }, { headers: NO_STORE });
}
