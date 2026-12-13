import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeActingUser, stringValue } from "@/lib/api/runtime-agent-auth";
import { agentSafeDisplayNames } from "@/lib/api/user-display-name";
import { supabaseAdmin } from "@/lib/supabase/server";
import { callerAssignedTicketIds } from "@/lib/tasks/access";
import { peopleOnTickets } from "@/lib/tasks/people-on-tickets";
import { normalizeTaskStatus } from "@/lib/tasks/status";
import type { TaskTicketRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const MAX_LIMIT = 100;

/**
 * POST /api/runtime/tasks/list
 *
 * Runtime-only callback behind `task_manage` and `task_assign` (runtime
 * images before 0.387.0 call it from `project_task_list`): the tickets the
 * acting user can see, optionally narrowed to one Project, one status, or the
 * ones assigned to the calling agent.
 *
 * `peopleOnly` (task_assign) keeps the tasks for people and adds who each is
 * with (`people`, `created_by_name`: the names `member_list` shows, never an
 * address); `show: "for_me"` narrows to the ones given to the acting person,
 * `"waiting_on_others"` to the ones they gave someone else. `openOnly` leaves
 * out the done ones when no `status` is asked for.
 *
 * Visibility matches the board: every caller sees only tickets they created
 * or are explicitly assigned to
 * (`callerAssignedTicketIds`, the same scope `GET /api/tasks`
 * uses). Project membership is deliberately NOT an additional filter — the
 * Tasks model has never scoped by it, and adding it here would hide tickets in
 * chat that the same person can see on the board.
 *
 * `assigneeAgentSlug` narrows to one named agent's tickets (the
 * `task_manage` tool listing another agent's schedules), and
 * `scheduledOnly` keeps just the live schedules — agent tickets with
 * `trigger_kind = 'schedule'` and a `cron` or pending `start_at`. Neither
 * widens visibility: both filter the board's rows above.
 *
 * Body: { tenantId, actingUserId, agentSlug, projectId?, status?, assignedToMe?,
 *         assigneeAgentSlug?, scheduledOnly?, peopleOnly?, show?, openOnly?, limit? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { tenantId, actingUserId, agentSlug } = authorized.actor;

  const projectId = stringValue(body?.projectId);
  // Legacy spellings (todo/blocked) from older runtime images map onto the
  // three-state model rather than silently matching nothing.
  const status = normalizeTaskStatus(stringValue(body?.status));
  const assignedToMe = body?.assignedToMe === true;
  const limit = Math.min(
    Math.max(typeof body?.limit === "number" ? Math.trunc(body.limit) : 25, 1),
    MAX_LIMIT,
  );

  const admin = supabaseAdmin();

  // "Assigned to me" means the calling AGENT, not the acting user — an agent
  // asking what is on its plate. An explicit `assigneeAgentSlug` names some
  // other agent instead. Resolve the slug to the id the rows carry.
  const assigneeAgentSlug = stringValue(body?.assigneeAgentSlug);
  const scheduledOnly = body?.scheduledOnly === true;
  const peopleOnly = body?.peopleOnly === true;
  const openOnly = body?.openOnly === true;
  const show = body?.show === "for_me" || body?.show === "waiting_on_others" ? body.show : null;
  let callingAgentId: string | null = null;
  if (assignedToMe || assigneeAgentSlug) {
    const targetSlug = assigneeAgentSlug ?? agentSlug;
    if (!targetSlug) {
      return NextResponse.json(
        { error: "assignedToMe needs a calling agent" },
        { status: 400, headers: NO_STORE },
      );
    }
    const { data: agent } = await admin
      .from("agents")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("slug", targetSlug)
      .maybeSingle();
    if (!agent) {
      return NextResponse.json({ tickets: [] }, { headers: NO_STORE });
    }
    callingAgentId = agent.id as string;
  }

  let query = admin
    .from("task_tickets")
    .select("*, assignee_agent:agents!task_tickets_assignee_agent_id_fkey(id, slug, name)")
    .eq("tenant_id", tenantId)
    .order("updated_at", { ascending: false });
  if (projectId) query = query.eq("project_id", projectId);
  if (status) query = query.eq("status", status);
  else if (openOnly) query = query.neq("status", "done");
  if (peopleOnly) query = query.eq("assignee_type", "user");
  if (scheduledOnly) {
    query = query
      .eq("assignee_type", "agent")
      .eq("trigger_kind", "schedule")
      .or("cron.not.is.null,start_at.not.is.null");
  }

  const { data: rows, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });

  let assignedIds: Set<string>;
  try {
    assignedIds = await callerAssignedTicketIds(admin, tenantId, actingUserId);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE });
  }

  type TicketWithAgent = TaskTicketRow & {
    assignee_agent?: { id: string; slug: string; name: string | null } | null;
  };

  let visible = ((rows ?? []) as TicketWithAgent[]).filter(
    (ticket) =>
      ticket.created_by === actingUserId ||
      ticket.assignee_user_id === actingUserId ||
      assignedIds.has(ticket.id),
  );

  if (callingAgentId) {
    const { data: agentAssignments } = await admin
      .from("task_ticket_assignees")
      .select("ticket_id")
      .eq("tenant_id", tenantId)
      .eq("assignee_type", "agent")
      .eq("agent_id", callingAgentId);
    const mine = new Set((agentAssignments ?? []).map((row) => row.ticket_id as string));
    visible = visible.filter(
      (ticket) => mine.has(ticket.id) || ticket.assignee_agent_id === callingAgentId,
    );
  }

  // Tasks for people (task_assign): who each is with, and which side of it the
  // person asking is on — given to them, or waiting on someone else.
  let people = new Map<string, string[]>();
  if (peopleOnly) {
    try {
      people = await peopleOnTickets(admin, tenantId, visible);
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE });
    }
    if (show === "for_me") {
      visible = visible.filter((ticket) => (people.get(ticket.id) ?? []).includes(actingUserId));
    } else if (show === "waiting_on_others") {
      visible = visible.filter(
        (ticket) =>
          ticket.created_by === actingUserId &&
          (people.get(ticket.id) ?? []).some((id) => id !== actingUserId),
      );
    }
  }

  const capped = visible.slice(0, limit);
  const names = await agentSafeDisplayNames([
    ...capped.map((ticket) => ticket.assignee_user_id),
    ...(peopleOnly ? capped.flatMap((ticket) => [...(people.get(ticket.id) ?? []), ticket.created_by]) : []),
  ]);

  return NextResponse.json(
    {
      tickets: capped.map((ticket) => ({
        ticket_id: ticket.id,
        title: ticket.title,
        description: ticket.description ?? null,
        status: ticket.status,
        priority: ticket.priority,
        project_id: ticket.project_id ?? null,
        assignee_agent_slug: ticket.assignee_agent?.slug ?? null,
        assignee_user_id: ticket.assignee_user_id ?? null,
        assignee_name: ticket.assignee_user_id
          ? names.get(ticket.assignee_user_id) ?? null
          : ticket.assignee_agent?.slug ?? null,
        start_at: ticket.start_at ?? null,
        cron: ticket.cron ?? null,
        trigger_kind: ticket.trigger_kind,
        run_status: ticket.run_status ?? null,
        last_run_at: ticket.last_run_at ?? null,
        last_run_error: ticket.last_run_error ?? null,
        updated_at: ticket.updated_at,
        ...(peopleOnly
          ? {
              people: (people.get(ticket.id) ?? []).map((id) => names.get(id) ?? null),
              created_by_name: ticket.created_by ? names.get(ticket.created_by) ?? null : null,
              created_by_me: ticket.created_by === actingUserId,
              assigned_to_me: (people.get(ticket.id) ?? []).includes(actingUserId),
            }
          : {}),
      })),
      truncated: visible.length > capped.length,
    },
    { headers: NO_STORE },
  );
}
