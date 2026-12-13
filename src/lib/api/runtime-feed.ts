import "server-only";

import { NextResponse } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import { isRuntimeRequestAuthorized } from "@/lib/api/runtime-route-auth";
import { stringValue } from "@/lib/api/runtime-agent-auth";
import { agentGroupIds, userMembersChannelRoles } from "@/lib/feed/access";
import { holdsGrant, type AgentGroupAccessInput } from "@/lib/feed/agent-groups";
import { eligibleGroupAgentSlugs, groupHumanUserIds } from "@/lib/feed/members";
import { supabaseAdmin } from "@/lib/supabase/server";

/**
 * Shared door for the runtime-initiated feed callbacks behind the `group_post` /
 * `group_read` / `group_create` agent tools (docs/plans/hq-channels.md,
 * amendment §3).
 *
 * The per-tenant gateway secret proves the call came from that tenant's
 * runtime, and the calling agent (which exists in that tenant) is the author
 * of record. WHICH groups it reaches is the agent's own standing, not the
 * tenant's: the groups it was added to, plus every public group when it
 * carries the tool as a manual grant (`feed/agent-groups.ts`). The acting user
 * is optional and mostly *adds* ability — mentioning an agent dispatches a
 * run of it, and `@everyone` reaches the group's audience, each gated on the
 * acting human's own access exactly like the human send route — with one
 * narrowing: a members-only group is reachable only on behalf of someone in
 * it. A proactive post with no human behind it can still post into public
 * groups and notify the people it names, but its `@agent` mentions and its
 * `@everyone` stay inert.
 */

export type RuntimeFeedActor = {
  tenantId: string;
  /**
   * The posting agent — author of record for every row these routes write.
   * `runVisibility` and `toolNames` feed which groups it reaches
   * (`runtimeAgentGroupAccess`); `toolNames` is the Supabase mirror, which may
   * still spell the group tools `feed_*`.
   */
  agent: {
    id: string;
    slug: string;
    name: string;
    runVisibility: string | null;
    toolNames: string[];
  };
  /**
   * The human whose authority backs agent-mention dispatch and `@everyone`,
   * when the tool call happened on their behalf (a chat turn, a run they
   * requested). Null for fully unattended posts — and null when the claimed id
   * is not a member of the tenant, which quietly downgrades the post to "no
   * dispatch, no broadcast" instead of failing it.
   */
  actingUserId: string | null;
  /**
   * `background_agent_runs.trigger_kind` of the run making this call, if any.
   * `feed_channel` marks a run that itself started from a feed mention — the
   * depth-1 no-chains guard keys off it.
   */
  triggerKind: string | null;
};

export type RuntimeFeedAuthResult =
  | { ok: true; actor: RuntimeFeedActor }
  | { ok: false; response: NextResponse };

export function runtimeFeedError(error: string, status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

export async function authorizeRuntimeFeedAgent(
  request: Request,
  body: Record<string, unknown> | null,
): Promise<RuntimeFeedAuthResult> {
  const tenantId = stringValue(body?.tenantId);
  const agentSlug = stringValue(body?.agentSlug);
  if (!tenantId) return { ok: false, response: runtimeFeedError("tenantId is required", 400) };
  if (!(await isRuntimeRequestAuthorized(request, tenantId))) {
    return { ok: false, response: runtimeFeedError("unauthorized", 401) };
  }
  if (!agentSlug) {
    return { ok: false, response: runtimeFeedError("agentSlug is required", 400) };
  }

  const admin = supabaseAdmin();
  const { data: agent, error } = await admin
    .from("agents")
    .select("id, slug, name, status, run_visibility, tool_names")
    .eq("tenant_id", tenantId)
    .eq("slug", agentSlug)
    .maybeSingle();
  if (error) return { ok: false, response: runtimeFeedError(error.message, 500) };
  const agentRow = agent as {
    id: string;
    slug: string;
    name: string;
    status: string;
    run_visibility: string | null;
    tool_names: string[] | null;
  } | null;
  if (!agentRow || agentRow.status === "deleted") {
    return { ok: false, response: runtimeFeedError("agent not found", 404) };
  }

  let actingUserId = stringValue(body?.actingUserId);
  if (actingUserId) {
    const { data: membership } = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", tenantId)
      .eq("user_id", actingUserId)
      .maybeSingle();
    // A non-member id (stale context, a user who since left) only loses the
    // dispatch upgrade — the post itself must not fail on it.
    if (!membership) actingUserId = null;
  }

  return {
    ok: true,
    actor: {
      tenantId,
      agent: {
        id: agentRow.id,
        slug: agentRow.slug,
        name: agentRow.name,
        runVisibility: agentRow.run_visibility,
        toolNames: agentRow.tool_names ?? [],
      },
      actingUserId,
      triggerKind: stringValue(body?.triggerKind),
    },
  };
}

/**
 * Everything `agentReachesGroup` needs about this call: the groups the agent
 * was added to, whether it carries the tool as a manual grant (`grantIds`,
 * both spellings), and the members-only groups of the person it is working
 * for — none when there is no person.
 */
export async function runtimeAgentGroupAccess(
  admin: ReturnType<typeof supabaseAdmin>,
  actor: RuntimeFeedActor,
  grantIds: readonly string[],
): Promise<AgentGroupAccessInput> {
  const [agentGroups, actingRoles] = await Promise.all([
    agentGroupIds(admin, actor.tenantId, actor.agent.slug),
    actor.actingUserId
      ? userMembersChannelRoles(admin, actor.tenantId, actor.actingUserId)
      : Promise.resolve(new Map<string, unknown>()),
  ]);
  const privateGroupIds = new Set<string>();
  if (actor.actingUserId && actor.agent.runVisibility === "private" && agentGroups.size > 0) {
    const { data: groups, error } = await admin.from("feed_channels")
      .select("id, tenant_id, visibility, onboarding_owner_user_id")
      .eq("tenant_id", actor.tenantId).eq("visibility", "members")
      .in("id", [...agentGroups]).is("archived_at", null);
    if (error) throw new Error(error.message);
    for (const group of groups ?? []) {
      const humans = await groupHumanUserIds(admin, actor.tenantId, group.id);
      if (humans.includes(actor.actingUserId)
        && (await eligibleGroupAgentSlugs(admin, group, [actor.agent.slug])).has(actor.agent.slug)) {
        privateGroupIds.add(group.id);
      }
    }
  }
  return {
    agentIsPublic: actor.agent.runVisibility === "public",
    agentGroupIds: agentGroups,
    manualGrant: holdsGrant(actor.agent.toolNames, grantIds),
    actingUserGroupIds: new Set(actingRoles.keys()),
    privateGroupIds,
  };
}
