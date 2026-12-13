import "server-only";

import {
  filterRunnableAgents,
  type AgentRunAccessFields,
  type TenantRole,
} from "@/lib/agents/run-access";
import { supabaseAdmin } from "@/lib/supabase/server";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Who can be `@`-mentioned in a project's discussion: exactly the project's
 * members, humans and agents alike (docs/plans/project-communication.md).
 * One directory serves the composer's autocomplete, the message renderer's
 * chips, and the prompt handed to a mentioned agent, so all three agree on
 * names.
 */
export type MentionablePerson = {
  userId: string;
  name: string | null;
  email: string | null;
  avatarUrl: string | null;
  role: string;
};

export type MentionableAgent = {
  agentId: string;
  slug: string;
  name: string;
  description: string | null;
  role: string;
};

export type ProjectDirectory = {
  people: MentionablePerson[];
  agents: MentionableAgent[];
};

type RunAs = { userId: string; tenantRole: TenantRole };

export async function loadProjectDirectory(
  admin: SupabaseAdmin,
  tenantId: string,
  projectId: string,
  runAs?: RunAs,
): Promise<ProjectDirectory> {
  const { data: members, error } = await admin
    .from("project_members")
    .select("member_kind, user_id, agent_slug, role")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const rows = (members ?? []) as {
    member_kind: string;
    user_id: string | null;
    agent_slug: string | null;
    role: string;
  }[];

  const userRoles = new Map<string, string>();
  for (const row of rows) {
    if (row.member_kind === "user" && row.user_id) userRoles.set(row.user_id, row.role);
  }
  const agentRoles = new Map<string, string>();
  for (const row of rows) {
    if (row.member_kind === "agent" && row.agent_slug) {
      agentRoles.set(row.agent_slug, row.role);
    }
  }

  const [people, agents] = await Promise.all([
    hydratePeople(admin, userRoles),
    hydrateAgents(admin, tenantId, agentRoles, runAs),
  ]);
  return { people, agents };
}

async function hydratePeople(
  admin: SupabaseAdmin,
  roles: Map<string, string>,
): Promise<MentionablePerson[]> {
  return Promise.all(
    Array.from(roles.entries()).map(async ([userId, role]) => {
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

async function hydrateAgents(
  admin: SupabaseAdmin,
  tenantId: string,
  roles: Map<string, string>,
  runAs?: RunAs,
): Promise<MentionableAgent[]> {
  const slugs = Array.from(roles.keys());
  if (slugs.length === 0) return [];
  const { data } = await admin
    .from("agents")
    .select("id, slug, name, description, status, run_visibility, owner_user_id")
    .eq("tenant_id", tenantId)
    .in("slug", slugs);
  const existing = ((data ?? []) as (AgentRunAccessFields & {
    id: string;
    slug: string;
    name: string;
    description: string | null;
    status: string;
  })[])
    // A membership row can outlive the agent (deleted, or not yet created);
    // only agents that actually exist are mentionable.
    .filter((agent) => agent.status !== "deleted");
  const agents = runAs
    ? await filterRunnableAgents(existing, tenantId, runAs.userId, runAs.tenantRole)
    : existing;
  return agents.map((agent) => ({
    agentId: agent.id,
    slug: agent.slug,
    name: agent.name,
    description: agent.description,
    role: roles.get(agent.slug) ?? "viewer",
  }));
}

/**
 * The mentionable agents the acting user is actually allowed to RUN.
 *
 * `@agent` in a topic launches an unattended run of that agent, exactly like
 * assigning it a ticket does — so it needs the same gate. `runtime-assignees.ts`
 * states the rule: `canRunAgentById` "is the only thing stopping a member from
 * running a private agent indirectly", enforced against the ACTING USER. Project
 * membership alone is not that check: someone else's private agent can be a
 * member of a Project you can also reach.
 *
 * `loadProjectDirectory` stays unfiltered unless a caller explicitly supplies
 * `runAs`: historic mention rendering still needs names of agents the reader
 * cannot run. The mentionables endpoint filters while hydrating instead, so it
 * doesn't read the same agents twice.
 */
export async function runnableMentionAgents(
  agents: MentionableAgent[],
  tenantId: string,
  userId: string,
): Promise<MentionableAgent[]> {
  if (agents.length === 0) return [];
  const { data } = await supabaseAdmin()
    .from("agents")
    .select("id, run_visibility, owner_user_id")
    .eq("tenant_id", tenantId)
    .in("id", agents.map((agent) => agent.agentId));
  const allowed = await filterRunnableAgents(data ?? [], tenantId, userId);
  const ids = new Set(allowed.map((agent) => agent.id));
  return agents.filter((agent) => ids.has(agent.agentId));
}

/** `user:<id>` / `agent:<slug>` → display name for `mentionsToPlainText`. */
export function directoryNameMap(directory: ProjectDirectory): Map<string, string> {
  const names = new Map<string, string>();
  for (const person of directory.people) {
    names.set(`user:${person.userId}`, person.name ?? person.email ?? person.userId.slice(0, 8));
  }
  for (const agent of directory.agents) {
    names.set(`agent:${agent.slug}`, agent.name || agent.slug);
  }
  return names;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
