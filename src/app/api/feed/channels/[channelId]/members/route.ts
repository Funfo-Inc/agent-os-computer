import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE, resolveFeedAccess, type FeedAccess } from "@/lib/api/feed";
import { groupAgentSlugs, scheduleAgentGroupSync } from "@/lib/api/group-membership";
import {
  canManageFeedChannel,
  isMembersChannel,
  resolveFeedChannelView,
  type FeedChannelView,
} from "@/lib/feed/access";
import { loadWorkspaceDirectory } from "@/lib/feed/directory";
import {
  feedChannelUserManagerIds,
  groupAgentSharingProblems,
  shareAgentsInALocalEdition,
  groupHumanUserIds,
  memberRefList,
  unknownFeedMemberRefs,
  wouldStrandFeedChannel,
} from "@/lib/feed/members";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelMemberRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ channelId: string }> };

export type FeedChannelMemberPayload = {
  kind: "user" | "agent";
  user_id: string | null;
  agent_slug: string | null;
  name: string | null;
  role: "manager" | "member";
  created_at: string;
};

/**
 * A group's member rows (docs/plans/hq-channels.md amendment §2).
 *
 * People: a members-only group lists them, roles manager | member; a public
 * group has none — the workspace is its audience. Agents: any group, public
 * or members-only, holds only the agents someone added by hand, and only
 * agents the group may hold (`groupAgentSharingProblems`): one shared with
 * everyone, a private one its owner added to a members-only group, or a
 * private one every person in the group can already run. Adding a person no
 * longer brings their agents along, and removing one takes none out — each
 * agent is its own decision, because being in a group is what hands it the
 * group tools (`lib/api/group-membership.ts`) and lets the group's people
 * ask it there.
 *
 * Reading the roster is anyone who can see the group; changing it is a group
 * manager or a workspace owner/admin.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const admin = supabaseAdmin();
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;

  const { data, error } = await admin
    .from("feed_channel_members")
    .select("member_kind, user_id, agent_slug, role, created_at")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("channel_id", channelId)
    .order("created_at", { ascending: true });
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }

  // Hydrate display names from the workspace directory so the roster renders
  // people and agents by name, not id.
  const directory = await loadWorkspaceDirectory(admin, resolved.access.tenantId).catch(() => ({
    people: [],
    agents: [],
  }));
  const personNames = new Map(
    directory.people.map((person) => [person.userId, person.name ?? person.email]),
  );
  const agentNames = new Map(directory.agents.map((agent) => [agent.slug, agent.name]));

  const rows = (data ?? []) as Pick<
    FeedChannelMemberRow,
    "member_kind" | "user_id" | "agent_slug" | "role" | "created_at"
  >[];
  const members = rows.map(
    (row): FeedChannelMemberPayload => ({
      kind: row.member_kind === "agent" ? "agent" : "user",
      user_id: row.user_id,
      agent_slug: row.agent_slug,
      name: row.user_id
        ? personNames.get(row.user_id) ?? null
        : row.agent_slug
          ? agentNames.get(row.agent_slug) ?? row.agent_slug
          : null,
      role: row.role === "manager" ? "manager" : "member",
      created_at: row.created_at,
    }),
  );

  return NextResponse.json(
    {
      members,
      can_manage: !resolvedView.view.channel.onboarding_owner_user_id && canManageFeedChannel(resolved.access, resolvedView.view),
    },
    { headers: NO_STORE },
  );
}

/**
 * Add members, or change existing members' roles — both lists get the same
 * role, mirroring `project_member_add`. A public group takes agents only.
 * Body: { role: 'manager' | 'member', user_ids?: string[], agent_slugs?: string[] }
 */
