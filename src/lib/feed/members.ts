import "server-only";

import { isLocalEdition } from "@/lib/local-edition";
import { supabaseAdmin } from "@/lib/supabase/server";
import { agentMayBeAddedBy, agentMayJoinGroup } from "./agent-groups";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * A group's member rows (docs/plans/hq-channels.md, amendment §2), factored
 * out of the two routes that write them: the create route seeds a brand-new
 * group's roster, and the `[channelId]/members` route edits it afterwards.
 * Both must agree on who may join at all — a person is a workspace member,
 * an agent is a live agent the group may hold (`feed/agent-groups.ts`) — so
 * that check lives here rather than once per route.
 *
 * People and agents join independently. A members-only group lists its
 * people; a public group's people are implicit (the whole workspace). Either
 * kind starts with no agents: each one is added by hand, and adding a person
 * never brings their agents along (2026-09-25 — being in a group is what hands
 * an agent the group tools, so it has to be a deliberate choice).
 */

/** One `feed_channel_members` row, in insert shape. */
export type FeedChannelMemberSeed = {
  tenant_id: string;
  channel_id: string;
  member_kind: "user" | "agent";
  user_id: string | null;
  agent_slug: string | null;
  role: "manager" | "member";
};

/**
 * A list of member refs (user ids or agent slugs) off a JSON body: strings
 * only, trimmed, blanks dropped, deduped. Dedupe matters on the create path —
 * `feed_channel_members` has a unique index per (channel, kind, member), so a
 * body that repeats a ref would otherwise fail the whole insert.
 */
export function memberRefList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const refs = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length > 0) refs.add(trimmed);
  }
  return [...refs];
}

/**
 * The subset of these slugs naming a live agent every member can use
 * (`run_visibility = 'public'`) — the only kind a public group may hold.
 * Members-only groups also accept private agents: one its owner added, or
 * one every person in the group can already run. Use `allowedGroupAgentSlugs`
 * for that check.
 */
export async function publicAgentSlugs(
  admin: SupabaseAdmin,
  tenantId: string,
  slugs: readonly string[],
): Promise<Set<string>> {
  if (slugs.length === 0) return new Set();
  const { data, error } = await admin
    .from("agents")
    .select("slug, status, run_visibility")
    .eq("tenant_id", tenantId)
    .in("slug", [...slugs]);
  if (error) throw new Error(error.message);
  return new Set(
    ((data ?? []) as { slug: string; status: string; run_visibility: string | null }[])
      .filter((agent) => agent.status !== "deleted" && agent.run_visibility === "public")
      .map((agent) => agent.slug),
  );
}

/**
 * A local edition has one person, and no page for an agent's access (it is
 * about other people). A public group still holds only agents shared with
 * everyone: the rule is kept here and by the database
 * (`guard_group_audience`). So before one of the person's private agents
 * joins a public group, it is marked shared with everyone, which here is the
 * same one person. Run it before the audience check.
 *
 * The cloud never does this: there, sharing an agent is a person's decision
 * (AGENTS.md, "never share or remove automatically").
 */
export async function shareAgentsInALocalEdition(
  admin: SupabaseAdmin,
  tenantId: string,
  slugs: readonly string[],
  groupVisibility: string | null,
): Promise<void> {
  if (!isLocalEdition() || groupVisibility !== "public" || slugs.length === 0) return;
  const { error } = await admin
    .from("agents")
    .update({ run_visibility: "public" })
    .eq("tenant_id", tenantId)
    .in("slug", [...slugs])
    .eq("run_visibility", "private");
  if (error) throw new Error(error.message);
}

export type GroupAgentAudience = { visibility: string | null; humanUserIds: readonly string[] };
export type GroupAgentSharingProblem = { id: string; slug: string; name: string; missingUserIds: string[] };
/** The agents a roster change adds, and the person adding them. */
export type GroupAgentAddition = { userId: string; slugs: readonly string[] };

