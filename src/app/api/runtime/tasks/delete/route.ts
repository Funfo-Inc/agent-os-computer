import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/projects";
import { authorizeRuntimeActingUser, stringValue } from "@/lib/api/runtime-agent-auth";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isTicketAssignedToAgent } from "@/lib/tasks/access";
import { isAgentSchedule } from "@/lib/tasks/cron";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/tasks/delete
 *
 * Runtime-only callback behind the `task_manage` agent tool's `delete`
 * action. Deliberately narrower than `DELETE /api/tasks/[ticketId]`:
 *
 *  - only an agent's **scheduled** ticket (`isAgentSchedule`: an agent ticket
 *    with a `cron` or pending `start_at` — `trigger_kind = 'schedule'` alone
 *    is every non-watcher ticket) can be deleted from chat. Ordinary board
 *    Tasks keep `status: "done"` as the agent's terminal state and deletion
 *    stays a UI action (see the header of the runtime `tasks.ts` tools);
 *  - who may delete is the UI route's rule unchanged — the ticket's creator or
 *    a workspace owner/admin. Anyone else gets "not found", the same
 *    non-disclosure the other runtime task routes use.
 *
 *  - `ownTaskOnly: true` (sent by the `task_manage` every agent carries by
 *    default) additionally requires the ticket to be one of the calling
 *    agent's own tasks.
 *
 * `task_comments` and `task_ticket_assignees` cascade on `ticket_id`.
 *
 * Body: { tenantId, actingUserId, agentSlug, ticketId, ownTaskOnly? }
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeActingUser(request, body);
  if (!authorized.ok) return authorized.response;
  const { tenantId, actingUserId, agentSlug } = authorized.actor;

  const ticketId = stringValue(body?.ticketId);
  if (!ticketId) {
    return NextResponse.json({ error: "ticketId is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  const { data: existing, error: existingError } = await admin
    .from("task_tickets")
    .select("id, title, created_by, assignee_type, assignee_agent_id, trigger_kind, cron, start_at")
    .eq("tenant_id", tenantId)
    .eq("id", ticketId)
    .maybeSingle();
  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500, headers: NO_STORE });
  }
  if (!existing || existing.created_by !== actingUserId) {
    return NextResponse.json(
      {
        error:
          "task not found — only its creator or an agent computer admin can delete it",
      },
      { status: 404, headers: NO_STORE },
    );
  }
  if (!isAgentSchedule(existing)) {
    return NextResponse.json(
      {
        error:
          "only a task an agent runs can be deleted from chat — close a task assigned to a person by marking it done (task_assign `update` with status `done`)",
      },
      { status: 400, headers: NO_STORE },
    );
  }
  if (body?.ownTaskOnly === true) {
    let own: boolean;
    try {
      own = await isTicketAssignedToAgent(admin, tenantId, existing, agentSlug);
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 500, headers: NO_STORE });
    }
    if (!own) {
      return NextResponse.json(
        { error: "task not found among this agent's own tasks — another agent's tasks are changed in that agent's chat, or by the Project Manager" },
        { status: 404, headers: NO_STORE },
      );
    }
  }

  const { error } = await admin
    .from("task_tickets")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("id", ticketId);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json(
    { deleted: true, ticket_id: existing.id, title: existing.title },
    { headers: NO_STORE },
  );
}
