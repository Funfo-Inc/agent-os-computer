import { NextResponse, type NextRequest } from "next/server";

import { canRunAgentById } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { resolveReadAccess } from "@/lib/drive/folder-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import { nextCronOccurrence, parseTaskCron } from "@/lib/tasks/cron";
import { notifyTaskMention } from "@/lib/tasks/notifications";
import { normalizeTaskStatus } from "@/lib/tasks/status";
import type {
  AgentRow,
  TaskCommentRow,
  TaskTicketAssigneeRow,
  TaskTicketAssigneeType,
  TaskTicketPriority,
  TaskTicketRow,
  TaskTicketRunStatus,
  TaskTicketTriggerKind,
} from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const PRIORITIES: TaskTicketPriority[] = ["low", "medium", "high", "urgent"];

export type TaskBoardTicket = TaskTicketRow & {
  assignee_agent: Pick<AgentRow, "id" | "slug" | "name" | "model"> | null;
  assignees: TaskBoardAssignee[];
  comment_count: number;
};

export type TaskBoardAssignee = {
  assignee_type: TaskTicketAssigneeType;
  user_id: string | null;
  agent_id: string | null;
  agent: Pick<AgentRow, "id" | "slug" | "name" | "model"> | null;
};

type TicketWithAgent = TaskTicketRow & {
  assignee_agent?: Pick<AgentRow, "id" | "slug" | "name" | "model"> | null;
};

type TicketAssigneeWithAgent = TaskTicketAssigneeRow & {
  agent?: Pick<AgentRow, "id" | "slug" | "name" | "model"> | null;
};

