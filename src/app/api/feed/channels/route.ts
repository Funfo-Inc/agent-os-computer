import { NextResponse, type NextRequest } from "next/server";

import { isLocalEdition } from "@/lib/local-edition";
import { canManageChannel, NO_STORE, resolveFeedAccess } from "@/lib/api/feed";
import {
  isMembersChannel,
  userMembersChannelRoles,
  type FeedChannelMemberRole,
} from "@/lib/feed/access";
import {
  ensureDefaultFeedChannel,
  feedChannelSlug,
  uniqueFeedChannelSlug,
} from "@/lib/feed/channels";
import { scheduleAgentGroupSync } from "@/lib/api/group-membership";
import {
  groupAgentSharingProblems,
  shareAgentsInALocalEdition,
  initialFeedMemberRows,
  memberRefList,
  unknownFeedMemberRefs,
} from "@/lib/feed/members";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export type FeedChannelPayload = FeedChannelRow & {
  /** Whether activity landed after the caller last viewed the channel. */
  has_unread: boolean;
  last_read_at?: string | null;
  notification_mode?: string;
  /** The caller's membership role on a members channel; null on public ones. */
  member_role: FeedChannelMemberRole | null;
  /** Whether the caller may rename/purpose/archive it and manage its members. */
  can_manage: boolean;
  /**
   * Whether the caller may delete it outright — narrower than `can_manage`,
   * which a members channel's managers also get. Creator or workspace admin.
   */
  can_delete: boolean;
};

/**
 * The workspace's feed channels (docs/plans/hq-channels.md). Any member sees
 * every public channel; a members channel appears only in its members' lists
 * (amendment §2). Any member may create a channel (opened up 2026-09-28 — see
 * POST below). Renaming/archiving stays the creator or a workspace owner/admin
 * (the [channelId] route).
 */
export async function GET(request: NextRequest) {
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const includeArchived = request.nextUrl.searchParams.get("archived") === "1";
  const admin = supabaseAdmin();
  const listChannels = () => {
    let query = admin
      .from("feed_channels")
      .select("*")
      .eq("tenant_id", resolved.access.tenantId)
      .order("is_default", { ascending: false })
      .order("slug", { ascending: true });
    if (!includeArchived) query = query.is("archived_at", null);
    return query;
  };

  // The list and the caller's own rows don't depend on each other — one round
  // trip for all three instead of one each (this route paints the sidebar).
  const [listed, memberRoles, readState] = await Promise.all([
    listChannels(),
    userMembersChannelRoles(admin, resolved.access.tenantId, resolved.access.userId),
    lastReadByChannel(admin, resolved.access.tenantId, resolved.access.userId),
  ]);
  let { data, error } = listed;
  // Self-heal: tenants created through any path get their `general` channel on
  // first read, so the feed is never empty-by-accident. Only a list without it
  // pays the extra round trips.
  if (!isLocalEdition() && !error && !(data ?? []).some((channel) => channel.is_default)) {
    await ensureDefaultFeedChannel(admin, resolved.access.tenantId);
    ({ data, error } = await listChannels());
  }
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  // Members channels exist only for their member set — a non-member's list
  // must not reveal them (docs/plans/hq-channels.md amendment §2).
  const channels = ((data ?? []) as FeedChannelRow[]).filter(
    (channel) => (!channel.onboarding_owner_user_id || channel.onboarding_owner_user_id === resolved.access.userId)
      && (!isMembersChannel(channel) || memberRoles.has(channel.id)),
  );
  const { data: states, error: stateError } = await admin.rpc("feed_navigation_state", {
    p_tenant: resolved.access.tenantId, p_user: resolved.access.userId, p_channels: channels.map(c => c.id),
  });
  // Expand/contract: navigation still opens before the additive migration is applied.
  if (stateError && stateError.code !== "PGRST202" && stateError.code !== "42883") {
    return NextResponse.json({ error: stateError.message }, { status: 500, headers: NO_STORE });
  }
  const byChannel = new Map((states ?? []).map(state => [state.channel_id, state]));
  return NextResponse.json(
    {
      channels: channels.map((channel) => {
        const memberRole = memberRoles.get(channel.id) ?? null;
        return {
          ...channel,
          has_unread: byChannel.get(channel.id)?.has_unread ?? hasUnread(channel, readState.get(channel.id) ?? null),
          last_read_at: byChannel.get(channel.id)?.last_read_at ?? readState.get(channel.id) ?? null,
          notification_mode: byChannel.get(channel.id)?.notification_mode ?? "mentions",
          member_role: memberRole,
          can_manage: canManageChannel(resolved.access, channel) || memberRole === "manager",
          can_delete: !channel.is_default && !channel.onboarding_owner_user_id && canManageChannel(resolved.access, channel),
        };
      }) satisfies FeedChannelPayload[],
    },
    { headers: NO_STORE },
  );
}

