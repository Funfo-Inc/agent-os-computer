import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveProjectAccess } from "@/lib/api/projects";
import {
  syncAgentProjectMembership,
  syncProjectAgentMembers,
} from "@/lib/api/project-membership";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskProjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "read");
  if (!resolved.ok) return resolved.response;

  const { data, error } = await supabaseAdmin()
    .from("task_projects")
    .select("*")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("id", id)
    .single();
  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "project not found" }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json(
    { project: data, role: resolved.access.projectRole, can_write: resolved.access.canWrite, can_manage: resolved.access.canManage },
    { headers: NO_STORE },
  );
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "manage");
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const patch: Partial<TaskProjectRow> = {};
  if ("name" in body) {
    const name = text(body.name, 80);
    if (!name) return NextResponse.json({ error: "name cannot be empty" }, { status: 400, headers: NO_STORE });
    patch.name = name;
  }
  if ("description" in body) patch.description = text(body.description, 1_000);
  if ("color" in body) patch.color = text(body.color, 32);
  if ("icon" in body) patch.icon = text(body.icon, 16);
  const archiveToggled = "archived" in body;
  if (archiveToggled) patch.archived_at = body.archived === true ? new Date().toISOString() : null;

  const { data, error } = await supabaseAdmin()
    .from("task_projects")
    .update(patch)
    .eq("tenant_id", resolved.access.tenantId)
    .eq("id", id)
    .select("*")
    .single();
  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? "failed to update project" }, { status: 500, headers: NO_STORE });
  }

  if (archiveToggled) {
    // Keep task associations intact so restoring recovers the same project.
    // Only deletion detaches tickets through the foreign key's ON DELETE rule.
    // Archiving revokes agent access: members lose this Project's Pages/Tables
    // tools and its mounted paths on their next rebuild. Restoring re-grants
    // them — the membership rows are untouched either way.
    await syncProjectAgentMembers(resolved.access.tenantId, id);
  }

  return NextResponse.json({ project: data }, { headers: NO_STORE });
}

/**
 * Delete a Project and every piece of it. Order matters:
 *
 *  1. Purge the runtime half first — the OKF bundle, the Tables DB, the index,
 *     the membership-mirror rows. The Supabase row survives a failure here, so
 *     the Project stays visible and the user can simply retry (the runtime
 *     route is idempotent). Deleting the row first would strand the content on
 *     the volume with nothing left pointing at it.
 *  2. Then delete the row. Members / comments / topics / publications cascade;
 *     tickets detach (`on delete set null`).
 *  3. Re-push the ex-member agents' membership snapshots so they lose the
 *     Project's tools and mounted paths this turn, not at some later rebuild.
 *     Captured BEFORE the row delete — the cascade wipes `project_members`.
 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const { id } = await params;
  const resolved = await resolveProjectAccess(id, "manage");
  if (!resolved.ok) return resolved.response;
  const { tenantId } = resolved.access;
  const admin = supabaseAdmin();

  const { data: memberRows } = await admin
    .from("project_members")
    .select("agent_slug")
    .eq("tenant_id", tenantId)
    .eq("project_id", id)
    .eq("member_kind", "agent");
  const agentSlugs = (memberRows ?? [])
    .map((row) => row.agent_slug)
    .filter((slug): slug is string => typeof slug === "string" && slug.length > 0);

  try {
    const { response } = await tenantRuntimeFetch(tenantId, `/v1/projects/${id}`, {
      method: "DELETE",
      passive: false,
    });
    if (response.status === 404) {
      // A runtime image predating the delete route. Refusing beats proceeding:
      // deleting the row anyway would orphan the content this feature exists
      // to remove. The fleet auto-update closes this window on its own.
      return NextResponse.json(
        { error: "agent computer update pending — try again in a few minutes" },
        { status: 503, headers: NO_STORE },
      );
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      return NextResponse.json(
        { error: text || `runtime delete failed (${response.status})` },
        { status: 502, headers: NO_STORE },
      );
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "runtime request failed" },
      { status: 502, headers: NO_STORE },
    );
  }

  const { error } = await admin
    .from("task_projects")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });

  if (agentSlugs.length > 0) await syncAgentProjectMembership(tenantId, agentSlugs);
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : null;
}
