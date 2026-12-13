import { NextResponse, type NextRequest } from "next/server";

import { projectUpdatePatch } from "@/lib/api/project-update-patch";
import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeProjectAccess, runtimeProjectError } from "@/lib/api/runtime-agent-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskProjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/projects/update
 *
 * Runtime-only callback behind `project_manage` with `action: "update"`
 * (runtime 0.299.0): change a Project's name, description, or icon. The same
 * fields and limits as the Settings page's General section (`PATCH
 * /api/projects/:id`), under the same `manage` rule: the person the agent is
 * helping must own the Project. An agent cannot change a Project its
 * operator could not change in the UI.
 *
 * Only the fields sent change, and a blank one is refused
 * (`projectUpdatePatch`). Archiving and deleting are not here on purpose —
 * they stay in Settings.
 *
 * Nothing is pushed to the agent computer: its membership mirror carries
 * Project ids, not names, so a rename needs no sync (the Settings rename
 * doesn't push one either).
 *
 * Body: { tenantId, actingUserId, agentSlug, projectId, name?, description?, icon? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeProjectAccess(request, body, "manage");
  if (!authorized.ok) return authorized.response;
  const { tenantId } = authorized.actor;
  const { projectId } = authorized;

  const parsed = projectUpdatePatch(body);
  if (!parsed.ok) return runtimeProjectError(parsed.error, 400);

  const { data, error } = await supabaseAdmin()
    .from("task_projects")
    .update(parsed.patch)
    .eq("tenant_id", tenantId)
    .eq("id", projectId)
    .select("id, name, description, icon")
    .single<Pick<TaskProjectRow, "id" | "name" | "description" | "icon">>();
  if (error || !data) {
    return runtimeProjectError(error?.message ?? "failed to update project", 500);
  }

  return NextResponse.json(
    {
      project: {
        id: data.id,
        name: data.name,
        description: data.description ?? null,
        icon: data.icon ?? null,
      },
    },
    { headers: NO_STORE },
  );
}
