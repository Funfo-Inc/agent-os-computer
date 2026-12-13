import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { ownProjectRole } from "@/lib/api/project-visibility";
import { NO_STORE, type ProjectRole } from "@/lib/api/projects";
import { ensureDefaultTopic } from "@/lib/projects/topics";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskProjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/** How many of a Project's agents its card can name: it draws the first three
 * and lists these when you point at them. */
const LISTED_AGENTS = 8;

type ProjectSummary = TaskProjectRow & {
  /** People and agents together. */
  member_count: number;
  ticket_count: number;
  agent_count: number;
  /** The first agents added, at most `LISTED_AGENTS`. */
  agent_slugs: string[];
  /** The caller's own role. */
  role: ProjectRole;
  /** Created by the caller — clients group the list into My / Shared. */
  is_mine: boolean;
};

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  // Membership decides the list, exactly as it decides `GET /api/projects/:id`
  // (§5): the inner join admits only Projects the caller is personally a
  // member of, archived ones included (clients split on `archived_at`). The
  // grid, the sidebar and the command palette all read this one response.
  // The roster and the tasks are counted by the database, so a total never
  // depends on the REST row limit.
  const { data, error } = await supabaseAdmin()
    .from("task_projects")
    .select(`*,
      membership:project_members!inner(project_id, member_kind, user_id, role),
      people:project_members(count),
      agents:project_members(count),
      faces:project_members(agent_slug),
      tickets:task_tickets(count)`)
    .eq("tenant_id", tenant.tenantId)
    .eq("membership.tenant_id", tenant.tenantId)
    .eq("membership.member_kind", "user")
    .eq("membership.user_id", tenant.userId)
    .eq("people.tenant_id", tenant.tenantId)
    .eq("people.member_kind", "user")
    .eq("agents.tenant_id", tenant.tenantId)
    .eq("agents.member_kind", "agent")
    .eq("faces.tenant_id", tenant.tenantId)
    .eq("faces.member_kind", "agent")
    // Agents added together share a `created_at`; the slug keeps their order
    // the same from one load to the next.
    .order("created_at", { referencedTable: "faces", ascending: true })
    .order("agent_slug", { referencedTable: "faces", ascending: true })
    .limit(LISTED_AGENTS, { referencedTable: "faces" })
    .eq("tickets.tenant_id", tenant.tenantId)
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  const result = data.flatMap(({ membership, people, agents, faces, tickets, ...project }) => {
    // The query above already filters on the caller. This repeats the rule in
    // tested code, so losing that filter can't widen the list.
    const role = ownProjectRole(membership, tenant.userId);
    if (!role) return [];
    return [{
      ...project,
      member_count: people[0].count + agents[0].count,
      agent_count: agents[0].count,
      agent_slugs: faces.flatMap((face) => (face.agent_slug ? [face.agent_slug] : [])),
      ticket_count: tickets[0].count,
      role,
      is_mine: project.created_by === tenant.userId,
    }];
  }) satisfies ProjectSummary[];

  return NextResponse.json({ projects: result }, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json({ error: tenant.error }, { status: tenant.status, headers: NO_STORE });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const name = text(body.name, 80);
  if (!name) {
    return NextResponse.json({ error: "name is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: project, error } = await admin
    .from("task_projects")
    .insert({
      tenant_id: tenant.tenantId,
      name,
      description: text(body.description, 1_000),
      color: text(body.color, 32),
      icon: text(body.icon, 16),
      created_by: tenant.userId,
    })
    .select("*")
    .single();

  if (error || !project) {
    return NextResponse.json(
      { error: error?.message ?? "failed to create project" },
      { status: 500, headers: NO_STORE },
    );
  }

  // The creator is the first owner (§5) so they can manage members immediately.
  const { error: memberError } = await admin.from("project_members").insert({
    tenant_id: tenant.tenantId,
    project_id: project.id,
    member_kind: "user",
    user_id: tenant.userId,
    role: "owner",
  });
  if (memberError) {
    return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
  }

  // Every project gets its default topic row — the storage anchor of its
  // project channel (nothing displays the row itself). Best-effort: the
  // topics route re-creates it on read if this fails, so a hiccup here can't
  // block project creation.
  await ensureDefaultTopic(admin, tenant.tenantId, project.id, tenant.userId);

  const result = {
    ...(project as TaskProjectRow),
    member_count: 1,
    agent_count: 0,
    agent_slugs: [],
    role: "owner",
    ticket_count: 0,
    is_mine: true,
  } satisfies ProjectSummary;
  return NextResponse.json({ project: result }, { status: 201, headers: NO_STORE });
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : null;
}