export async function POST(request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const role = body?.role === "manager" || body?.role === "member" ? body.role : null;
  const userIds = memberRefList(body?.user_ids);
  const agentSlugs = memberRefList(body?.agent_slugs);
  if (!role || (userIds.length === 0 && agentSlugs.length === 0)) {
    return NextResponse.json(
      { error: "role and at least one user_id or agent_slug are required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const manage = await requireManage(admin, resolved.access, channelId);
  if (!manage.ok) return manage.response;
  const peopleGuard = publicPeopleGuard(manage.view, userIds);
  if (peopleGuard) return peopleGuard;

  // Only workspace members and live agents can join a group's audience — the
  // same gate the create route applies to a new group's first roster — and of
  // agents, only ones the resulting group may hold (`feed/agent-groups.ts`).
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
  await shareAgentsInALocalEdition(admin, resolved.access.tenantId, agentSlugs, manage.view.channel.visibility);
  const { data: currentAgents, error: rosterError } = await admin.from("feed_channel_members")
    .select("agent_slug").eq("tenant_id", resolved.access.tenantId)
    .eq("channel_id", channelId).eq("member_kind", "agent");
  if (rosterError) return NextResponse.json({ error: rosterError.message }, { status: 500, headers: NO_STORE });
  const rosterAgents = (currentAgents ?? []).map((row) => row.agent_slug).filter((slug): slug is string => !!slug);
  const allAgents = [...new Set([...agentSlugs, ...rosterAgents])];
  // An agent already in the group only has to still fit the new audience. One
  // this request adds also needs the caller to be allowed to add it: a private
  // agent is its owner's to put in a group.
  const agentsNeedingSharing = await groupAgentSharingProblems(admin, resolved.access.tenantId, allAgents, {
    visibility: manage.view.channel.visibility,
    humanUserIds: [...await groupHumanUserIds(admin, resolved.access.tenantId, channelId), ...userIds],
  }, { userId: resolved.access.userId, slugs: agentSlugs.filter((slug) => !rosterAgents.includes(slug)) });
  if (agentsNeedingSharing.length > 0) {
    return NextResponse.json({
      error: userIds.length > 0
        ? "Share these agents with every group member before adding this person, or remove the agents from the group."
        : "A private agent joins a group when its owner adds it, or when every group member can already run it.",
      agentsNeedingSharing,
    }, { status: 409, headers: NO_STORE });
  }

  // Demoting to 'member' must not strip the group of its last user-kind
  // manager — otherwise nobody short of a workspace admin could ever manage
  // it again. Checked before any row changes, so a refusal leaves the roster
  // untouched.
  if (role === "member" && userIds.length > 0) {
    const managers = await feedChannelUserManagerIds(admin, resolved.access.tenantId, channelId);
    if (wouldStrandFeedChannel(managers, userIds)) {
      return NextResponse.json(
        { error: "a members-only group needs at least one group admin — promote someone else first" },
        { status: 400, headers: NO_STORE },
      );
    }
  }

  const added: string[] = [];
  const updated: string[] = [];
  for (const userId of userIds) {
    const outcome = await upsertMember(admin, {
      tenantId: resolved.access.tenantId,
      channelId,
      kind: "user",
      userId,
      agentSlug: null,
      role,
    });
    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error }, { status: 500, headers: NO_STORE });
    }
    (outcome.added ? added : updated).push(userId);
  }
  for (const agentSlug of agentSlugs) {
    const outcome = await upsertMember(admin, {
      tenantId: resolved.access.tenantId,
      channelId,
      kind: "agent",
      userId: null,
      agentSlug,
      // An agent can't add anyone back, so a public group's agents are plain
      // members; a members-only group's keep the role they were given.
      role: isMembersChannel(manage.view.channel) ? role : "member",
    });
    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error }, { status: 500, headers: NO_STORE });
    }
    (outcome.added ? added : updated).push(agentSlug);
  }

  // Joining a group is what attaches the group tools on the agent computer.
  scheduleAgentGroupSync(resolved.access.tenantId, allAgents);

  return NextResponse.json({ ok: true, role, added, updated }, { headers: NO_STORE });
}

/**
 * Remove members. Body: { user_ids?: string[], agent_slugs?: string[] }.
 * A members-only group must keep at least one user-kind manager — otherwise
 * nobody short of a workspace admin could ever manage it again. A public
 * group has only agents to remove.
 */
