import { NextResponse, type NextRequest } from "next/server";

import { syncAgentProjectMembership } from "@/lib/api/project-membership";
import { NO_STORE, type ProjectRole } from "@/lib/api/projects";
import {
  authorizeRuntimeProjectAccess,
  runtimeProjectError,
  stringValue,
} from "@/lib/api/runtime-agent-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const ROLES = new Set<ProjectRole>(["viewer", "contributor", "owner"]);

type ProjectMemberInsert = {
  tenant_id: string;
  project_id: string;
  member_kind: "user" | "agent";
  user_id?: string;
  agent_slug?: string;
  role: ProjectRole;
};

/**
 * POST /api/runtime/projects/members/add
 *
 * Runtime-only callback behind the `project_member_add` agent tool: add people
 * and agents to a Project, or change the role of members already on it. The
 * `manage` requirement means the person the agent is helping must be a Project
 * owner — an agent cannot widen access beyond what its operator could grant
 * through the UI.
 *
 * Add-or-update, mirroring the UI route: the (project, kind, key) identity is
 * unique, so re-adding an existing member just changes their role.
 *
 * Body: { tenantId, actingUserId, agentSlug, projectId, role, user_ids?, agent_slugs? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeProjectAccess(request, body, "manage");
  if (!authorized.ok) return authorized.response;
  const { tenantId } = authorized.actor;
  const { projectId } = authorized;

  const role = stringValue(body?.role) as ProjectRole | null;
  if (!role || !ROLES.has(role)) {
    return runtimeProjectError("role must be viewer, contributor, or owner", 400);
  }

  const userIds = stringList(body?.user_ids);
  const agentSlugs = stringList(body?.agent_slugs);
  if (userIds.length === 0 && agentSlugs.length === 0) {
    return runtimeProjectError("pass at least one user_id or agent_slug", 400);
  }

  const admin = supabaseAdmin();

  // An archived Project grants nothing: agent membership is filtered out of the
  // runtime snapshot while it stays archived, so adding someone would look like
  // it worked and quietly do nothing. Refuse and say why.
  const { data: project, error: projectError } = await admin
    .from("task_projects")
    .select("archived_at")
    .eq("tenant_id", tenantId)
    .eq("id", projectId)
    .maybeSingle<{ archived_at: string | null }>();
  if (projectError) return runtimeProjectError(projectError.message, 500);
  if (project?.archived_at) {
    return runtimeProjectError(
      "this Project is archived — restore it before changing who works on it",
      400,
    );
  }

  // Users must already belong to the workspace — a Project membership is not a
  // way to pull an outsider in.
  if (userIds.length > 0) {
    const { data: tenantMembers, error } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .in("user_id", userIds);
    if (error) return runtimeProjectError(error.message, 500);
    const known = new Set((tenantMembers ?? []).map((m) => m.user_id as string));
    const unknown = userIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      return runtimeProjectError(
        `not members of this agent computer: ${unknown.join(", ")}. Use member_list to get valid user_ids.`,
        400,
      );
    }
  }

  const { data: existing, error: existingError } = await admin
    .from("project_members")
    .select("id, member_kind, user_id, agent_slug")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId);
  if (existingError) return runtimeProjectError(existingError.message, 500);

  const existingUsers = new Map<string, string>();
  const existingAgents = new Map<string, string>();
  for (const row of existing ?? []) {
    if (row.member_kind === "user" && row.user_id) existingUsers.set(row.user_id, row.id as string);
    if (row.member_kind === "agent" && row.agent_slug) {
      existingAgents.set(row.agent_slug, row.id as string);
    }
  }

  const updateIds: string[] = [];
  const inserts: ProjectMemberInsert[] = [];
  const added: string[] = [];
  const updated: string[] = [];

  for (const userId of userIds) {
    const found = existingUsers.get(userId);
    if (found) {
      updateIds.push(found);
      updated.push(userId);
    } else {
      inserts.push({
        tenant_id: tenantId,
        project_id: projectId,
        member_kind: "user",
        user_id: userId,
        role,
      });
      added.push(userId);
    }
  }
  for (const slug of agentSlugs) {
    const found = existingAgents.get(slug);
    if (found) {
      updateIds.push(found);
      updated.push(slug);
    } else {
      inserts.push({
        tenant_id: tenantId,
        project_id: projectId,
        member_kind: "agent",
        agent_slug: slug,
        role,
      });
      added.push(slug);
    }
  }

  if (updateIds.length > 0) {
    const { error } = await admin.from("project_members").update({ role }).in("id", updateIds);
    if (error) return runtimeProjectError(error.message, 500);
  }
  if (inserts.length > 0) {
    const { error } = await admin.from("project_members").insert(inserts);
    if (error) return runtimeProjectError(error.message, 500);
  }

  // Refresh the mirror for every agent whose role may have moved, so their
  // Project tools and file mounts match the new state on the next turn.
  if (agentSlugs.length > 0) await syncAgentProjectMembership(tenantId, agentSlugs);

  return NextResponse.json({ ok: true, role, added, updated }, { headers: NO_STORE });
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const text = stringValue(entry);
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}
