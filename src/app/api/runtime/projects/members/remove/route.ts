import { NextResponse, type NextRequest } from "next/server";

import { syncAgentProjectMembership } from "@/lib/api/project-membership";
import { NO_STORE } from "@/lib/api/projects";
import {
  authorizeRuntimeProjectAccess,
  runtimeProjectError,
  stringValue,
} from "@/lib/api/runtime-agent-auth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/projects/members/remove
 *
 * Runtime-only callback behind the `project_member_remove` agent tool. Same
 * `manage` gate as adding.
 *
 * One guard the UI's members table does not need: **the last human owner cannot
 * be removed.** A Project with no owner is only reachable by workspace
 * owners/admins, and an agent asked to "clean up the members" would otherwise
 * happily strand it. Removing an owner is fine as long as another remains —
 * promote someone first, then remove.
 *
 * Body: { tenantId, actingUserId, agentSlug, projectId, user_ids?, agent_slugs? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeProjectAccess(request, body, "manage");
  if (!authorized.ok) return authorized.response;
  const { tenantId } = authorized.actor;
  const { projectId } = authorized;

  const userIds = stringList(body?.user_ids);
  const agentSlugs = stringList(body?.agent_slugs);
  if (userIds.length === 0 && agentSlugs.length === 0) {
    return runtimeProjectError("pass at least one user_id or agent_slug", 400);
  }

  const admin = supabaseAdmin();
  const { data: current, error: currentError } = await admin
    .from("project_members")
    .select("id, member_kind, user_id, agent_slug, role")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId);
  if (currentError) return runtimeProjectError(currentError.message, 500);

  const rows = current ?? [];
  const userOwners = rows.filter((r) => r.member_kind === "user" && r.role === "owner");
  const removedUserOwners = userOwners.filter((r) => userIds.includes(r.user_id as string));
  if (removedUserOwners.length > 0 && removedUserOwners.length >= userOwners.length) {
    return runtimeProjectError(
      "that would leave the Project with no owner — give someone else the owner role first, then remove this one",
      409,
    );
  }

  const removedUsers: string[] = [];
  const removedAgents: string[] = [];
  const deleteIds: string[] = [];
  for (const row of rows) {
    if (row.member_kind === "user" && userIds.includes(row.user_id as string)) {
      deleteIds.push(row.id as string);
      removedUsers.push(row.user_id as string);
    }
    if (row.member_kind === "agent" && agentSlugs.includes(row.agent_slug as string)) {
      deleteIds.push(row.id as string);
      removedAgents.push(row.agent_slug as string);
    }
  }

  if (deleteIds.length > 0) {
    const { error } = await admin.from("project_members").delete().in("id", deleteIds);
    if (error) return runtimeProjectError(error.message, 500);
  }

  // Push even for slugs that were not members: an empty snapshot is the correct
  // state for them, and re-pushing is idempotent.
  if (agentSlugs.length > 0) await syncAgentProjectMembership(tenantId, agentSlugs);

  return NextResponse.json(
    { ok: true, removed: [...removedUsers, ...removedAgents] },
    { headers: NO_STORE },
  );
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
