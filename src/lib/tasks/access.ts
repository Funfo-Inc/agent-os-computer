import "server-only";

import { supabaseAdmin } from "@/lib/supabase/server";

export type TaskTenantRole = "owner" | "admin" | "member";

export type TaskAccessResult =
  | { exists: true; allowed: true; createdBy: string | null }
  | { exists: true; allowed: false; createdBy: string | null }
  | { exists: false; allowed: false; createdBy: null };

export async function callerAssignedTicketIds(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  userId: string,
): Promise<Set<string>> {
  const { data, error } = await admin
    .from("task_ticket_assignees")
    .select("ticket_id")
    .eq("tenant_id", tenantId)
    .eq("assignee_type", "user")
    .eq("user_id", userId);

  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((row) => row.ticket_id));
}

export async function canAccessTicket({
  admin,
  tenantId,
  ticketId,
  userId,
}: {
  admin: ReturnType<typeof supabaseAdmin>;
  tenantId: string;
  ticketId: string;
  userId: string;
  role: TaskTenantRole;
}): Promise<TaskAccessResult> {
  const { data: ticket, error } = await admin
    .from("task_tickets")
    .select("id, created_by, assignee_user_id")
    .eq("tenant_id", tenantId)
    .eq("id", ticketId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!ticket) return { exists: false, allowed: false, createdBy: null };

  if (ticket.created_by === userId || ticket.assignee_user_id === userId) {
    return { exists: true, allowed: true, createdBy: ticket.created_by };
  }

  const { data: assignee, error: assigneeError } = await admin
    .from("task_ticket_assignees")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("ticket_id", ticketId)
    .eq("assignee_type", "user")
    .eq("user_id", userId)
    .maybeSingle();

  if (assigneeError) throw new Error(assigneeError.message);
  return {
    exists: true,
    allowed: Boolean(assignee),
    createdBy: ticket.created_by,
  };
}

/**
 * Is this ticket one of `agentSlug`'s own tasks — the agent is its primary
 * assignee or on its assignee list? The gate behind `ownTaskOnly` on the
 * runtime update/delete routes: the `task_manage` every agent carries by
 * default may change only tasks that run that agent. On top of, never instead
 * of, the acting person's own access check.
 */
export async function isTicketAssignedToAgent(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  ticket: { id: string; assignee_agent_id: string | null },
  agentSlug: string | null,
): Promise<boolean> {
  if (!agentSlug) return false;
  const { data: agent, error } = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!agent) return false;
  if (ticket.assignee_agent_id === agent.id) return true;

  const { data: assignee, error: assigneeError } = await admin
    .from("task_ticket_assignees")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("ticket_id", ticket.id)
    .eq("assignee_type", "agent")
    .eq("agent_id", agent.id)
    .maybeSingle();
  if (assigneeError) throw new Error(assigneeError.message);
  return Boolean(assignee);
}
