import "server-only";

import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Push agent Project membership to the runtime mirror (docs/architecture/
 * projects.md §5). Supabase is authoritative; after any change to an agent's
 * memberships the control plane recomputes that agent's full snapshot and
 * replaces it on the runtime, so agent tools scope to exactly the right
 * Projects. Only agents are mirrored — human access is enforced control-plane
 * side and never consults the mirror.
 *
 * ARCHIVED Projects are excluded from the snapshot. Archiving is the user's
 * "I'm done with this" gesture, and until it revoked agent access the Project
 * kept injecting its Pages/Tables tools and mounted `projects/<id>/` paths into
 * every member agent's context forever. Filtering here rather than deleting the
 * `project_members` rows keeps it reversible: restoring the Project and
 * re-syncing hands the same memberships back.
 *
 * Best-effort: the mirror also refreshes on runtime boot, and the runtime side
 * fails closed (a missed push denies access, never leaks it).
 */
export async function syncAgentProjectMembership(
  tenantId: string,
  agentSlugs: string[],
): Promise<void> {
  const slugs = [...new Set(agentSlugs.filter((s) => s && s.trim().length > 0))];
  if (slugs.length === 0) return;

  // `!inner` + the archived filter makes this an inner join on live Projects:
  // a membership whose Project is archived simply isn't in the snapshot.
  const { data } = await supabaseAdmin()
    .from("project_members")
    .select("agent_slug, project_id, role, task_projects!inner(archived_at)")
    .eq("tenant_id", tenantId)
    .eq("member_kind", "agent")
    .is("task_projects.archived_at", null)
    .in("agent_slug", slugs);

  // Seed every requested agent with an empty list so one removed from all its
  // Projects gets an explicit empty snapshot (its access is actually revoked).
  const byAgent = new Map<string, { project_id: string; role: string }[]>();
  for (const slug of slugs) byAgent.set(slug, []);
  for (const row of data ?? []) {
    if (!row.agent_slug) continue;
    byAgent.get(row.agent_slug)?.push({ project_id: row.project_id, role: row.role });
  }

  const agents = [...byAgent.entries()].map(([agent_slug, memberships]) => ({
    agent_slug,
    memberships,
  }));

  try {
    await tenantRuntimeFetch(tenantId, "/v1/project-membership/sync", {
      method: "POST",
      body: JSON.stringify({ agents }),
      passive: false,
    });
  } catch {
    // Swallow — see the best-effort note above.
  }
}

/**
 * Re-push every agent member of ONE Project.
 *
 * The membership rows didn't change — the Project's archived state did — so
 * this recomputes each member agent's snapshot and lets the filter above do
 * the work: archiving drops the Project from their tools, restoring hands it
 * back. Call it on both transitions.
 */
export async function syncProjectAgentMembers(
  tenantId: string,
  projectId: string,
): Promise<void> {
  const { data } = await supabaseAdmin()
    .from("project_members")
    .select("agent_slug")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .eq("member_kind", "agent");

  const slugs = (data ?? [])
    .map((row) => row.agent_slug)
    .filter((slug): slug is string => typeof slug === "string" && slug.length > 0);
  if (slugs.length === 0) return;
  await syncAgentProjectMembership(tenantId, slugs);
}