export async function POST(request: NextRequest) {
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;
  // Any member of the agent computer may create a group (opened up
  // 2026-09-28; the amendment §1 had it owner/admin-only). The creator can
  // manage what they made — `canManageChannel` answers creator-or-admin —
  // and the agent checks below still guard who a group can hold. Agents
  // keep their own governed lane — the `group_create` tool, granted per
  // agent by tool attachment — which lands on a runtime-gateway route, not
  // here.
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const name = text(body.name, 60);
  if (!name) {
    return NextResponse.json({ error: "name is required" }, { status: 400, headers: NO_STORE });
  }
  const purpose = text(body.purpose, 300);
  // Visibility is a create-time choice (amendment §2): public as before, or
  // members — an explicit audience whose first member is the creator, seeded
  // as manager. There is no later toggle; an audience decision made once is a
  // promise to the people who posted under it.
  const visibility = body.visibility == null ? "public" : body.visibility;
  if (visibility !== "public" && visibility !== "members") {
    return NextResponse.json(
      { error: "visibility must be 'public' or 'members'" },
      { status: 400, headers: NO_STORE },
    );
  }

  // The rest of the audience, picked in the same breath as the channel. A
  // members channel that starts empty is a channel nobody but its creator can
  // see, so the first roster belongs on the create call rather than a
  // follow-up to the members route — one request, one rollback, one audience.
  // They join as plain members; promotion is the members route's job. Agents
  // join only when picked (either kind of group), never as someone's
  // entourage — being in a group is what hands an agent the group tools.
  const userIds = memberRefList(body.user_ids);
  const agentSlugs = memberRefList(body.agent_slugs);
  if (visibility === "public" && userIds.length > 0) {
    return NextResponse.json(
      { error: "a public group already includes everyone — pick agents only" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();

  // Validated before the channel row exists: an unknown ref is the caller's
  // typo, and refusing up front beats creating a channel only to roll it back.
  const unknown = await unknownFeedMemberRefs(admin, resolved.access.tenantId, {
    userIds,
    agentSlugs,
  });
  if (unknown.length > 0) {
    return NextResponse.json(
      { error: `not in this agent computer: ${unknown.join(", ")}` },
      { status: 400, headers: NO_STORE },
    );
  }
  // A local edition's one person has no access page to share an agent from.
  await shareAgentsInALocalEdition(admin, resolved.access.tenantId, agentSlugs, visibility);
  // The creator is adding every agent picked here, so their own private
  // agents join a members-only group as they are (`feed/agent-groups.ts`).
  const agentsNeedingSharing = await groupAgentSharingProblems(admin, resolved.access.tenantId, agentSlugs, {
    visibility,
    humanUserIds: visibility === "members" ? [resolved.access.userId, ...userIds] : [],
  }, { userId: resolved.access.userId, slugs: agentSlugs });
  if (agentsNeedingSharing.length > 0) {
    return NextResponse.json({ error: "A private agent joins a members-only group when its owner adds it, or when every group member can already run it. Public groups accept only agents shared with everyone.", agentsNeedingSharing }, { status: 409, headers: NO_STORE });
  }

  const slug = await uniqueFeedChannelSlug(
    admin,
    resolved.access.tenantId,
    feedChannelSlug(name),
  );
  const { data, error } = await admin
    .from("feed_channels")
    .insert({
      tenant_id: resolved.access.tenantId,
      slug,
      name,
      purpose,
      visibility,
      created_by: resolved.access.userId,
    })
    .select("*")
    .single();
  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "failed to create group" },
      { status: 500, headers: NO_STORE },
    );
  }
  const channel = data as FeedChannelRow;

  const seedRows = initialFeedMemberRows({
    tenantId: resolved.access.tenantId,
    channelId: channel.id,
    creatorUserId: visibility === "members" ? resolved.access.userId : null,
    userIds,
    agentSlugs,
  });
  if (seedRows.length > 0) {
    const { error: memberError } = await admin.from("feed_channel_members").insert(seedRows);
    if (memberError) {
      // A members channel with no members would be reachable by nobody — and a
      // half-seeded roster is an audience nobody chose. One insert, so this is
      // all-or-nothing: roll the channel back and let the caller retry cleanly.
      await admin
        .from("feed_channels")
        .delete()
        .eq("tenant_id", resolved.access.tenantId)
        .eq("id", channel.id);
      return NextResponse.json(
        { error: memberError.message },
        { status: 500, headers: NO_STORE },
      );
    }
  }
  scheduleAgentGroupSync(resolved.access.tenantId, agentSlugs);

  return NextResponse.json(
    {
      channel: {
        ...channel,
        has_unread: false,
        member_role: visibility === "members" ? "manager" : null,
        can_manage: true,
        can_delete: true,
      } satisfies FeedChannelPayload,
    },
    { status: 201, headers: NO_STORE },
  );
}

/**
 * The dot, not a count: a channel is unread when something landed after the
 * caller last viewed it (or ever, if they never have). `last_message_at` is
 * the denormalized stamp every post already bumps, so this needs no message
 * scan; "you posted last" resolves itself because posting happens on a
 * channel you have open, which marks it read.
 */
function hasUnread(channel: FeedChannelRow, lastReadAt: string | null): boolean {
  if (!channel.last_message_at) return false;
  if (!lastReadAt) return true;
  return channel.last_message_at > lastReadAt;
}

async function lastReadByChannel(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  userId: string,
): Promise<Map<string, string>> {
  const { data } = await admin
    .from("feed_read_state")
    .select("channel_id, last_read_at")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId);
  return new Map(
    ((data ?? []) as { channel_id: string; last_read_at: string }[]).map((row) => [
      row.channel_id,
      row.last_read_at,
    ]),
  );
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : null;
}
