import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeActingUser, stringValue } from "@/lib/api/runtime-agent-auth";
import { agentSafeDisplayNames } from "@/lib/api/user-display-name";
import { supabaseAdmin } from "@/lib/supabase/server";
import { canAccessTicket, isTicketAssignedToAgent } from "@/lib/tasks/access";
import {
  invalidScheduleInput,
  nextCronOccurrence,
  parseTaskCron,
  startAtOnReactivation,
} from "@/lib/tasks/cron";
import { notifyTaskCompleted, notifyTaskMention } from "@/lib/tasks/notifications";
import { peopleOnTickets } from "@/lib/tasks/people-on-tickets";
import { resolvePeople } from "@/lib/tasks/person-lookup";
import { closesTaskForPerson, normalizeTaskStatus } from "@/lib/tasks/status";
import {
  assigneeRowsFor,
  resolveRuntimeAssignees,
  type AssigneeTarget,
} from "@/lib/tasks/runtime-assignees";
import type { TaskTicketPriority, TaskTicketRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const PRIORITIES: TaskTicketPriority[] = ["low", "medium", "high", "urgent"];

/**
 * POST /api/runtime/tasks/update
 *
 * Runtime-only callback behind `task_manage` and `task_assign` (runtime images
 * before 0.387.0 call it from `project_task_update`). Access is the
 * board's: `canAccessTicket` (creator / assigned user / workspace admin), and a
 * ticket the acting user cannot see reads as "not found" rather than
 * "forbidden" — the same non-disclosure the UI route uses.
 *
 * Only the fields present in the body change. Two behaviours are carried over
 * from `PATCH /api/tasks/[ticketId]` because getting them wrong silently breaks
 * scheduling:
 *
 *  - setting a `cron` with no `start_at` on a ticket that has none seeds
 *    `start_at` from the next occurrence, otherwise the scheduler never fires;
 *  - `run_status` is recomputed, not carried: an agent ticket with a start time
 *    goes back to `pending`, and a ticket that stops being either drops to
 *    null. A run already `running` is left alone.
 *
 * `drive_watch` tickets can be edited here but never converted — trigger_kind
 * is untouched, so a watcher stays a watcher (see the create route).
 *
 * `ownTaskOnly: true` (sent by the `task_manage` every agent carries by
 * default) additionally requires the ticket to be one of the calling agent's
 * own tasks — anything else reads as "not found".
 *
 * `peopleOnly: true` (sent by `task_assign`) refuses an agent's task: that
 * tool changes tasks for people, and `people` there replaces who does it.
 *
 * Body: { tenantId, actingUserId, agentSlug, ticketId, title?, description?,
 *         status?, priority?, projectId?, user_ids?, people?, agent_slugs?,
 *         start_at?, cron?, ownTaskOnly?, peopleOnly? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { tenantId, actingUserId, agentSlug, tenantRole } = authorized.actor;

  const ticketId = stringValue(body?.ticketId);
  if (!ticketId) {
    return NextResponse.json({ error: "ticketId is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: existingRaw, error: existingError } = await admin
    .from("task_tickets")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("id", ticketId)
    .maybeSingle();
  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500, headers: NO_STORE });
  }
  if (!existingRaw) {
    return NextResponse.json({ error: "task not found" }, { status: 404, headers: NO_STORE });
  }
  const existing = existingRaw as TaskTicketRow;

  try {
    const access = await canAccessTicket({
      admin,
      tenantId,
      ticketId,
      userId: actingUserId,
      role: tenantRole,
    });
    if (!access.allowed) {
      return NextResponse.json({ error: "task not found" }, { status: 404, headers: NO_STORE });
    }
    // `task_assign` changes tasks for people only: re-assigning an agent's
    // scheduled task to a person would quietly stop it running.
    if (body?.peopleOnly === true && existing.assignee_type !== "user") {
      return NextResponse.json(
        { error: "that task is an agent's work, not a task for a person — change it with task_manage" },
        { status: 404, headers: NO_STORE },
      );
    }
    if (
      body?.ownTaskOnly === true &&
      !(await isTicketAssignedToAgent(admin, tenantId, existing, agentSlug))
    ) {
      return NextResponse.json(
        { error: "task not found among this agent's own tasks — another agent's tasks are changed in that agent's chat, or by the Project Manager" },
        { status: 404, headers: NO_STORE },
      );
    }
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE });
  }

  const patch: Partial<TaskTicketRow> = {};

  if ("title" in (body ?? {})) {
    const title = trimmed(body?.title, 160);
    if (!title) {
      return NextResponse.json({ error: "title cannot be empty" }, { status: 400, headers: NO_STORE });
    }
    patch.title = title;
  }
  if ("description" in (body ?? {})) patch.description = trimmed(body?.description, 10_000);
  if ("status" in (body ?? {})) {
    patch.status = normalizeTaskStatus(body?.status) ?? existing.status;
  }
  if ("priority" in (body ?? {})) {
    patch.priority = enumValue<TaskTicketPriority>(body?.priority, PRIORITIES, existing.priority);
  }

  // `projectId` is not read: a task no longer belongs to a Project
  // (docs/tasks.md). An agent computer that still sends one changes nothing.

  // Schedule. `cron: null` clears it; omitting the key leaves it alone.
  const cronPresent = "cron" in (body ?? {});
  const nextCron = cronPresent ? parseTaskCron(body?.cron) : existing.cron;
  if (cronPresent) patch.cron = nextCron;

  const startPresent = "start_at" in (body ?? {});
  let nextStartAt = startPresent ? isoOrNull(body?.start_at) : existing.start_at;
  const invalid = invalidScheduleInput(body, nextCron, nextStartAt);
  if (invalid) {
    return NextResponse.json({ error: invalid }, { status: 400, headers: NO_STORE });
  }
  if (!startPresent && cronPresent && nextCron && !existing.start_at) {
    nextStartAt = nextCronOccurrence(nextCron);
  }
  if (startPresent || (cronPresent && nextStartAt !== existing.start_at)) {
    patch.start_at = nextStartAt;
  }

  // Reactivating a paused or closed cron ticket (backlog/done → active):
  // re-seed a stale start_at to the next occurrence so "resume" means "from
  // now" — same rule as PATCH /api/tasks/[ticketId].
  if (!startPresent) {
    const reseeded = startAtOnReactivation({
      fromStatus: existing.status,
      toStatus: patch.status,
      cron: nextCron,
      startAt: nextStartAt,
    });
    if (reseeded) patch.start_at = reseeded;
  }

  // Assignees: passing any list REPLACES the whole set, like the UI route.
  // `people` (task_assign) are names resolved to members, added to `user_ids`.
  const replacingAssignees =
    "user_ids" in (body ?? {}) || "agent_slugs" in (body ?? {}) || "people" in (body ?? {});
  let targets: AssigneeTarget[] = [];

  if (replacingAssignees) {
    let personIds: string[] = [];
    const people = stringList(body?.people);
    if (people.length > 0) {
      const lookup = await resolvePeople(tenantId, people);
      if (!lookup.ok) {
        return NextResponse.json({ error: lookup.error }, { status: lookup.status, headers: NO_STORE });
      }
      personIds = lookup.members.map((m) => m.userId);
    }
    const assignees = await resolveRuntimeAssignees({
      tenantId,
      actingUserId,
      tenantRole,
      userIds: [...new Set([...stringList(body?.user_ids), ...personIds])],
      agentSlugs: stringList(body?.agent_slugs),
    });
    if (!assignees.ok) {
      return NextResponse.json(
        { error: assignees.error },
        { status: assignees.status, headers: NO_STORE },
      );
    }
    if (assignees.resolved.targets.length === 0) {
      return NextResponse.json(
        { error: "a task needs at least one assignee — pass a user_id or an agent_slug" },
        { status: 400, headers: NO_STORE },
      );
    }
    targets = assignees.resolved.targets;
    patch.assignee_type = assignees.resolved.assigneeType;
    patch.assignee_agent_id = assignees.resolved.assigneeAgentId;
    patch.assignee_user_id = assignees.resolved.assigneeUserId;
  }

  // Recompute the run gate from the ticket's post-patch shape.
  const willBeAgent = (patch.assignee_type ?? existing.assignee_type) === "agent";
  // A person's task keeps its due date in start_at: handed to an agent, that
  // date must not become a run time (a past one would run the agent at once).
  if (!startPresent && existing.assignee_type === "user" && willBeAgent && existing.start_at) {
    patch.start_at = nextCron ? nextCronOccurrence(nextCron) : null;
  }
  const willBeWatcher = existing.trigger_kind === "drive_watch";
  const willHaveStart =
    !willBeWatcher && ("start_at" in patch ? patch.start_at : existing.start_at) !== null;
  if (existing.run_status !== "running") {
    if (willBeAgent && (willBeWatcher || willHaveStart)) patch.run_status = "pending";
    else if (!willBeAgent || (!willHaveStart && !willBeWatcher)) patch.run_status = null;
  }

  const { data: updated, error } = await admin
    .from("task_tickets")
    .update(patch)
    .eq("tenant_id", tenantId)
    .eq("id", ticketId)
    .select("*, assignee_agent:agents!task_tickets_assignee_agent_id_fkey(slug)")
    .single();
  if (error || !updated) {
    return NextResponse.json(
      { error: error?.message ?? "failed to update the task" },
      { status: 500, headers: NO_STORE },
    );
  }

  if (replacingAssignees) {
    const priorUserIds = new Set<string>();
    if (existing.assignee_user_id) priorUserIds.add(existing.assignee_user_id);
    const { data: prior } = await admin
      .from("task_ticket_assignees")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .eq("ticket_id", ticketId)
      .eq("assignee_type", "user");
    for (const row of prior ?? []) {
      if (row.user_id) priorUserIds.add(row.user_id as string);
    }

    const { error: deleteError } = await admin
      .from("task_ticket_assignees")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("ticket_id", ticketId);
    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500, headers: NO_STORE });
    }
    const { error: insertError } = await admin
      .from("task_ticket_assignees")
      .insert(assigneeRowsFor(tenantId, ticketId, targets));
    if (insertError) {
      return NextResponse.json({ error: insertError.message }, { status: 500, headers: NO_STORE });
    }

    await notifyTaskMention({
      admin,
      tenantId,
      ticketId,
      ticketTitle: (updated as TaskTicketRow).title,
      addedUserIds: targets
        .filter((t) => t.type === "user")
        .map((t) => t.id)
        .filter((id) => !priorUserIds.has(id)),
      actorUserId: actingUserId,
    });
  }

  const row = updated as TaskTicketRow & { assignee_agent?: { slug: string | null } | null };

  // The person a task was given to closed it (an agent marked it done for
  // them): the person who asked for it hears it.
  if (
    closesTaskForPerson({
      fromStatus: existing.status,
      toStatus: row.status,
      assigneeType: row.assignee_type,
    })
  ) {
    await notifyTaskCompleted({
      admin,
      tenantId,
      ticketId,
      ticketTitle: row.title,
      actorUserId: actingUserId,
    });
  }

  // A task for people answers with who is on it, by name (task_assign).
  let peopleFields: Record<string, unknown> = {};
  if (row.assignee_type === "user") {
    try {
      const personIds = (await peopleOnTickets(admin, tenantId, [row])).get(row.id) ?? [];
      const names = await agentSafeDisplayNames([...personIds, row.created_by]);
      peopleFields = {
        people: personIds.map((id) => names.get(id) ?? null),
        created_by_name: row.created_by ? names.get(row.created_by) ?? null : null,
        created_by_me: row.created_by === actingUserId,
        assigned_to_me: personIds.includes(actingUserId),
        updated_at: row.updated_at ?? null,
      };
    } catch {
      // The change is saved; only the names are missing from the answer.
    }
  }

  return NextResponse.json(
    {
      // Same field names as the list route, so a caller can show the ticket
      // as it now stands (task_manage returns it to the agent).
      ticket: {
        ticket_id: row.id,
        title: row.title,
        description: row.description ?? null,
        status: row.status,
        priority: row.priority,
        project_id: row.project_id ?? null,
        assignee_agent_slug: row.assignee_agent?.slug ?? null,
        start_at: row.start_at ?? null,
        cron: row.cron ?? null,
        run_status: row.run_status ?? null,
        last_run_at: row.last_run_at ?? null,
        last_run_error: row.last_run_error ?? null,
        ...peopleFields,
      },
    },
    { headers: NO_STORE },
  );
}

function trimmed(value: unknown, max: number): string | null {
  const text = stringValue(value);
  return text ? text.slice(0, max) : null;
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && allowed.includes(value as T) ? (value as T) : fallback;
}

function isoOrNull(value: unknown): string | null {
  const text = stringValue(value);
  if (!text) return null;
  const time = Date.parse(text);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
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
