import "server-only";

import { canRunAgentSync, loadCallerAgentGrants, type TenantRole } from "@/lib/agents/run-access";
import type { MentionableAgent, MentionablePerson } from "@/lib/projects/directory";
import { supabaseAdmin } from "@/lib/supabase/server";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Who can be `@`-mentioned in a ticket's discussion channel.
 *
 * Same shape as the project directory (`src/lib/projects/directory.ts`) so the
 * composer, the mention chips and the kickoff prompt share one definition of a
 * mentionable principal — only the membership rule differs:
 *
 *  - **People = whoever can already open the ticket.** `canAccessTicket` lets in
 *    the creator and explicitly assigned users. Offering
 *    anyone else would notify someone about a ticket they cannot read, which is
 *    the same trap the project directory avoids by staying inside the project.
 *  - **Agents = every live agent in the workspace**, filtered by run access at
 *    the call site (`runnableTicketAgents`). Mentioning an agent runs it, which
 *    is exactly what assigning it to the ticket already does — so it gets the
 *    same gate, not a stricter one.
 */
export type TicketDirectory = {
  people: MentionablePerson[];
  agents: MentionableAgent[];
};

export async function loadTicketDirectory(
  admin: SupabaseAdmin,
  tenantId: string,
  ticketId: string,
): Promise<TicketDirectory> {
  const [people, agents] = await Promise.all([
    loadTicketPeople(admin, tenantId, ticketId),
    loadTenantAgents(admin, tenantId),
  ]);
  return { people, agents };
}

/**
 * The agents the acting user may actually RUN, which is the set the composer is
 * allowed to suggest and the POST route is allowed to wake. Kept out of
 * `loadTicketDirectory` for the same reason the project version keeps it out:
 * the unfiltered list still has to supply display names, or an already-posted
 * mention of an agent you can't run would render as a raw slug.
 */
export function runnableTicketAgents(
  agents: MentionableAgent[],
  userId: string,
  callerRole: TenantRole,
  grantedAgentIds: Set<string>,
  runFields: ReadonlyMap<string, { run_visibility: string | null; owner_user_id: string | null }>,
): MentionableAgent[] {
  return agents.filter((agent) => {
    const fields = runFields.get(agent.agentId);
    if (!fields) return false;
    return canRunAgentSync(
      { id: agent.agentId, ...fields },
      userId,
      grantedAgentIds,
      callerRole,
    );
  });
}

/**
 * One round-trip for everything `runnableTicketAgents` needs — the caller's
 * explicit grants plus each agent's run fields — so filtering a workspace-sized
 * roster doesn't fan out into one `canRunAgentById` query per agent.
 */
export async function loadTicketAgentRunAccess(
  admin: SupabaseAdmin,
  tenantId: string,
  userId: string,
): Promise<{
  grants: Set<string>;
  runFields: Map<string, { run_visibility: string | null; owner_user_id: string | null }>;
}> {
  const [grants, { data }] = await Promise.all([
    loadCallerAgentGrants(tenantId, userId),
    admin
      .from("agents")
      .select("id, run_visibility, owner_user_id")
      .eq("tenant_id", tenantId),
  ]);
  const runFields = new Map<string, { run_visibility: string | null; owner_user_id: string | null }>();
  for (const row of (data ?? []) as {
    id: string;
    run_visibility: string | null;
    owner_user_id: string | null;
  }[]) {
    runFields.set(row.id, { run_visibility: row.run_visibility, owner_user_id: row.owner_user_id });
  }
  return { grants, runFields };
}

async function loadTicketPeople(
  admin: SupabaseAdmin,
  tenantId: string,
  ticketId: string,
): Promise<MentionablePerson[]> {
  const [{ data: ticket }, { data: assignees }, { data: members }] = await Promise.all([
    admin
      .from("task_tickets")
      .select("created_by, assignee_user_id")
      .eq("tenant_id", tenantId)
      .eq("id", ticketId)
      .maybeSingle(),
    admin
      .from("task_ticket_assignees")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .eq("ticket_id", ticketId)
      .eq("assignee_type", "user"),
    admin.from("tenant_members").select("user_id, role").eq("tenant_id", tenantId),
  ]);

  const roles = new Map<string, string>();
  for (const row of (members ?? []) as { user_id: string; role: string | null }[]) {
    roles.set(row.user_id, row.role ?? "member");
  }

  const visible = new Set<string>();
  const row = ticket as { created_by: string | null; assignee_user_id: string | null } | null;
  if (row?.created_by) visible.add(row.created_by);
  if (row?.assignee_user_id) visible.add(row.assignee_user_id);
  for (const assignee of (assignees ?? []) as { user_id: string | null }[]) {
    if (assignee.user_id) visible.add(assignee.user_id);
  }

  // A creator or assignee who has since left the workspace can no longer read
  // the ticket, so they are not mentionable either.
  return hydratePeople(
    admin,
    Array.from(visible).filter((userId) => roles.has(userId)),
    roles,
  );
}

async function hydratePeople(
  admin: SupabaseAdmin,
  userIds: string[],
  roles: Map<string, string>,
): Promise<MentionablePerson[]> {
  return Promise.all(
    userIds.map(async (userId) => {
      const role = roles.get(userId) ?? "member";
      try {
        const { data } = await admin.auth.admin.getUserById(userId);
        const user = data?.user;
        const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
        return {
          userId,
          name:
            stringOrNull(meta.username) ??
            stringOrNull(meta.full_name) ??
            stringOrNull(meta.name),
          email: user?.email ?? null,
          avatarUrl: stringOrNull(meta.avatar_url),
          role,
        } satisfies MentionablePerson;
      } catch {
        return { userId, name: null, email: null, avatarUrl: null, role };
      }
    }),
  );
}

async function loadTenantAgents(
  admin: SupabaseAdmin,
  tenantId: string,
): Promise<MentionableAgent[]> {
  const { data } = await admin
    .from("agents")
    .select("id, slug, name, description, status")
    .eq("tenant_id", tenantId)
    .order("name", { ascending: true });
  return ((data ?? []) as {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    status: string;
  }[])
    .filter((agent) => agent.status !== "deleted")
    .map((agent) => ({
      agentId: agent.id,
      slug: agent.slug,
      name: agent.name,
      description: agent.description,
      // Ticket agents have no per-ticket role the way project members do; the
      // field exists so the directory shape stays interchangeable.
      role: "agent",
    }));
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