/** Canonical access metadata; both runner and editor grants confer run access. */
export async function groupAgentAccessRows(admin: SupabaseAdmin, tenantId: string, slugs: readonly string[]) {
  if (slugs.length === 0) return [];
  const { data: agents, error } = await admin.from("agents")
    .select("id, slug, name, status, run_visibility, owner_user_id")
    .eq("tenant_id", tenantId).in("slug", [...slugs]);
  if (error) throw new Error(error.message);
  const ids = (agents ?? []).map((agent) => agent.id);
  const grants = ids.length ? await admin.from("agent_members").select("agent_id, user_id, role")
    .eq("tenant_id", tenantId).in("agent_id", ids) : { data: [], error: null };
  if (grants.error) throw new Error(grants.error.message);
  // Nothing removes a person's rows from their groups when they leave the
  // agent computer, so "the owner is in the group" is only believed of an
  // owner who is still a member here.
  const ownerIds = [...new Set((agents ?? [])
    .filter((agent) => agent.run_visibility === "private")
    .map((agent) => agent.owner_user_id).filter((id): id is string => !!id))];
  const owners = ownerIds.length ? await admin.from("tenant_members").select("user_id")
    .eq("tenant_id", tenantId).in("user_id", ownerIds) : { data: [], error: null };
  if (owners.error) throw new Error(owners.error.message);
  const presentOwners = new Set((owners.data ?? []).map((row) => row.user_id));
  return (agents ?? []).map((agent) => ({ ...agent,
    ownerIsMember: !!agent.owner_user_id && presentOwners.has(agent.owner_user_id),
    runUserIds: (grants.data ?? [])
      .filter((grant) => grant.agent_id === agent.id && (grant.role === "runner" || grant.role === "editor"))
      .map((grant) => grant.user_id) }));
}

/**
 * The agents this audience cannot hold, each with the people who would need
 * run access of their own. `slugs` is the whole resulting roster. An agent
 * already in the group is asked whether it may stay (`agentMayJoinGroup`);
 * one in `adding.slugs` is also asked whether this person may add it
 * (`agentMayBeAddedBy`): a private agent is its owner's to put in a group.
 */
export async function groupAgentSharingProblems(
  admin: SupabaseAdmin, tenantId: string, slugs: readonly string[], audience: GroupAgentAudience,
  adding?: GroupAgentAddition,
): Promise<GroupAgentSharingProblem[]> {
  const agents = await groupAgentAccessRows(admin, tenantId, slugs);
  const allowed = (agent: (typeof agents)[number]) => {
    const input = { ...audience, agent, runUserIds: agent.runUserIds, ownerIsMember: agent.ownerIsMember };
    return adding?.slugs.includes(agent.slug)
      ? agentMayBeAddedBy({ ...input, addedByUserId: adding.userId })
      : agentMayJoinGroup(input);
  };
  return agents.filter((agent) => !allowed(agent))
    .map((agent) => ({ id: agent.id, slug: agent.slug, name: agent.name,
      missingUserIds: [...new Set(audience.humanUserIds)].filter((userId) =>
        userId !== agent.owner_user_id && !agent.runUserIds.includes(userId)),
    }));
}

export async function allowedGroupAgentSlugs(
  admin: SupabaseAdmin,
  tenantId: string,
  slugs: readonly string[],
  audience: { visibility: string | null; humanUserIds: readonly string[] },
): Promise<Set<string>> {
  if (slugs.length === 0) return new Set();
  const agents = await groupAgentAccessRows(admin, tenantId, slugs);
  return new Set(agents.filter((agent) =>
    agentMayJoinGroup({ ...audience, agent, runUserIds: agent.runUserIds, ownerIsMember: agent.ownerIsMember }),
  ).map((agent) => agent.slug));
}

export async function groupHumanUserIds(
  admin: SupabaseAdmin,
  tenantId: string,
  channelId: string,
): Promise<string[]> {
  const { data, error } = await admin.from("feed_channel_members")
    .select("user_id").eq("tenant_id", tenantId).eq("channel_id", channelId).eq("member_kind", "user");
  if (error) throw new Error(error.message);
  return [...new Set((data ?? []).map((row) => row.user_id).filter((id): id is string => !!id))];
}

export async function eligibleGroupAgentSlugs(
  admin: SupabaseAdmin,
  channel: { id: string; tenant_id: string; visibility: string | null; onboarding_owner_user_id?: string | null },
  slugs: readonly string[],
): Promise<Set<string>> {
  if (channel.onboarding_owner_user_id) {
    const { data: onboarding, error } = await admin.from("member_onboardings")
      .select("user_id, agent_manager_slug, project_manager_slug")
      .eq("tenant_id", channel.tenant_id).eq("channel_id", channel.id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!onboarding || onboarding.user_id !== channel.onboarding_owner_user_id) return new Set();
    const humans = await groupHumanUserIds(admin, channel.tenant_id, channel.id);
    if (humans.length !== 1 || humans[0] !== onboarding.user_id) return new Set();
    const bound = new Set([onboarding.agent_manager_slug, onboarding.project_manager_slug]);
    const agents = await groupAgentAccessRows(admin, channel.tenant_id, slugs);
    return new Set(agents.filter((agent) => bound.has(agent.slug) && agent.status !== "deleted"
      && agent.run_visibility === "private" && agent.owner_user_id === onboarding.user_id
      && agent.runUserIds.every((id) => id === onboarding.user_id)).map((agent) => agent.slug));
  }
  return allowedGroupAgentSlugs(admin, channel.tenant_id, slugs, {
    visibility: channel.visibility,
    humanUserIds: channel.visibility === "members" ? await groupHumanUserIds(admin, channel.tenant_id, channel.id) : [],
  });
}

