import { NextResponse, type NextRequest } from "next/server";

import { canRunAgentById } from "@/lib/agents/run-access";
import { currentTenant } from "@/lib/api/current-tenant";
import { resolveReadAccess } from "@/lib/drive/folder-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket } from "@/lib/tasks/access";
import { nextCronOccurrence, parseTaskCron, startAtOnReactivation } from "@/lib/tasks/cron";
import { notifyTaskCompleted, notifyTaskMention } from "@/lib/tasks/notifications";
import { closesTaskForPerson, normalizeTaskStatus } from "@/lib/tasks/status";
import type {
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

type AssigneeTarget = {
  type: TaskTicketAssigneeType;
  id: string;
};

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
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

  const { ticketId } = await params;
  const admin = supabaseAdmin();
  const { data: existingRaw, error: existingError } = await admin
    .from("task_tickets")
    .select("*")
    .eq("tenant_id", tenant.tenantId)
    .eq("id", ticketId)
    .maybeSingle();
  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500, headers: NO_STORE });
  }
  if (!existingRaw) {
    return NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE });
  }
  // Postgres CHECK constraints narrow these columns to literal unions, but
  // the auto-generated Database types use plain `string`. Cast once so the
  // rest of this handler can rely on the narrowed shape.
  const existing = existingRaw as TaskTicketRow;
  let access: Awaited<ReturnType<typeof canAccessTicket>>;
  try {
    access = await canAccessTicket({
      admin,
      tenantId: tenant.tenantId,
      ticketId,
      userId: tenant.userId,
      role: tenant.role,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "failed to check ticket access" },
      { status: 500, headers: NO_STORE },
    );
  }
  if (!access.allowed) {
    return NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE });
  }

  // A task assigned to an agent runs that agent, with the task's text as its
  // prompt, when its schedule says. So changing the text or the schedule is
  // steering the agent, and needs the access running it needs. Someone merely
  // assigned to the task alongside a private agent could rewrite the prompt
  // and let the schedule run it as the task's creator. Status, priority and
  // comments stay open to everyone on the task.
  const STEERS_THE_AGENT = ["title", "description", "cron", "trigger_kind", "run_status", "start_at", "run_at", "timezone"];
  if (
    existing.assignee_agent_id &&
    existing.created_by !== tenant.userId &&
    STEERS_THE_AGENT.some((key) => key in body) &&
    !(await canRunAgentById(tenant.tenantId, existing.assignee_agent_id, tenant.userId, tenant.role))
  ) {
    return NextResponse.json(
      { error: "You don't have access to run this task's agent, so you can't change what it does or when." },
      { status: 403, headers: NO_STORE },
    );
  }

  const patch: Partial<TaskTicketRow> = {};
  if ("title" in body) {
    const title = text(body.title, 160);
    if (!title) {
      return NextResponse.json({ error: "title cannot be empty" }, { status: 400, headers: NO_STORE });
    }
    patch.title = title;
  }
  if ("description" in body) patch.description = textOrNull(body.description, 10_000);
  // `project_id` is not read: a task no longer belongs to a Project
  // (docs/tasks.md). A page that still sends it changes nothing.

  if ("status" in body) patch.status = normalizeTaskStatus(body.status) ?? existing.status;
  if ("priority" in body) {
    patch.priority = enumValue<TaskTicketPriority>(body.priority, PRIORITIES, existing.priority);
  }

  const nextAssigneeType = "assignee_type" in body
    ? enumValue<TaskTicketAssigneeType>(body.assignee_type, ["user", "agent"], existing.assignee_type)
    : existing.assignee_type;
  if ("assignee_type" in body) patch.assignee_type = nextAssigneeType;

  const nextCron = "cron" in body ? parseTaskCron(body.cron) : existing.cron;
  if ("cron" in body) patch.cron = nextCron;

  // start_at semantics:
  //  - if the request explicitly provides start_at, honour it as-is;
  //  - otherwise if a cron is being newly set (and no start_at exists),
  //    seed start_at with the next cron occurrence so the scheduler
  //    picks the ticket up.
  const explicitStart = "start_at" in body;
  let nextStartAt = explicitStart ? dateStringOrNull(body.start_at) : existing.start_at;
  if (
    !explicitStart &&
    "cron" in body &&
    nextCron &&
    !existing.start_at
  ) {
    nextStartAt = nextCronOccurrence(nextCron);
  }
  if (explicitStart || ("cron" in body && nextStartAt !== existing.start_at)) {
    patch.start_at = nextStartAt;
  }

  // Reactivating a paused or closed cron ticket (backlog/done → active): its
  // start_at is a past occurrence from when the schedule was switched off,
  // which would fire the moment the dispatcher looks. Re-seed it to the next
  // occurrence so "resume" means "from now", unless the request set start_at
  // explicitly. "Run now" stays the way to get an immediate run.
  if (!explicitStart) {
    const reseeded = startAtOnReactivation({
      fromStatus: existing.status,
      toStatus: patch.status,
      cron: nextCron,
      startAt: nextStartAt,
    });
    if (reseeded) patch.start_at = reseeded;
  }

  const requestedAssignees = "assignees" in body ? parseAssignees(body.assignees) : null;
  if (requestedAssignees) {
    const validation = await validateAssignees(admin, tenant.tenantId, requestedAssignees);
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: validation.status, headers: NO_STORE },
      );
    }
    // Run access: the editor must be allowed to run any agent they assign, so a
    // ticket can't run a private agent on behalf of someone without access.
    for (const assignee of requestedAssignees) {
      if (assignee.type !== "agent") continue;
      if (!(await canRunAgentById(tenant.tenantId, assignee.id, tenant.userId, tenant.role))) {
        return NextResponse.json(
          { error: "you don't have access to assign work to this agent" },
          { status: 403, headers: NO_STORE },
        );
      }
    }
    const primaryAgentId = requestedAssignees.find((assignee) => assignee.type === "agent")?.id ?? null;
    const primaryUserId = requestedAssignees.find((assignee) => assignee.type === "user")?.id ?? null;
    patch.assignee_type = primaryAgentId ? "agent" : "user";
    patch.assignee_agent_id = primaryAgentId;
    patch.assignee_user_id = primaryAgentId ? null : primaryUserId;
  } else if (
    "assignee_type" in body ||
    "assignee_user_id" in body ||
    "assignee_agent_id" in body
  ) {
    const agentId =
      "assignee_agent_id" in body ? uuidOrNull(body.assignee_agent_id) : existing.assignee_agent_id;
    patch.assignee_type = nextAssigneeType;
    if (nextAssigneeType === "user") {
      const requested =
        ("assignee_user_id" in body ? uuidOrNull(body.assignee_user_id) : existing.assignee_user_id) ??
        tenant.userId;
      const { data: member, error: memberError } = await admin
        .from("tenant_members")
        .select("user_id")
        .eq("tenant_id", tenant.tenantId)
        .eq("user_id", requested)
        .maybeSingle();
      if (memberError) {
        return NextResponse.json({ error: memberError.message }, { status: 500, headers: NO_STORE });
      }
      if (!member) {
        return NextResponse.json(
          { error: "assignee_user_id is not a member of this agent computer" },
          { status: 400, headers: NO_STORE },
        );
      }
      patch.assignee_user_id = requested;
      patch.assignee_agent_id = null;
    } else {
      patch.assignee_user_id = null;
      patch.assignee_agent_id = agentId;
      if (!patch.assignee_agent_id) {
        return NextResponse.json(
          { error: "assignee_agent_id is required for agent tickets" },
          { status: 400, headers: NO_STORE },
        );
      }
      const { data: agent, error: agentError } = await admin
        .from("agents")
        .select("id")
        .eq("tenant_id", tenant.tenantId)
        .eq("id", patch.assignee_agent_id)
        .maybeSingle();
      if (agentError) {
        return NextResponse.json({ error: agentError.message }, { status: 500, headers: NO_STORE });
      }
      if (!agent) {
        return NextResponse.json({ error: "agent not found" }, { status: 404, headers: NO_STORE });
      }
      if (!(await canRunAgentById(tenant.tenantId, patch.assignee_agent_id, tenant.userId, tenant.role))) {
        return NextResponse.json(
          { error: "you don't have access to assign work to this agent" },
          { status: 403, headers: NO_STORE },
        );
      }
    }
  }

  const willBeAgent = (patch.assignee_type ?? existing.assignee_type) === "agent";
  // A person's task keeps its due date in start_at (docs/tasks.md). Handed to
  // an agent, that date would become a run time, and a past one would run the
  // agent at once: the agent's task starts with no schedule instead.
  if (!explicitStart && existing.assignee_type === "user" && willBeAgent && existing.start_at) {
    patch.start_at = nextCron ? nextCronOccurrence(nextCron) : null;
  }

  const nextTriggerKind = "trigger_kind" in body
    ? enumValue<TaskTicketTriggerKind>(
        body.trigger_kind,
        ["schedule", "drive_watch"],
        existing.trigger_kind,
      )
    : existing.trigger_kind;
  if ("trigger_kind" in body) patch.trigger_kind = nextTriggerKind;

  let nextWatchFolderId = "watch_folder_id" in body
    ? uuidOrNull(body.watch_folder_id)
    : existing.watch_folder_id;
  let nextWatchLastSeenAt = existing.watch_last_seen_at;

  if (nextTriggerKind === "drive_watch") {
    if (!willBeAgent) {
      return NextResponse.json(
        { error: "drive_watch tickets must be assigned to an agent" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (!nextWatchFolderId) {
      return NextResponse.json(
        { error: "watch_folder_id is required for drive_watch tickets" },
        { status: 400, headers: NO_STORE },
      );
    }
    // Validate the folder if it changed (or wasn't validated before).
    if (
      "watch_folder_id" in body ||
      "trigger_kind" in body ||
      existing.watch_folder_id !== nextWatchFolderId
    ) {
      const folderAccess = await resolveReadAccess(admin, {
        tenantId: tenant.tenantId,
        userId: tenant.userId,
        objectId: nextWatchFolderId,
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
    }
    // Switching into drive_watch (or changing the folder) seeds the
    // high-water mark to "now" so the very next file triggers the run.
    if (
      existing.trigger_kind !== "drive_watch" ||
      existing.watch_folder_id !== nextWatchFolderId
    ) {
      nextWatchLastSeenAt = new Date().toISOString();
    }
    patch.watch_folder_id = nextWatchFolderId;
    patch.watch_last_seen_at = nextWatchLastSeenAt;
    // drive_watch doesn't use schedule fields; clear them to avoid the
    // scheduler also firing on a stale start_at.
    if (existing.start_at !== null) patch.start_at = null;
    if (existing.cron !== null) patch.cron = null;
  } else if (existing.trigger_kind === "drive_watch" && nextTriggerKind === "schedule") {
    // Switching out of drive_watch — clear the watcher fields.
    patch.watch_folder_id = null;
    patch.watch_last_seen_at = null;
    nextWatchFolderId = null;
  }

  const willHaveStart =
    nextTriggerKind === "schedule" &&
    (("start_at" in patch ? patch.start_at : existing.start_at) !== null);
  const willBeWatcher = nextTriggerKind === "drive_watch";

  if ("run_status" in body) {
    patch.run_status = enumValue<TaskTicketRunStatus | null>(
      body.run_status,
      ["pending", "running", "succeeded", "failed", "skipped"],
      existing.run_status,
    );
  } else if (willBeWatcher && willBeAgent && existing.run_status !== "running") {
    patch.run_status = "pending";
  } else if (willBeAgent && willHaveStart && existing.run_status !== "running") {
    patch.run_status = "pending";
  } else if (!willBeAgent || (!willHaveStart && !willBeWatcher)) {
    patch.run_status = null;
  }

  const { data, error } = await admin
    .from("task_tickets")
    .update(patch)
    .eq("tenant_id", tenant.tenantId)
    .eq("id", ticketId)
    .select("*")
    .single();
  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "failed to update ticket" },
      { status: 500, headers: NO_STORE },
    );
  }

  const previousUserAssigneeIds = new Set<string>();
  if (requestedAssignees) {
    if (existing.assignee_user_id) previousUserAssigneeIds.add(existing.assignee_user_id);
    const { data: priorAssignees, error: priorAssigneeError } = await admin
      .from("task_ticket_assignees")
      .select("user_id")
      .eq("tenant_id", tenant.tenantId)
      .eq("ticket_id", ticketId)
      .eq("assignee_type", "user");
    if (priorAssigneeError) {
      console.error("[tasks] failed to load prior task assignees for mention diff", priorAssigneeError);
    } else {
      for (const row of priorAssignees ?? []) {
        const userId = (row as { user_id?: string | null }).user_id;
        if (userId) previousUserAssigneeIds.add(userId);
      }
    }

    const { error: deleteError } = await admin
      .from("task_ticket_assignees")
      .delete()
      .eq("tenant_id", tenant.tenantId)
      .eq("ticket_id", ticketId);
    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500, headers: NO_STORE });
    }

    if (requestedAssignees.length > 0) {
      const { error: insertError } = await admin
        .from("task_ticket_assignees")
        .insert(
          requestedAssignees.map((assignee) => ({
            tenant_id: tenant.tenantId,
            ticket_id: ticketId,
            assignee_type: assignee.type,
            user_id: assignee.type === "user" ? assignee.id : null,
            agent_id: assignee.type === "agent" ? assignee.id : null,
          })),
        );
      if (insertError) {
        return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
      }
    }

    const addedUserIds = requestedAssignees
      .filter((assignee) => assignee.type === "user")
      .map((assignee) => assignee.id)
      .filter((userId) => !previousUserAssigneeIds.has(userId));
    await notifyTaskMention({
      admin,
      tenantId: tenant.tenantId,
      ticketId,
      ticketTitle: data.title,
      addedUserIds,
      actorUserId: tenant.userId,
    });
  }

  // The person a task was given to closed it: the person who asked hears it.
  const saved = data as TaskTicketRow;
  if (
    closesTaskForPerson({
      fromStatus: existing.status,
      toStatus: saved.status,
      assigneeType: saved.assignee_type,
    })
  ) {
    await notifyTaskCompleted({
      admin,
      tenantId: tenant.tenantId,
      ticketId,
      ticketTitle: saved.title,
      actorUserId: tenant.userId,
    });
  }

  return NextResponse.json({ ticket: saved }, { headers: NO_STORE });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> },
) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { ticketId } = await params;
  const admin = supabaseAdmin();

  // Confirm the ticket exists and belongs to this tenant before deleting so
  // we can return a clean 404 instead of a silent no-op. `task_comments` and
  // `task_ticket_assignees` both cascade on `ticket_id`, so deleting the row
  // cleans up its feed and assignee fan-out automatically.
  const { data: existing, error: existingError } = await admin
    .from("task_tickets")
    .select("id, created_by")
    .eq("tenant_id", tenant.tenantId)
    .eq("id", ticketId)
    .maybeSingle();
  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500, headers: NO_STORE });
  }
  if (!existing) {
    return NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE });
  }
  if (existing.created_by !== tenant.userId) {
    return NextResponse.json({ error: "ticket not found" }, { status: 404, headers: NO_STORE });
  }

  const { error } = await admin
    .from("task_tickets")
    .delete()
    .eq("tenant_id", tenant.tenantId)
    .eq("id", ticketId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ ok: true }, { headers: NO_STORE });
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

function enumValue<T extends string | null>(
  value: unknown,
  allowed: readonly Exclude<T, null>[],
  fallback: T,
): T {
  return typeof value === "string" && allowed.includes(value as Exclude<T, null>)
    ? (value as T)
    : fallback;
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
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  assignees: AssigneeTarget[],
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const userIds = [...new Set(assignees.filter((a) => a.type === "user").map((a) => a.id))];
  const agentIds = [...new Set(assignees.filter((a) => a.type === "agent").map((a) => a.id))];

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
