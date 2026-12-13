import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeActingUser } from "@/lib/api/runtime-agent-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskProjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/projects/list
 *
 * Runtime-only callback behind the `project_list` agent tool: the Projects the
 * acting user can see, with their id, name, and both the user's and the calling
 * agent's role. This is the only way an agent can turn "the Marketing project"
 * into the id every other Project tool takes — `project_search` is scoped to the
 * agent's own memberships and never surfaces Project names.
 *
 * Visibility follows the UI: the acting user sees only the Projects they are
 * a member of, whatever their workspace role (§5). Archived Projects are
 * included and flagged, so a stale reference still resolves to a name.
 *
 * Body: { tenantId, actingUserId, agentSlug }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { tenantId, actingUserId, agentSlug } = authorized.actor;

  const admin = supabaseAdmin();
  const [{ data: projects, error }, { data: memberships, error: memberError }] = await Promise.all([
    admin
      .from("task_projects")
      .select("*")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: true }),
    admin
      .from("project_members")
      .select("project_id, member_kind, user_id, agent_slug, role")
      .eq("tenant_id", tenantId),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  if (memberError) {
    return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
  }

  const myRole = new Map<string, string>();
  const agentRole = new Map<string, string>();
  const memberCount = new Map<string, number>();
  for (const row of memberships ?? []) {
    const projectId = row.project_id as string;
    memberCount.set(projectId, (memberCount.get(projectId) ?? 0) + 1);
    if (row.member_kind === "user" && row.user_id === actingUserId) {
      myRole.set(projectId, row.role as string);
    }
    if (agentSlug && row.member_kind === "agent" && row.agent_slug === agentSlug) {
      agentRole.set(projectId, row.role as string);
    }
  }

  const visible = ((projects ?? []) as TaskProjectRow[])
    .filter((project) => myRole.has(project.id))
    .map((project) => ({
      id: project.id,
      name: project.name,
      description: project.description ?? null,
      archived: Boolean(project.archived_at),
      member_count: memberCount.get(project.id) ?? 0,
      my_role: myRole.get(project.id) ?? null,
      agent_role: agentRole.get(project.id) ?? null,
    }));

  return NextResponse.json({ projects: visible }, { headers: NO_STORE });
}