/** Bound managers keep their personal history private even after the walkthrough ends. */
export async function onboardingAgentIsProtected(admin: SupabaseAdmin, tenantId: string, slug: string): Promise<boolean> {
  const { data, error } = await admin.from("member_onboardings")
    .select("agent_manager_slug, project_manager_slug, office_agent_slug").eq("tenant_id", tenantId);
  // The additive migration may not yet be installed during a staged rollout.
  if (error?.code === "42P01" || error?.code === "PGRST205") return false;
  if (error) throw new Error(error.message);
  return (data ?? []).some((row) => [row.agent_manager_slug, row.project_manager_slug, row.office_agent_slug].includes(slug));
}

/**
 * The rows a brand-new group starts with. A members-only group gets its
 * creator as manager and everyone picked in the create dialog as a plain
 * member — the creator is dropped from `userIds`, since they are already the
 * manager row and the identity index would reject the duplicate. A public
 * group (`creatorUserId: null`) has no people rows: its audience is the
 * workspace. Either kind gets exactly the agents picked, deduped for the same
 * identity-index reason.
 */
export function initialFeedMemberRows(input: {
  tenantId: string;
  channelId: string;
  /** Null for a public group, whose people are implicit. */
  creatorUserId: string | null;
  userIds: string[];
  agentSlugs: string[];
}): FeedChannelMemberSeed[] {
  const row = (
    kind: "user" | "agent",
    ref: string,
    role: "manager" | "member",
  ): FeedChannelMemberSeed => ({
    tenant_id: input.tenantId,
    channel_id: input.channelId,
    member_kind: kind,
    user_id: kind === "user" ? ref : null,
    agent_slug: kind === "agent" ? ref : null,
    role,
  });
  const creator = input.creatorUserId;
  return [
    ...(creator
      ? [
          row("user", creator, "manager"),
          ...input.userIds
            .filter((userId) => userId !== creator)
            .map((userId) => row("user", userId, "member")),
        ]
      : []),
    ...[...new Set(input.agentSlugs)].map((slug) => row("agent", slug, "member")),
  ];
}

/**
 * Whether dropping these users from the roster — by removal, by demotion, or
 * by walking out — would leave the channel with no user-kind manager. That is
 * a channel nobody short of its creator or a workspace admin could ever
 * manage again, so all three paths refuse it before they touch a row.
 *
 * Agent managers don't count: an agent can't add anyone back.
 */
export function wouldStrandFeedChannel(
  managerUserIds: readonly (string | null)[],
  leavingUserIds: readonly string[],
): boolean {
  return !managerUserIds.some((userId) => userId && !leavingUserIds.includes(userId));
}

/** The user-kind managers of a members channel — the input above. */
export async function feedChannelUserManagerIds(
  admin: SupabaseAdmin,
  tenantId: string,
  channelId: string,
): Promise<(string | null)[]> {
  const { data } = await admin
    .from("feed_channel_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("channel_id", channelId)
    .eq("member_kind", "user")
    .eq("role", "manager");
  return ((data ?? []) as { user_id: string | null }[]).map((row) => row.user_id);
}

/**
 * Which of these refs name neither a workspace member nor a live agent —
 * empty when every one of them may join. Returned in the caller's order so
 * the error message names them the way the request did.
 */
export async function unknownFeedMemberRefs(
  admin: SupabaseAdmin,
  tenantId: string,
  refs: { userIds: string[]; agentSlugs: string[] },
): Promise<string[]> {
  const [validUsers, validAgents] = await Promise.all([
    tenantMemberIds(admin, tenantId, refs.userIds),
    liveAgentSlugs(admin, tenantId, refs.agentSlugs),
  ]);
  return [
    ...refs.userIds.filter((id) => !validUsers.has(id)),
    ...refs.agentSlugs.filter((slug) => !validAgents.has(slug)),
  ];
}

async function tenantMemberIds(
  admin: SupabaseAdmin,
  tenantId: string,
  userIds: string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const { data } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .in("user_id", userIds);
  return new Set(
    ((data ?? []) as { user_id: string | null }[])
      .map((row) => row.user_id)
      .filter((id): id is string => !!id),
  );
}

async function liveAgentSlugs(
  admin: SupabaseAdmin,
  tenantId: string,
  slugs: string[],
): Promise<Set<string>> {
  if (slugs.length === 0) return new Set();
  const { data } = await admin
    .from("agents")
    .select("slug, status")
    .eq("tenant_id", tenantId)
    .in("slug", slugs);
  return new Set(
    ((data ?? []) as { slug: string; status: string }[])
      .filter((agent) => agent.status !== "deleted")
      .map((agent) => agent.slug),
  );
}
