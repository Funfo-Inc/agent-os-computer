import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import {
  canBroadcastInChannel,
  channelAudienceUserIds,
  channelMemberAgentSlugs,
  isMembersChannel,
  resolveFeedChannelView,
} from "@/lib/feed/access";
import { loadWorkspaceDirectory } from "@/lib/feed/directory";
import { groupAgentAccessRows } from "@/lib/feed/members";
import { runnableMentionAgents } from "@/lib/projects/directory";
import { supabaseAdmin } from "@/lib/supabase/server";
import { hasEmbedMapping } from "@/lib/embed/visitor-server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * Who can be `@`-mentioned in a group (`?channel=<id>`): its people — the
 * whole workspace for a public group, the member list for a members-only one
 * (docs/plans/hq-channels.md amendment §2) — and the agents someone added to
 * it, which is none until one is added by hand. Everyone in the group may
 * mention every agent in it, a private agent its owner added included: being
 * in the group is the grant (`feed/agent-groups.ts`). Without `?channel` it is the
 * workspace directory (every member, every agent the caller may run) that
 * pickers and name lookups use, plus `groupAgents`: the agents that may be
 * offered in group pickers (live public agents and caller-runnable private
 * agents, with canonical sharing metadata for the audience check).
 *
 * `canBroadcast` tells the composer whether to offer `@everyone`: it fans out
 * to the channel's audience for workspace owners/admins — plus a members
 * channel's managers — so it is only suggested where it would do something.
 */
export async function GET(request: NextRequest) {
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const admin = supabaseAdmin();
  const channelId = request.nextUrl.searchParams.get("channel");

  try {
    const directory = await loadWorkspaceDirectory(admin, resolved.access.tenantId);

    let canBroadcast = resolved.access.isAdmin;
    let audienceUserIds: Set<string> | null = null;
    let audienceAgentSlugs: Set<string> | null = null;
    if (channelId) {
      // Non-members get the same 404 a nonexistent channel produces.
      const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
      if (!resolvedView.ok) return resolvedView.response;
      canBroadcast = canBroadcastInChannel(resolved.access, resolvedView.view);
      if (isMembersChannel(resolvedView.view.channel)) {
        const audience = await channelAudienceUserIds(admin, resolvedView.view.channel);
        audienceUserIds = audience === null ? null : new Set(audience);
      }
      audienceAgentSlugs = await channelMemberAgentSlugs(admin, resolvedView.view.channel);
    }

    // An embed visitor is an outside person holding a member account: they
    // can be shown who they may mention, not everyone's email address.
    const visitor = await hasEmbedMapping(resolved.access.tenantId, resolved.access.userId);
    const listed = audienceUserIds
      ? directory.people.filter((person) => audienceUserIds.has(person.userId))
      : directory.people;
    const people = visitor ? listed.map((person) => ({ ...person, email: null })) : listed;
    // Only offer agents this user may wake — mentioning one starts an
    // unattended run of it. In a group those are the agents added to it: the
    // caller is one of its people (`resolveFeedChannelView` above), which is
    // the same gate the send route applies. Outside a group it is the agents
    // the caller may run anywhere (see runnableMentionAgents), so the composer
    // never suggests a private agent the reader has no run access to.
    const agents = audienceAgentSlugs
      ? directory.agents.filter((agent) => audienceAgentSlugs.has(agent.slug))
      : await runnableMentionAgents(directory.agents, resolved.access.tenantId, resolved.access.userId);
    const groupAgentRows = channelId
      ? null
      : await groupAgentAccessRows(
          admin,
          resolved.access.tenantId,
          agents.map((agent) => agent.slug),
        );
    // `callerUserId` rides along so the message list can highlight mentions of
    // the reader without a second round-trip.
    return NextResponse.json(
      {
        people,
        agents,
        callerUserId: resolved.access.userId,
        canBroadcast,
        ...(groupAgentRows
          ? { groupAgents: agents.flatMap((agent) => {
            const access = groupAgentRows.find((row) => row.slug === agent.slug);
            return access && access.status !== "deleted" && (access.run_visibility === "public" || access.run_visibility === "private")
              ? [{ ...agent, id: access.id, runVisibility: access.run_visibility, ownerUserId: access.owner_user_id, runUserIds: access.runUserIds }] : [];
          }) }
          : {}),
      },
      { headers: NO_STORE },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "failed to load members" },
      { status: 500, headers: NO_STORE },
    );
  }
}