type AssigneeTarget = {
  type: TaskTicketAssigneeType;
  id: string;
};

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
    { data: rows, error },
    { data: comments, error: commentError },
    { data: assigneeRows, error: assigneeError },
  ] = await Promise.all([
    admin
      .from("task_tickets")
      .select(
        "*, assignee_agent:agents!task_tickets_assignee_agent_id_fkey(id, slug, name, model)",
      )
      .eq("tenant_id", tenant.tenantId)
      .order("updated_at", { ascending: false }),
    admin.from("task_comments").select("ticket_id").eq("tenant_id", tenant.tenantId),
    admin
      .from("task_ticket_assignees")
      .select(
        "*, agent:agents!task_ticket_assignees_agent_id_fkey(id, slug, name, model)",
      )
      .eq("tenant_id", tenant.tenantId)
      .order("created_at", { ascending: true }),
  ]);

  if (error || commentError || assigneeError) {
    return NextResponse.json(
      {
        error:
          error?.message ??
          commentError?.message ??
          assigneeError?.message ??
          "failed to load tasks",
      },
      { status: 500, headers: NO_STORE },
    );
  }

  const counts = new Map<string, number>();
  for (const comment of (comments ?? []) as Pick<TaskCommentRow, "ticket_id">[]) {
    counts.set(comment.ticket_id, (counts.get(comment.ticket_id) ?? 0) + 1);
  }

  const assigneesByTicket = new Map<string, TaskBoardAssignee[]>();
  for (const assignee of (assigneeRows ?? []) as TicketAssigneeWithAgent[]) {
    const list = assigneesByTicket.get(assignee.ticket_id) ?? [];
    list.push({
      assignee_type: assignee.assignee_type,
      user_id: assignee.user_id,
      agent_id: assignee.agent_id,
      agent: assignee.agent ?? null,
    });
    assigneesByTicket.set(assignee.ticket_id, list);
  }

  const tickets = ((rows ?? []) as TicketWithAgent[]).map((row) => ({
    ...row,
    assignee_agent: row.assignee_agent ?? null,
    assignees: assigneesByTicket.get(row.id) ?? legacyAssignees(row),
    comment_count: counts.get(row.id) ?? 0,
  })) satisfies TaskBoardTicket[];

  const assignedTicketIds = new Set(
    ((assigneeRows ?? []) as TicketAssigneeWithAgent[])
      .filter((assignee) => assignee.assignee_type === "user" && assignee.user_id === tenant.userId)
      .map((assignee) => assignee.ticket_id),
  );
  const visibleTickets = tickets.filter(
    (ticket) =>
      ticket.created_by === tenant.userId ||
      ticket.assignee_user_id === tenant.userId ||
      assignedTicketIds.has(ticket.id),
  );

  return NextResponse.json({ tickets: visibleTickets }, { headers: NO_STORE });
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

  const title = text(body.title, 160);
  if (!title) {
    return NextResponse.json({ error: "title is required" }, { status: 400, headers: NO_STORE });
  }

  // `project_id` is not read: a task no longer belongs to a Project
  // (docs/tasks.md). A page that still sends it creates a plain task.

  const requestedAssignees = parseAssignees(body.assignees);
  const legacyAssigneeType = enumValue<TaskTicketAssigneeType>(body.assignee_type, ["user", "agent"], "user");
  const legacyAgentId = uuidOrNull(body.assignee_agent_id);
  const legacyUserId = uuidOrNull(body.assignee_user_id) ?? tenant.userId;
  const assigneeTargets =
    requestedAssignees.length > 0
      ? requestedAssignees
      : legacyAssigneeType === "agent" && legacyAgentId
        ? [{ type: "agent" as const, id: legacyAgentId }]
        : [{ type: "user" as const, id: legacyUserId }];

  const validation = await validateAssignees(tenant.tenantId, assigneeTargets);
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.error },
      { status: validation.status, headers: NO_STORE },
    );
  }

  // Per-user run access: assigning a ticket to an agent schedules a run of it
  // (the cron dispatcher later executes pending agent tickets), so the creator
  // must be allowed to run every agent they assign — otherwise a member could
  // run a private agent indirectly through a task.
  for (const assignee of assigneeTargets) {
    if (assignee.type !== "agent") continue;
    const allowed = await canRunAgentById(tenant.tenantId, assignee.id, tenant.userId, tenant.role);
    if (!allowed) {
      return NextResponse.json(
        { error: "you don't have access to assign work to this agent" },
        { status: 403, headers: NO_STORE },
      );
    }
  }

  const primaryAgentId = assigneeTargets.find((assignee) => assignee.type === "agent")?.id ?? null;
  const primaryUserId = assigneeTargets.find((assignee) => assignee.type === "user")?.id ?? null;
  const assigneeType: TaskTicketAssigneeType = primaryAgentId ? "agent" : "user";
  const assigneeAgentId = primaryAgentId;
  if (assigneeType === "agent" && !assigneeAgentId) {
    return NextResponse.json(
      { error: "assignee_agent_id is required for agent tickets" },
      { status: 400, headers: NO_STORE },
    );
  }

  const assigneeUserId = assigneeType === "user" ? primaryUserId : null;

  const requestedStartAt = dateStringOrNull(body.start_at);
  const cron = "cron" in body ? parseTaskCron(body.cron) : null;
  // When a cron is set without an explicit start_at, the first run is
  // the next cron occurrence so the scheduler picks it up naturally.
  const startAt =
    requestedStartAt ?? (cron ? nextCronOccurrence(cron) : null);

  const triggerKind = enumValue<TaskTicketTriggerKind>(
    body.trigger_kind,
    ["schedule", "drive_watch"],
    "schedule",
  );
  let watchFolderId: string | null = null;
  let watchLastSeenAt: string | null = null;
  if (triggerKind === "drive_watch") {
    if (assigneeType !== "agent" || !assigneeAgentId) {
      return NextResponse.json(
        { error: "drive_watch tickets must be assigned to an agent" },
        { status: 400, headers: NO_STORE },
      );
    }
    const folderId = uuidOrNull(body.watch_folder_id);
    if (!folderId) {
      return NextResponse.json(
        { error: "watch_folder_id is required for drive_watch tickets" },
        { status: 400, headers: NO_STORE },
      );
    }
    const folderAccess = await resolveReadAccess(supabaseAdmin(), {
      tenantId: tenant.tenantId,
      userId: tenant.userId,
      objectId: folderId,
    });
    if (!folderAccess.ok) {
      return NextResponse.json(
        { error: folderAccess.error },
        { status: folderAccess.status, headers: NO_STORE },
      );
    }
    const folder = folderAccess.access.object;
    if (folder.kind !== "folder" || folder.trashed_at !== null) {
      return NextResponse.json(
        { error: "watch_folder_id must reference one of your folders or a shared live folder" },
        { status: 400, headers: NO_STORE },
      );
    }
    watchFolderId = folder.id;
    watchLastSeenAt = new Date().toISOString();
  }

  // Status gates execution, so a ticket born with a trigger defaults to the
  // runnable column — a scheduled task created straight into `backlog` would
  // silently never fire.
  const willRun = triggerKind === "drive_watch" || (assigneeType === "agent" && startAt !== null);
  const insert = {
    tenant_id: tenant.tenantId,
    title,
    description: textOrNull(body.description, 10_000),
    status: normalizeTaskStatus(body.status) ?? (willRun ? "in_progress" : "backlog"),
    priority: enumValue<TaskTicketPriority>(body.priority, PRIORITIES, "medium"),
    assignee_type: assigneeType,
    assignee_user_id: assigneeUserId,
    assignee_agent_id: assigneeType === "agent" ? assigneeAgentId : null,
    created_by: tenant.userId,
    start_at: triggerKind === "drive_watch" ? null : startAt,
    cron: triggerKind === "drive_watch" ? null : cron,
    trigger_kind: triggerKind,
    watch_folder_id: watchFolderId,
    watch_last_seen_at: watchLastSeenAt,
    run_status:
      triggerKind === "drive_watch" || (assigneeType === "agent" && startAt)
        ? ("pending" as TaskTicketRunStatus)
        : null,
  };

  const { data, error } = await supabaseAdmin()
    .from("task_tickets")
    .insert(insert)
    .select("*")
    .single();
  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "failed to create task" },
      { status: 500, headers: NO_STORE },
    );
  }

  const rowsToInsert = assigneeTargets.map((assignee) => ({
    tenant_id: tenant.tenantId,
    ticket_id: data.id,
    assignee_type: assignee.type,
    user_id: assignee.type === "user" ? assignee.id : null,
    agent_id: assignee.type === "agent" ? assignee.id : null,
  }));
  const { error: assigneeInsertError } = await supabaseAdmin()
    .from("task_ticket_assignees")
    .insert(rowsToInsert);
  if (assigneeInsertError) {
    await supabaseAdmin()
      .from("task_tickets")
      .delete()
      .eq("tenant_id", tenant.tenantId)
      .eq("id", data.id);
    return NextResponse.json(
      { error: assigneeInsertError.message },
      { status: 500, headers: NO_STORE },
    );
  }

  await notifyTaskMention({
    admin: supabaseAdmin(),
    tenantId: tenant.tenantId,
    ticketId: data.id,
    ticketTitle: data.title,
    addedUserIds: assigneeTargets
      .filter((assignee) => assignee.type === "user")
      .map((assignee) => assignee.id),
    actorUserId: tenant.userId,
  });

  return NextResponse.json({ ticket: data as TaskTicketRow }, { status: 201, headers: NO_STORE });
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

