import "server-only";

import type {
  MentionableAgent,
  MentionablePerson,
  ProjectDirectory,
} from "@/lib/projects/directory";
import { supabaseAdmin } from "@/lib/supabase/server";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Who can be `@`-mentioned in the HQ feed: the whole workspace. The feed is
 * public-only (docs/plans/hq-channels.md), so — unlike a project's directory —
 * the audience of every channel is the tenant roster plus every live agent,
 * with the run gate (`runnableMentionAgents`) applied by the mentionables
 * route, exactly as the project route does.
 *
 * Returns the `ProjectDirectory` shape so the shared composer, chips and
 * name-map helpers work unchanged on a third surface.
 */
export async function loadWorkspaceDirectory(
  admin: SupabaseAdmin,
  tenantId: string,
): Promise<ProjectDirectory> {
  const [people, agents] = await Promise.all([
    workspacePeople(admin, tenantId),
    workspaceAgents(admin, tenantId),
  ]);
  return { people, agents };
}

async function workspacePeople(
  admin: SupabaseAdmin,
  tenantId: string,
): Promise<MentionablePerson[]> {
  const { data, error } = await admin
    .from("tenant_members")
    .select("user_id, role")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  return Promise.all(
    ((data ?? []) as { user_id: string; role: string }[]).map(async (row) => {
      try {
        const { data: found } = await admin.auth.admin.getUserById(row.user_id);
        const user = found?.user;
        const meta = (user?.user_metadata ?? {}) as Record<string, unknown>;
        return {
          userId: row.user_id,
          name:
            stringOrNull(meta.username) ??
            stringOrNull(meta.full_name) ??
            stringOrNull(meta.name),
          email: user?.email ?? null,
          avatarUrl: stringOrNull(meta.avatar_url) ?? stringOrNull(meta.picture),
          role: row.role,
        } satisfies MentionablePerson;
      } catch {
        return { userId: row.user_id, name: null, email: null, avatarUrl: null, role: row.role };
      }
    }),
  );
}

async function workspaceAgents(
  admin: SupabaseAdmin,
  tenantId: string,
): Promise<MentionableAgent[]> {
  const { data, error } = await admin
    .from("agents")
    .select("id, slug, name, description, status")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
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
      // The feed has no per-channel roles; "member" keeps the shared
      // MentionableAgent shape satisfied without inventing one.
      role: "member",
    }));
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}
