import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeActingUser, stringValue } from "@/lib/api/runtime-agent-auth";
import { agentSafeDisplayNames } from "@/lib/api/user-display-name";
import { supabaseAdmin } from "@/lib/supabase/server";
import { invalidScheduleInput, nextCronOccurrence, parseTaskCron } from "@/lib/tasks/cron";
import { notifyTaskMention } from "@/lib/tasks/notifications";
import { resolvePeople } from "@/lib/tasks/person-lookup";
import { normalizeTaskStatus } from "@/lib/tasks/status";
import { assigneeRowsFor, resolveRuntimeAssignees } from "@/lib/tasks/runtime-assignees";
import type { TaskTicketPriority, TaskTicketRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const PRIORITIES: TaskTicketPriority[] = ["low", "medium", "high", "urgent"];

/**
 * POST /api/runtime/tasks/create
 *
 * Runtime-only callback behind `task_manage` (an agent's task) and
 * `task_assign` (a task for a person); runtime images before 0.387.0 call it
 * from `project_task_create`. The chat twin of `POST /api/tasks`, and it keeps
 * that route's rules: the acting user must be able to run every agent they
 * assign (`resolveRuntimeAssignees`), and a cron without an explicit
 * `start_at` seeds the first run from the next occurrence so the scheduler
 * picks the ticket up. On a task for people `start_at` is when it is due: the
 * scheduler only runs agents' tickets.
 *
 * `people` names members as the agent heard them (`resolvePeople`: a name as
 * `member_list` shows it, or a user id); they are added to `user_ids`.
 *
 * Deliberately narrower than the UI route: `trigger_kind` is always `schedule`.
 * `drive_watch` tickets need a Drive folder id the agent has no way to name,
 * so those stay a UI affordance.
 *
 * Body: { tenantId, actingUserId, agentSlug, title, description?,
 *         status?, priority?, user_ids?, people?, agent_slugs?, start_at?, cron? }
 * (`projectId` is accepted and ignored.)
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { tenantId, actingUserId, tenantRole } = authorized.actor;

  const title = trimmed(body?.title, 160);
  if (!title) {
    return NextResponse.json({ error: "title is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();

  // `projectId` is not read: a task no longer belongs to a Project
  // (docs/tasks.md). An agent computer whose `project_task_create` still sends
  // one gets a plain task, assigned and scheduled as asked.

  // `people` (task_assign) names members the way the agent heard them; they
  // join the explicit `user_ids` (the older tools).
  const people = stringList(body?.people);
  let personIds: string[] = [];
  if (people.length > 0) {
    const lookup = await resolvePeople(tenantId, people);
    if (!lookup.ok) {
      return NextResponse.json({ error: lookup.error }, { status: lookup.status, headers: NO_STORE });
    }
    personIds = lookup.members.map((m) => m.userId);
  }

  // No assignee named → the ticket belongs to the person asking, matching the
  // UI's default rather than leaving it unowned.
  const userIds = [...new Set([...stringList(body?.user_ids), ...personIds])];
  const agentSlugs = stringList(body?.agent_slugs);
  const assignees = await resolveRuntimeAssignees({
    tenantId,
    actingUserId,
    tenantRole,
    userIds: userIds.length === 0 && agentSlugs.length === 0 ? [actingUserId] : userIds,
    agentSlugs,
  });
  if (!assignees.ok) {
    return NextResponse.json({ error: assignees.error }, { status: assignees.status, headers: NO_STORE });
  }
  const { targets, assigneeType, assigneeAgentId, assigneeUserId } = assignees.resolved;

  const cron = body?.cron === undefined ? null : parseTaskCron(body.cron);
  const requestedStartAt = isoOrNull(body?.start_at);
  const invalid = invalidScheduleInput(body, cron, requestedStartAt);
  if (invalid) {
    return NextResponse.json({ error: invalid }, { status: 400, headers: NO_STORE });
  }
  const startAt = requestedStartAt ?? (cron ? nextCronOccurrence(cron) : null);

  const { data: ticket, error } = await admin
    .from("task_tickets")
    .insert({
      tenant_id: tenantId,
      title,
      description: trimmed(body?.description, 10_000),
      // Status gates execution: a ticket born with a schedule defaults to the
      // runnable column so it actually fires (backlog would pause it).
      status:
        normalizeTaskStatus(body?.status) ??
        (assigneeType === "agent" && startAt ? "in_progress" : "backlog"),
      priority: enumValue<TaskTicketPriority>(body?.priority, PRIORITIES, "medium"),
      assignee_type: assigneeType,
      assignee_user_id: assigneeUserId,
      assignee_agent_id: assigneeAgentId,
      created_by: actingUserId,
      start_at: startAt,
      cron,
      trigger_kind: "schedule",
      run_status: assigneeType === "agent" && startAt ? "pending" : null,
    })
    .select("*")
    .single();
  if (error || !ticket) {
    return NextResponse.json(
      { error: error?.message ?? "failed to create the task" },
      { status: 500, headers: NO_STORE },
    );
  }

  const { error: assigneeError } = await admin
    .from("task_ticket_assignees")
    .insert(assigneeRowsFor(tenantId, ticket.id as string, targets));
  if (assigneeError) {
    // A ticket with no assignee rows is invisible to everyone but an admin —
    // roll back rather than leave it stranded (same as the UI route).
    await admin.from("task_tickets").delete().eq("tenant_id", tenantId).eq("id", ticket.id);
    return NextResponse.json({ error: assigneeError.message }, { status: 500, headers: NO_STORE });
  }

  await notifyTaskMention({
    admin,
    tenantId,
    ticketId: ticket.id as string,
    ticketTitle: (ticket as TaskTicketRow).title,
    addedUserIds: targets.filter((t) => t.type === "user").map((t) => t.id),
    actorUserId: actingUserId,
  });

  const row = ticket as TaskTicketRow;
  const personIdsOnTicket = targets.filter((t) => t.type === "user").map((t) => t.id);
  const names = await agentSafeDisplayNames([...personIdsOnTicket, actingUserId]);
  return NextResponse.json(
    {
      ticket: {
        ticket_id: row.id,
        title: row.title,
        description: row.description ?? null,
        status: row.status,
        priority: row.priority,
        project_id: row.project_id ?? null,
        start_at: row.start_at ?? null,
        cron: row.cron ?? null,
        run_status: row.run_status ?? null,
        // Who it went to, by the names member_list shows; the requester is
        // the acting person, who always can open it.
        people: personIdsOnTicket.map((id) => names.get(id) ?? null),
        created_by_name: names.get(actingUserId) ?? null,
        created_by_me: true,
        assigned_to_me: personIdsOnTicket.includes(actingUserId),
        updated_at: row.updated_at ?? null,
      },
    },
    { status: 201, headers: NO_STORE },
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