function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && allowed.includes(value as T) ? (value as T) : fallback;
}

function uuidOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
}

function dateStringOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function parseAssignees(value: unknown): AssigneeTarget[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const assignees: AssigneeTarget[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const type = record.type === "agent" || record.assignee_type === "agent" ? "agent" : "user";
    const id = uuidOrNull(record.id ?? record.user_id ?? record.agent_id);
    if (!id) continue;
    const key = `${type}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    assignees.push({ type, id });
  }
  return assignees;
}

async function validateAssignees(
  tenantId: string,
  assignees: AssigneeTarget[],
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const userIds = [...new Set(assignees.filter((a) => a.type === "user").map((a) => a.id))];
  const agentIds = [...new Set(assignees.filter((a) => a.type === "agent").map((a) => a.id))];
  const admin = supabaseAdmin();

  if (userIds.length > 0) {
    const { data, error } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .in("user_id", userIds);
    if (error) return { ok: false, status: 500, error: error.message };
    const found = new Set((data ?? []).map((row) => row.user_id));
    if (userIds.some((id) => !found.has(id))) {
      return { ok: false, status: 400, error: "assignee user is not a member of this agent computer" };
    }
  }

  if (agentIds.length > 0) {
    const { data, error } = await admin
      .from("agents")
      .select("id")
      .eq("tenant_id", tenantId)
      .in("id", agentIds);
    if (error) return { ok: false, status: 500, error: error.message };
    const found = new Set((data ?? []).map((row) => row.id));
    if (agentIds.some((id) => !found.has(id))) {
      return { ok: false, status: 404, error: "agent not found" };
    }
  }

  return { ok: true };
}

function legacyAssignees(row: TicketWithAgent): TaskBoardAssignee[] {
  if (row.assignee_type === "agent" && row.assignee_agent_id) {
    return [{
      assignee_type: "agent",
      user_id: null,
      agent_id: row.assignee_agent_id,
      agent: row.assignee_agent ?? null,
    }];
  }
  if (row.assignee_user_id) {
    return [{
      assignee_type: "user",
      user_id: row.assignee_user_id,
      agent_id: null,
      agent: null,
    }];
  }
  return [];
}
