import "server-only";

import { after } from "next/server";

import { eligibleGroupAgentSlugs } from "@/lib/feed/members";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Agent group membership, as the runtime needs it: the runtime attaches the
 * group tools (`group_read` / `group_post`) to any agent in at least one
 * group — being added to a group is the grant.
 *
 * Two ways it reaches the runtime, both carrying full per-agent lists
 * computed here from Supabase (authoritative):
 * - a PUSH after every change (`/v1/group-membership/sync`), scheduled after
 *   the response so nobody adding an agent waits on a sleeping agent computer
 *   to wake;
 * - a PULL on every runtime boot (`/api/runtime/feed/memberships`), which is
 *   what repairs a push that never landed — including every change made while
 *   the tenant still ran an image without the sync endpoint.
 *
 * The snapshot counts only live groups (archived ones hand nothing out,
 * restoring hands it back) and only agents each group may hold as it is now
 * (`agentMayJoinGroup`: public agents, and in a members-only group a private
 * agent whose owner is in it or that every person in it can already run).
 *
 * The runtime copy decides only whether the tools are ATTACHED. Which groups
 * a call may reach is re-decided here on every call (`feed/agent-groups.ts`),
 * so a stale copy can at worst leave an agent without tools, never reaching a
 * group it has left.
 */

/**
 * Each agent's live groups. With `agentSlugs`, exactly those agents — every
 * one present, an empty list meaning "in no group" so a removal actually
 * takes the tools away. Without, every agent in any group in the tenant.
 */
export async function groupMembershipSnapshot(
  tenantId: string,
  agentSlugs?: readonly string[],
): Promise<Map<string, string[]>> {
  const admin = supabaseAdmin();
  // `!inner` + the archived filter makes this an inner join on live groups.
  let query = admin
    .from("feed_channel_members")
    .select("agent_slug, channel_id, feed_channels!inner(archived_at)")
    .eq("tenant_id", tenantId)
    .eq("member_kind", "agent")
    .is("feed_channels.archived_at", null);
  if (agentSlugs) query = query.in("agent_slug", [...agentSlugs]);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { agent_slug: string | null; channel_id: string }[];

  const slugs = agentSlugs
    ? [...agentSlugs]
    : [...new Set(rows.map((row) => row.agent_slug).filter((slug): slug is string => !!slug))];
  const groupIds = [...new Set(rows.map((row) => row.channel_id))];
  const groups = groupIds.length > 0
    ? await admin.from("feed_channels").select("id, tenant_id, visibility, onboarding_owner_user_id").eq("tenant_id", tenantId).in("id", groupIds)
    : { data: [], error: null };
  if (groups.error) throw new Error(groups.error.message);
  const eligible = new Map<string, Set<string>>();
  for (const group of groups.data ?? []) eligible.set(group.id, await eligibleGroupAgentSlugs(admin, group, slugs));
  const byAgent = new Map<string, string[]>(slugs.map((slug) => [slug, []]));
  for (const row of rows) {
    if (!row.agent_slug || !eligible.get(row.channel_id)?.has(row.agent_slug)) continue;
    byAgent.get(row.agent_slug)?.push(row.channel_id);
  }
  return byAgent;
}

/** The wire shape both the push and the pull carry. */
export function groupMembershipPayload(snapshot: Map<string, string[]>) {
  return {
    agents: [...snapshot.entries()].map(([agent_slug, group_ids]) => ({ agent_slug, group_ids })),
  };
}

/** Push these agents' lists now. Best-effort: the boot pull repairs a miss. */
export async function syncAgentGroupMembership(
  tenantId: string,
  agentSlugs: readonly string[],
): Promise<void> {
  const slugs = [...new Set(agentSlugs.filter((slug) => slug && slug.trim().length > 0))];
  if (slugs.length === 0) return;
  try {
    const snapshot = await groupMembershipSnapshot(tenantId, slugs);
    await tenantRuntimeFetch(tenantId, "/v1/group-membership/sync", {
      method: "POST",
      body: JSON.stringify(groupMembershipPayload(snapshot)),
      passive: false,
    });
  } catch {
    // Swallow — see the best-effort note above.
  }
}

/** Push these agents' lists once the response has gone out. */
export function scheduleAgentGroupSync(tenantId: string, agentSlugs: readonly string[]): void {
  if (agentSlugs.length === 0) return;
  after(() => syncAgentGroupMembership(tenantId, agentSlugs));
}

/**
 * Every agent in ONE group — for a change to the group itself (archive,
 * restore, delete) rather than to its roster. Delete reads these before the
 * rows cascade away.
 */
export async function groupAgentSlugs(tenantId: string, channelId: string): Promise<string[]> {
  const { data } = await supabaseAdmin()
    .from("feed_channel_members")
    .select("agent_slug")
    .eq("tenant_id", tenantId)
    .eq("channel_id", channelId)
    .eq("member_kind", "agent");
  return ((data ?? []) as { agent_slug: string | null }[])
    .map((row) => row.agent_slug)
    .filter((slug): slug is string => !!slug);
}

/**
 * Re-evaluate groups after a visibility change. Preserve the explicit roster
 * choice: unavailable memberships become inert until access is restored or a
 * person removes the agent. Runtime callbacks check current access on every call.
 * The historical export name is kept for existing callers.
 */
export async function removeAgentFromGroups(tenantId: string, agentSlug: string): Promise<void> {
  scheduleAgentGroupSync(tenantId, [agentSlug]);
}
