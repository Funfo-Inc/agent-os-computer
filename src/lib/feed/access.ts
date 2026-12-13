import "server-only";

import { NextResponse } from "next/server";

import { NO_STORE, canManageChannel, type FeedAccess } from "@/lib/api/feed";
import { loadFeedChannel } from "@/lib/feed/channels";
import { eligibleGroupAgentSlugs } from "@/lib/feed/members";
import { isMembersChannel } from "@/lib/feed/visibility";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelMemberRow, FeedChannelRow } from "@/lib/supabase/types";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Channel-audience resolution for members-only channels
 * (docs/plans/hq-channels.md, amendment §2).
 *
 * A public channel's audience is the whole workspace — exactly as before, no
 * membership rows. A members channel's audience is its `feed_channel_members`
 * set (users and agents, roles manager | member), and non-members must not
 * see that the channel exists: every "not visible" outcome here reads as the
 * same 404 a nonexistent channel produces.
 */

export type FeedChannelMemberRole = "manager" | "member";

export type FeedChannelView = {
  channel: FeedChannelRow;
  /**
   * The caller's membership role on a members channel. Null on public
   * channels (there are no rows) — never treat null as "no access": on a
   * public channel it means "everyone".
   */
  memberRole: FeedChannelMemberRole | null;
};

// Re-exported so the route modules that already import it from here keep
// working; the rule itself lives in a leaf both this and the run-transcript
// reader can share (`feed/visibility.ts`).
export { isMembersChannel };

function notFound(): NextResponse {
  return NextResponse.json({ error: "group not found" }, { status: 404, headers: NO_STORE });
}

function roleOf(row: Pick<FeedChannelMemberRow, "role"> | null): FeedChannelMemberRole | null {
  return row?.role === "manager" || row?.role === "member" ? row.role : null;
}

/**
 * Load a channel as the calling user sees it. A members channel the caller
 * doesn't belong to resolves exactly like a channel that doesn't exist.
 * Every channel-scoped feed route starts here.
 */
export async function resolveFeedChannelView(
  admin: SupabaseAdmin,
  access: FeedAccess,
  channelId: string,
): Promise<{ ok: true; view: FeedChannelView } | { ok: false; response: NextResponse }> {
  const channel = await loadFeedChannel(admin, access.tenantId, channelId);
  if (!channel) return { ok: false, response: notFound() };
  if (channel.onboarding_owner_user_id && channel.onboarding_owner_user_id !== access.userId) return { ok: false, response: notFound() };
  if (!isMembersChannel(channel)) return { ok: true, view: { channel, memberRole: null } };

  const { data } = await admin
    .from("feed_channel_members")
    .select("role")
    .eq("tenant_id", access.tenantId)
    .eq("channel_id", channel.id)
    .eq("member_kind", "user")
    .eq("user_id", access.userId)
    .maybeSingle();
  const memberRole = roleOf(data as Pick<FeedChannelMemberRow, "role"> | null);
  if (!memberRole) return { ok: false, response: notFound() };
  return { ok: true, view: { channel, memberRole } };
}

/**
 * Rename / purpose / archive / member management: the creator or a workspace
 * owner/admin (as shipped), extended by the amendment to a members channel's
 * managers.
 */
export function canManageFeedChannel(access: FeedAccess, view: FeedChannelView): boolean {
  if (view.channel.onboarding_owner_user_id) return view.channel.onboarding_owner_user_id === access.userId;
  return canManageChannel(access, view.channel) || view.memberRole === "manager";
}

/**
 * `@everyone` addresses the channel's audience, and firing it is gated to
 * channel managers + workspace owners/admins in a members channel; in a
 * public channel it stays owner/admin-only as shipped.
 */
export function canBroadcastInChannel(access: FeedAccess, view: FeedChannelView): boolean {
  if (view.channel.onboarding_owner_user_id) return false;
  if (access.isAdmin) return true;
  return isMembersChannel(view.channel) && view.memberRole === "manager";
}

/**
 * The same broadcast rule, resolved for a user id the request never
 * authenticated as.
 *
 * An agent posting through the runtime has no `FeedAccess` of its own — the
 * gateway secret is what authorizes the call, and the agent's abilities are
 * the acting human's (see `src/lib/api/runtime-feed.ts`). `@everyone` follows
 * that same line: an agent asked by an owner to announce something reaches the
 * channel's audience because the person who asked may reach it, and an agent
 * running unattended, or for someone who may not broadcast, reaches nobody
 * extra. It grants the agent nothing its requester does not already have.
 *
 * Errors read as "may not broadcast": failing quiet is a message that notifies
 * fewer people than intended, and failing loud would be one that notifies the
 * whole workspace by accident.
 */
