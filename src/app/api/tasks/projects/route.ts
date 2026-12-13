import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { memberProjectIds, visibleProjects } from "@/lib/api/project-visibility";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskProjectRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type TaskProjectResponse = TaskProjectRow & { ticket_count: number };

export async function GET() {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const [
    { data: projectRows, error: projectsError },
    { data: ticketRows, error: ticketsError },
    { data: memberRows, error: membersError },
  ] = await Promise.all([
    admin
      .from("task_projects")
      .select("*")
      .eq("tenant_id", tenant.tenantId)
      .is("archived_at", null)
      .order("created_at", { ascending: true }),
    admin
      .from("task_tickets")
      .select("project_id")
      .eq("tenant_id", tenant.tenantId)
      .not("project_id", "is", null),
    admin
      .from("project_members")
      .select("project_id, member_kind, user_id")
      .eq("tenant_id", tenant.tenantId)
      .eq("member_kind", "user")
      .eq("user_id", tenant.userId),
  ]);

  if (projectsError || ticketsError || membersError) {
    return NextResponse.json(
      {
        error:
          projectsError?.message ??
          ticketsError?.message ??
          membersError?.message ??
          "failed to load projects",
      },
      { status: 500, headers: NO_STORE },
    );
  }

  const counts = new Map<string, number>();
  for (const ticket of (ticketRows ?? []) as { project_id: string | null }[]) {
    if (!ticket.project_id) continue;
    counts.set(ticket.project_id, (counts.get(ticket.project_id) ?? 0) + 1);
  }

  // Same membership scope as `GET /api/projects` (§5) — this list feeds the
  // board's project filter and the ticket detail's project picker, so leaving
  // it tenant-wide would disclose the names the Projects surface now hides.
  // Ticket *visibility* is unchanged (it's the board's rule, deliberately not
  // project-scoped): a ticket in a Project the caller can't see still shows, it
  // just renders without a project chip.
  const readable = visibleProjects((projectRows ?? []) as TaskProjectRow[], {
    memberProjectIds: memberProjectIds(memberRows ?? [], tenant.userId),
  });

  const projects = readable.map((project) => ({
    ...project,
    ticket_count: counts.get(project.id) ?? 0,
  })) satisfies TaskProjectResponse[];

  return NextResponse.json({ projects }, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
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

  const name = text(body.name, 80);
  if (!name) {
    return NextResponse.json({ error: "name is required" }, { status: 400, headers: NO_STORE });
  }

  const { data, error } = await supabaseAdmin()
    .from("task_projects")
    .insert({
      tenant_id: tenant.tenantId,
      name,
      description: textOrNull(body.description, 1_000),
      color: textOrNull(body.color, 32),
      icon: textOrNull(body.icon, 16),
      created_by: tenant.userId,
    })
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "failed to create project" },
      { status: 500, headers: NO_STORE },
    );
  }

  // The creator is the first owner, exactly as in `POST /api/projects` — a
  // Project with no membership rows is one nobody can reach now that the
  // listings scope by membership (§5), including the person who just made it.
  const { error: memberError } = await supabaseAdmin().from("project_members").insert({
    tenant_id: tenant.tenantId,
    project_id: (data as TaskProjectRow).id,
    member_kind: "user",
    user_id: tenant.userId,
    role: "owner",
  });
  if (memberError) {
    return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
  }

  const project = { ...(data as TaskProjectRow), ticket_count: 0 } satisfies TaskProjectResponse;
  return NextResponse.json({ project }, { status: 201, headers: NO_STORE });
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
