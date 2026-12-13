import "server-only";

import { canRunAgentById } from "@/lib/agents/run-access";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { TaskTicketAssigneeType } from "@/lib/supabase/types";

/**
 * Resolve the assignees an agent tool asked for into the shape `task_tickets`
 * and `task_ticket_assignees` store (docs/architecture/projects.md §9.1).
 *
 * Two jobs the UI does not need:
 *
 *  - **Slugs, not uuids.** Agents know each other by slug (`agent_list`), while
 *    the ticket columns hold `agents.id`. Tools take slugs and this resolves
 *    them, so the model never has to carry a uuid it cannot verify.
 *  - **The run-access check, preserved.** Assigning a ticket to an agent
 *    schedules a run of that agent, so `POST /api/tasks` requires the creator
 *    to pass `canRunAgentById` for every agent they assign. That check is the
 *    only thing stopping a member from running a private agent indirectly
 *    through a task, and it is enforced here against the ACTING USER — never
 *    the calling agent, which would let an agent launder access it was given.
 */

export type AssigneeTarget = { type: TaskTicketAssigneeType; id: string };

export type ResolvedAssignees = {
  targets: AssigneeTarget[];
  /** Primary assignee columns on `task_tickets`; agents win when both are set. */
  assigneeType: TaskTicketAssigneeType;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
};

export type ResolveResult =
  | { ok: true; resolved: ResolvedAssignees }
  | { ok: false; status: number; error: string };

export async function resolveRuntimeAssignees(opts: {
  tenantId: string;
  actingUserId: string;
  tenantRole: "owner" | "admin" | "member";
  userIds: readonly string[];
  agentSlugs: readonly string[];
}): Promise<ResolveResult> {
  const admin = supabaseAdmin();
  const userIds = [...new Set(opts.userIds.filter(Boolean))];
  const agentSlugs = [...new Set(opts.agentSlugs.filter(Boolean))];

  if (userIds.length > 0) {
    const { data, error } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", opts.tenantId)
      .in("user_id", userIds);
    if (error) return { ok: false, status: 500, error: error.message };
    const found = new Set((data ?? []).map((row) => row.user_id as string));
    const missing = userIds.filter((id) => !found.has(id));
    if (missing.length > 0) {
      return {
        ok: false,
        status: 400,
        error: `not members of this agent computer: ${missing.join(", ")}. Use member_list for valid user_ids.`,
      };
    }
  }

  const agentIdBySlug = new Map<string, string>();
  if (agentSlugs.length > 0) {
    const { data, error } = await admin
      .from("agents")
      .select("id, slug")
      .eq("tenant_id", opts.tenantId)
      .in("slug", agentSlugs);
    if (error) return { ok: false, status: 500, error: error.message };
    for (const row of data ?? []) agentIdBySlug.set(row.slug as string, row.id as string);
    const missing = agentSlugs.filter((slug) => !agentIdBySlug.has(slug));
    if (missing.length > 0) {
      return {
        ok: false,
        status: 404,
        error: `no such agent: ${missing.join(", ")}. Use agent_list for valid slugs.`,
      };
    }

    for (const slug of agentSlugs) {
      const agentId = agentIdBySlug.get(slug)!;
      const allowed = await canRunAgentById(
        opts.tenantId,
        agentId,
        opts.actingUserId,
        opts.tenantRole,
      );
      if (!allowed) {
        return {
          ok: false,
          status: 403,
          error: `the person you are helping cannot assign work to \`${slug}\` — assigning a ticket to an agent schedules a run of it, and they do not have access to run that agent.`,
        };
      }
    }
  }

  const targets: AssigneeTarget[] = [
    ...userIds.map((id) => ({ type: "user" as const, id })),
    ...agentSlugs.map((slug) => ({ type: "agent" as const, id: agentIdBySlug.get(slug)! })),
  ];

  // Mirrors the UI routes: the first agent (if any) is the primary assignee —
  // it is the one the scheduler actually runs — otherwise the first user.
  const primaryAgentId = targets.find((t) => t.type === "agent")?.id ?? null;
  const primaryUserId = targets.find((t) => t.type === "user")?.id ?? null;

  return {
    ok: true,
    resolved: {
      targets,
      assigneeType: primaryAgentId ? "agent" : "user",
      assigneeAgentId: primaryAgentId,
      assigneeUserId: primaryAgentId ? null : primaryUserId,
    },
  };
}

/** Rows for `task_ticket_assignees` for one ticket. */
export function assigneeRowsFor(
  tenantId: string,
  ticketId: string,
  targets: readonly AssigneeTarget[],
): {
  tenant_id: string;
  ticket_id: string;
  assignee_type: TaskTicketAssigneeType;
  user_id: string | null;
  agent_id: string | null;
}[] {
  return targets.map((target) => ({
    tenant_id: tenantId,
    ticket_id: ticketId,
    assignee_type: target.type,
    user_id: target.type === "user" ? target.id : null,
    agent_id: target.type === "agent" ? target.id : null,
  }));
}
