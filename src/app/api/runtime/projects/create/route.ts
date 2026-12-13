import { NextResponse, type NextRequest } from "next/server";

import { syncAgentProjectMembership } from "@/lib/api/project-membership";
import { NO_STORE } from "@/lib/api/projects";
import {
  authorizeRuntimeActingUser,
  runtimeProjectError,
  stringValue,
} from "@/lib/api/runtime-agent-auth";
import { scaffoldProjectIntro } from "@/lib/projects/intro-scaffold";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskProjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type ProjectMemberInsert = {
  tenant_id: string;
  project_id: string;
  member_kind: "user" | "agent";
  user_id?: string;
  agent_slug?: string;
  role: "viewer" | "contributor" | "owner";
};

/**
 * POST /api/runtime/projects/create
 *
 * Runtime-only callback behind the `project_manage` agent tool's `create`
 * action (`project_create` before runtime 0.299.0). Projects live
 * in Supabase (docs/architecture/projects.md §7.1), so creation cannot happen
 * on the runtime — this is the same insert `POST /api/projects` performs for
 * the UI, with two differences:
 *
 *  - the acting user arrives in the body (gateway-secret authenticated) rather
 *    than from a session cookie; and
 *  - the **calling agent is seeded as an owner** alongside the acting user, so
 *    the agent that created a Project can write Pages/Tables into it and manage
 *    its members without a second trip through the UI. The membership push at
 *    the end is what makes those tools appear — on the agent's next turn; and
 *  - the **Overview's intro page is written** here, from the agent's own
 *    `intro` when it sent one, because the creating agent cannot write it in
 *    the turn that created the Project (see below).
 *
 * Body: { tenantId, actingUserId, agentSlug, name, description?, icon?, color?, intro? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { tenantId, actingUserId, agentSlug } = authorized.actor;

  const name = trimmed(body?.name, 80);
  if (!name) return runtimeProjectError("name is required", 400);

  const admin = supabaseAdmin();
  const { data: project, error } = await admin
    .from("task_projects")
    .insert({
      tenant_id: tenantId,
      name,
      description: trimmed(body?.description, 1_000),
      color: trimmed(body?.color, 32),
      icon: trimmed(body?.icon, 16),
      created_by: actingUserId,
    })
    .select("*")
    .single();
  if (error || !project) {
    return runtimeProjectError(error?.message ?? "failed to create project", 500);
  }

  const projectId = (project as TaskProjectRow).id;
  const members: ProjectMemberInsert[] = [
    {
      tenant_id: tenantId,
      project_id: projectId,
      member_kind: "user",
      user_id: actingUserId,
      role: "owner",
    },
  ];
  if (agentSlug) {
    members.push({
      tenant_id: tenantId,
      project_id: projectId,
      member_kind: "agent",
      agent_slug: agentSlug,
      role: "owner",
    });
  }

  const { error: memberError } = await admin.from("project_members").insert(members);
  if (memberError) {
    // The Project row exists but has no members — nobody (not even its creator)
    // could reach it. Roll it back so the agent can retry cleanly.
    await admin.from("task_projects").delete().eq("id", projectId).eq("tenant_id", tenantId);
    return runtimeProjectError(memberError.message, 500);
  }

  // The Overview tab renders `pages/intro.md` and nothing else creates it. The
  // creating agent cannot: its tool set was fixed when its turn started, the
  // Project's tools only attach on the rebuild below (for its NEXT turn), and
  // nothing guarantees that turn happens — the operator usually opens the new
  // Project in the UI instead. So write the intro here: the agent's own
  // `intro` (the tool asks for it in the same call), or — when the call came
  // without one — the name-and-description seed the Overview's "Write the
  // intro" button makes, for the agent to replace once its tools arrive. Goes
  // before the membership push so the agent's projects/<id> mount
  // materializes onto a bundle that already exists. Best-effort: a Project
  // without an intro beats a failed creation.
  const intro = await scaffoldProjectIntro(
    {
      tenantId,
      projectId,
      name: (project as TaskProjectRow).name,
      description: (project as TaskProjectRow).description ?? null,
      intro: trimmed(body?.intro, 50_000),
      actor: agentSlug ?? actingUserId,
      actorKind: agentSlug ? "agent" : "user",
    },
    tenantRuntimeFetch,
  );
  if (intro.status === "failed") {
    console.warn(
      `[runtime/projects/create] intro scaffold skipped for ${projectId}: ${intro.reason}`,
    );
  }

  // Push the new membership to the runtime mirror. This rebuilds the agent, so
  // its Project tools (and the projects/<id> mount) are there on its next turn;
  // the in-flight turn keeps the tool set it started with.
  if (agentSlug) await syncAgentProjectMembership(tenantId, [agentSlug]);

  return NextResponse.json(
    {
      project: {
        id: projectId,
        name: (project as TaskProjectRow).name,
        description: (project as TaskProjectRow).description ?? null,
        icon: (project as TaskProjectRow).icon ?? null,
      },
      agent_role: agentSlug ? "owner" : null,
      // Where the intro landed (null when the write failed), so the tool can
      // tell the agent whether the Project opened with its intro.
      intro_page: intro.status === "failed" ? null : intro.path,
    },
    { status: 201, headers: NO_STORE },
  );
}

function trimmed(value: unknown, max: number): string | null {
  const text = stringValue(value);
  return text ? text.slice(0, max) : null;
}