export async function DELETE(request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const userIds = memberRefList(body?.user_ids);
  const agentSlugs = memberRefList(body?.agent_slugs);
  if (userIds.length === 0 && agentSlugs.length === 0) {
    return NextResponse.json(
      { error: "at least one user_id or agent_slug is required" },
      { status: 400, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const manage = await requireManage(admin, resolved.access, channelId);
  if (!manage.ok) return manage.response;
  const peopleGuard = publicPeopleGuard(manage.view, userIds);
  if (peopleGuard) return peopleGuard;

  // Refuse up front when the removal would leave no user-kind manager.
  if (userIds.length > 0) {
    const managers = await feedChannelUserManagerIds(admin, resolved.access.tenantId, channelId);
    if (wouldStrandFeedChannel(managers, userIds)) {
      return NextResponse.json(
        { error: "a members-only group needs at least one group admin — promote someone else first" },
        { status: 400, headers: NO_STORE },
      );
    }
  }

  const removed: string[] = [];
  if (userIds.length > 0) {
    const { data, error } = await admin
      .from("feed_channel_members")
      .delete()
      .eq("tenant_id", resolved.access.tenantId)
      .eq("channel_id", channelId)
      .eq("member_kind", "user")
      .in("user_id", userIds)
      .select("user_id");
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }
    removed.push(
      ...((data ?? []) as { user_id: string | null }[])
        .map((row) => row.user_id)
        .filter((id): id is string => !!id),
    );
  }
  if (agentSlugs.length > 0) {
    const { data, error } = await admin
      .from("feed_channel_members")
      .delete()
      .eq("tenant_id", resolved.access.tenantId)
      .eq("channel_id", channelId)
      .eq("member_kind", "agent")
      .in("agent_slug", agentSlugs)
      .select("agent_slug");
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    }
    removed.push(
      ...((data ?? []) as { agent_slug: string | null }[])
        .map((row) => row.agent_slug)
        .filter((slug): slug is string => !!slug),
    );
    scheduleAgentGroupSync(resolved.access.tenantId, agentSlugs);
  }

  if (userIds.length > 0) scheduleAgentGroupSync(resolved.access.tenantId, await groupAgentSlugs(resolved.access.tenantId, channelId));
  return NextResponse.json({ ok: true, removed }, { headers: NO_STORE });
}

/** A public group's people are the workspace — there is no person to add or remove. */
function publicPeopleGuard(view: FeedChannelView, userIds: string[]): NextResponse | null {
  if (isMembersChannel(view.channel) || userIds.length === 0) return null;
  return NextResponse.json(
    { error: "a public group already includes everyone — only agents can be added or removed" },
    { status: 400, headers: NO_STORE },
  );
}

async function requireManage(
  admin: ReturnType<typeof supabaseAdmin>,
  access: FeedAccess,
  channelId: string,
): Promise<{ ok: true; view: FeedChannelView } | { ok: false; response: NextResponse }> {
  const resolvedView = await resolveFeedChannelView(admin, access, channelId);
  if (!resolvedView.ok) return resolvedView;
  if (resolvedView.view.channel.onboarding_owner_user_id) {
    return { ok: false, response: NextResponse.json({ error: "Your personal onboarding group keeps its original members. Create another group to invite people." }, { status: 409, headers: NO_STORE }) };
  }
  if (!canManageFeedChannel(access, resolvedView.view)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "only a group admin or an agent computer admin can change who belongs here" },
        { status: 403, headers: NO_STORE },
      ),
    };
  }
  return { ok: true, view: resolvedView.view };
}

async function upsertMember(
  admin: ReturnType<typeof supabaseAdmin>,
  input: {
    tenantId: string;
    channelId: string;
    kind: "user" | "agent";
    userId: string | null;
    agentSlug: string | null;
    role: "manager" | "member";
  },
): Promise<{ ok: true; added: boolean } | { ok: false; error: string }> {
  let existing = admin
    .from("feed_channel_members")
    .select("id, role")
    .eq("tenant_id", input.tenantId)
    .eq("channel_id", input.channelId)
    .eq("member_kind", input.kind);
  existing =
    input.kind === "user"
      ? existing.eq("user_id", input.userId ?? "")
      : existing.eq("agent_slug", input.agentSlug ?? "");
  const { data: found, error: findError } = await existing.maybeSingle();
  if (findError) return { ok: false, error: findError.message };

  if (found) {
    if ((found as { role: string }).role === input.role) return { ok: true, added: false };
    const { error } = await admin
      .from("feed_channel_members")
      .update({ role: input.role })
      .eq("id", (found as { id: string }).id);
    if (error) return { ok: false, error: error.message };
    return { ok: true, added: false };
  }

  const { error } = await admin.from("feed_channel_members").insert({
    tenant_id: input.tenantId,
    channel_id: input.channelId,
    member_kind: input.kind,
    user_id: input.userId,
    agent_slug: input.agentSlug,
    role: input.role,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, added: true };
}
