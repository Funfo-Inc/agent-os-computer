import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { syncProjectAgentMembers } from "@/lib/api/project-membership";
import { projectCapabilitiesForUser } from "@/lib/api/projects";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskProjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type TaskProjectResponse = TaskProjectRow & { ticket_count: number };

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const { projectId } = await params;
  const allowed = await authorizeManage(tenant, projectId);
  if (!allowed.ok) return allowed.response;

  const patch: Partial<TaskProjectRow> = {};
  if ("name" in body) {
    const name = text(body.name, 80);
    if (!name) {
      return NextResponse.json({ error: "name cannot be empty" }, { status: 400, headers: NO_STORE });
    }
    patch.name = name;
  }
  if ("description" in body) patch.description = textOrNull(body.description, 1_000);
  if ("color" in body) patch.color = textOrNull(body.color, 32);
  if ("icon" in body) patch.icon = textOrNull(body.icon, 16);
  const archiveToggled = "archived_at" in body || "archived" in body;
  if ("archived_at" in body) patch.archived_at = dateStringOrNull(body.archived_at);
  if ("archived" in body) {
    patch.archived_at = body.archived === true ? new Date().toISOString() : null;
  }

  const { data, error } = await supabaseAdmin()
    .from("task_projects")
    .update(patch)
    .eq("tenant_id", tenant.tenantId)
    .eq("id", projectId)
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "failed to update project" },
      { status: 500, headers: NO_STORE },
    );
  }

  if (archiveToggled) {
    // Preserve task associations, just like PATCH /api/projects/:id. Archive
    // must be reversible; only deletion detaches tickets.
    // Archiving revokes agent access to the Project (its Pages/Tables tools and
    // mounted paths leave the member agents on their next rebuild); restoring
    // re-grants it. The membership rows are untouched either way, so the round
    // trip is lossless. Same call on both transitions — the snapshot is
    // recomputed from the Project's current archived state.
    await syncProjectAgentMembers(tenant.tenantId, projectId);
  }

  const project = {
    ...(data as TaskProjectRow),
    ticket_count: await countProjectTickets(tenant.tenantId, projectId),
  } satisfies TaskProjectResponse;
  return NextResponse.json({ project }, { headers: NO_STORE });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { projectId } = await params;
  const allowed = await authorizeManage(tenant, projectId);
  if (!allowed.ok) return allowed.response;

  const { error } = await supabaseAdmin()
    .from("task_projects")
    .delete()
    .eq("tenant_id", tenant.tenantId)
    .eq("id", projectId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

/**
 * Renaming, archiving, and deleting a Project are Project-owner actions — the
 * same bar `PATCH|DELETE /api/projects/:id` enforces
 * (docs/architecture/projects.md §5). These routes used to check only that the
 * Project existed in the tenant, which let any workspace member rename or
 * delete a Project nobody had added them to.
 *
 * A caller who cannot even read the Project gets the same "project not found"
 * a non-existent id gets, so the response never confirms one exists.
 */
async function authorizeManage(
  tenant: { tenantId: string; userId: string; role: "owner" | "admin" | "member" },
  projectId: string,
): Promise<{ ok: true } | { ok: false; response: NextResponse }> {
  let capabilities;
  try {
    capabilities = await projectCapabilitiesForUser({
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      projectId,
    });
  } catch (err) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: (err as Error).message },
        { status: 500, headers: NO_STORE },
      ),
    };
  }
  if (!capabilities || !capabilities.canRead) {
    return {
      ok: false,
      response: NextResponse.json({ error: "project not found" }, { status: 404, headers: NO_STORE }),
    };
  }
  if (!capabilities.canManage) {
    return {
      ok: false,
      response: NextResponse.json({ error: "insufficient role" }, { status: 403, headers: NO_STORE }),
    };
  }
  return { ok: true };
}

async function countProjectTickets(tenantId: string, projectId: string): Promise<number> {
  const { count } = await supabaseAdmin()
    .from("task_tickets")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId);
  return count ?? 0;
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : null;
}

function textOrNull(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : null;
}

function dateStringOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