export async function userCanBroadcastInChannel(
  admin: SupabaseAdmin,
  params: { tenantId: string; channel: FeedChannelRow; userId: string | null },
): Promise<boolean> {
  if (!params.userId || params.channel.onboarding_owner_user_id) return false;
  try {
    const { data: member } = await admin
      .from("tenant_members")
      .select("role")
      .eq("tenant_id", params.tenantId)
      .eq("user_id", params.userId)
      .maybeSingle();
    const role = (member as { role: string | null } | null)?.role;
    if (role === "owner" || role === "admin") return true;
    if (!isMembersChannel(params.channel)) return false;

    const { data: channelMember } = await admin
      .from("feed_channel_members")
      .select("role")
      .eq("tenant_id", params.tenantId)
      .eq("channel_id", params.channel.id)
      .eq("member_kind", "user")
      .eq("user_id", params.userId)
      .maybeSingle();
    return roleOf(channelMember as Pick<FeedChannelMemberRow, "role"> | null) === "manager";
  } catch (err) {
    console.error("[feed] failed to resolve broadcast rights", err);
    return false;
  }
}

/**
 * The channel ids of members channels the user belongs to, with their roles.
 * Used by the list route to scope channels and by the UI to show manager
 * affordances without N per-channel queries.
 */
export async function userMembersChannelRoles(
  admin: SupabaseAdmin,
  tenantId: string,
  userId: string,
): Promise<Map<string, FeedChannelMemberRole>> {
  const { data } = await admin
    .from("feed_channel_members")
    .select("channel_id, role")
    .eq("tenant_id", tenantId)
    .eq("member_kind", "user")
    .eq("user_id", userId);
  const roles = new Map<string, FeedChannelMemberRole>();
  for (const row of (data ?? []) as { channel_id: string; role: string }[]) {
    const role = roleOf(row);
    if (role) roles.set(row.channel_id, role);
  }
  return roles;
}

/**
 * The human audience a message in this channel can reach: null means "the
 * whole workspace" (public channel), an array means exactly these user ids
 * (members channel). Notification fan-out and mention filtering both scope
 * to it.
 */
export async function channelAudienceUserIds(
  admin: SupabaseAdmin,
  channel: FeedChannelRow,
): Promise<string[] | null> {
  if (channel.onboarding_owner_user_id) return [channel.onboarding_owner_user_id];
  if (!isMembersChannel(channel)) return null;
  const { data, error } = await admin
    .from("feed_channel_members")
    .select("user_id")
    .eq("tenant_id", channel.tenant_id)
    .eq("channel_id", channel.id)
    .eq("member_kind", "user");
  if (error) throw new Error(error.message);
  return ((data ?? []) as { user_id: string | null }[])
    .map((row) => row.user_id)
    .filter((id): id is string => !!id);
}

/**
 * The agents in a group, as slugs — who may be `@`-mentioned (and so woken)
 * there. Every group, public or members-only, is human-only until someone adds
 * an agent by hand. A private agent counts only while the group may hold it
 * (`agentMayJoinGroup`: its owner is in the group, or every person in it has
 * run access of their own); otherwise its row is inert rather than trusted.
 */
export async function channelMemberAgentSlugs(
  admin: SupabaseAdmin,
  channel: FeedChannelRow,
): Promise<Set<string>> {
  const { data, error } = await admin
    .from("feed_channel_members")
    .select("agent_slug")
    .eq("tenant_id", channel.tenant_id)
    .eq("channel_id", channel.id)
    .eq("member_kind", "agent");
  if (error) throw new Error(error.message);
  const slugs = ((data ?? []) as { agent_slug: string | null }[])
    .map((row) => row.agent_slug)
    .filter((slug): slug is string => !!slug);
  return eligibleGroupAgentSlugs(admin, channel, slugs);
}

/**
 * Whether this person may wake the agents of this group: they are one of its
 * people. Being in a group is the grant, on both sides: an agent is woken only
 * where it was added (`channelMemberAgentSlugs`), by the people of that group.
 * So a private agent its owner added answers everyone there, and that says
 * nothing about running it anywhere else (`agents/run-access.ts` is unchanged).
 *
 * A public group's people are the whole agent computer, and its agents are
 * all shared with everyone, so any member may ask. The caller has already
 * established that `userId` is a member of the agent computer.
 */
export async function personMayAskGroupAgents(
  admin: SupabaseAdmin,
  channel: FeedChannelRow,
  userId: string | null,
): Promise<boolean> {
  if (!userId) return false;
  const audience = await channelAudienceUserIds(admin, channel);
  return audience === null || audience.includes(userId);
}

/**
 * Every group (by id) this AGENT was added to, public or members-only — the
 * membership half of the runtime tools' reach (`feed/agent-groups.ts`).
 */
export async function agentGroupIds(
  admin: SupabaseAdmin,
  tenantId: string,
  agentSlug: string,
): Promise<Set<string>> {
  const { data } = await admin
    .from("feed_channel_members")
    .select("channel_id")
    .eq("tenant_id", tenantId)
    .eq("member_kind", "agent")
    .eq("agent_slug", agentSlug);
  return new Set(((data ?? []) as { channel_id: string }[]).map((row) => row.channel_id));
}
