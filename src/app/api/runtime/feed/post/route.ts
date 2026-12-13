import { NextResponse, type NextRequest } from "next/server";

import { NO_STORE } from "@/lib/api/feed";
import {
  authorizeRuntimeFeedAgent,
  runtimeAgentGroupAccess,
  runtimeFeedError,
} from "@/lib/api/runtime-feed";
import { stringValue } from "@/lib/api/runtime-agent-auth";
import { resolveMentionUserLocale } from "@/lib/discussion/agent-runs";
import {
  channelAudienceUserIds,
  channelMemberAgentSlugs,
  isMembersChannel,
  personMayAskGroupAgents,
  userCanBroadcastInChannel,
} from "@/lib/feed/access";
import { GROUP_POST_GRANT_IDS, agentReachesGroup } from "@/lib/feed/agent-groups";
import { ensureDefaultFeedChannel, touchFeedChannel } from "@/lib/feed/channels";
import { loadWorkspaceDirectory } from "@/lib/feed/directory";
import {
  enqueueFeedAgentRuns,
  MAX_AGENTS_PER_MESSAGE,
  type FeedRunRequest,
} from "@/lib/feed/feed-agent-runs";
import { notifyFeedMessage } from "@/lib/feed/notifications";
import { directoryNameMap } from "@/lib/projects/directory";
import {
  mentionedAgentSlugs,
  mentionedUserIds,
  mentionsEveryone,
  normalizeEveryoneMentions,
} from "@/lib/projects/mentions";
import { turnEngineActive } from "@/lib/feed/turns/runtime-gate";
import { scheduleTurnDispatch } from "@/lib/feed/turns/kick";
import { startTurnsForMessage } from "@/lib/feed/turns/store";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow, FeedMessageRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

/**
 * POST /api/runtime/feed/post
 *
 * Runtime-only callback behind the `group_post` agent tool: insert an
 * agent-authored message into a feed channel (docs/plans/hq-channels.md,
 * amendment §3 — agents as authors). The row lands with `agent_id` set and a
 * null `author_id`, touches the channel, and runs the same notification path
 * as a reconciled mention-reply.
 *
 * Mention semantics match the human send route
 * (`/api/feed/channels/[channelId]/messages`), with the amendment's guards:
 *
 *  - mentioned **users** who are workspace members are notified;
 *  - mentioned **agents** are dispatched through the shared discussion engine
 *    only when an acting human backs the call and is one of the group's people
 *    (being in the group is the gate, as for a person's own message), the
 *    mentioned agent is a member of the group, the posting
 *    agent isn't mentioning itself, and the calling run was not itself started
 *    by a feed mention (`triggerKind` `feed_channel` → depth-1 no-chains: a
 *    mention-triggered run may reply, but its output never dispatches further
 *    runs);
 *  - the per-message agent cap and a soft per-agent post throttle apply;
 *  - `@everyone` is delegated, never granted: it reaches the audience only when
 *    the acting human could broadcast there themselves, and stays plain text
 *    for an unattended agent.
 *
 * Body: { tenantId, agentSlug, actingUserId?, triggerKind?, channelSlug,
 *         body, parentMessageId? }
 */

/**
 * Soft per-agent throttle (the plan's open question, resolved small): one
 * agent may land this many posts per channel per hour before the tool errors.
 * Generous enough for a busy work session, low enough that a looping agent
 * can't flood a channel. Tune once real usage exists.
 */
const AGENT_POSTS_PER_CHANNEL_PER_HOUR = 30;

const MAX_BODY_LENGTH = 10_000;

export async function POST(request: NextRequest) {
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const authorized = await authorizeRuntimeFeedAgent(request, payload);
  if (!authorized.ok) return authorized.response;
  const { tenantId, agent, actingUserId, triggerKind } = authorized.actor;

  const channelSlug = stringValue(payload?.channelSlug)?.replace(/^#/, "") ?? null;
  if (!channelSlug) return runtimeFeedError("channelSlug is required", 400);
  const rawText =
    typeof payload?.body === "string" ? payload.body.trim().slice(0, MAX_BODY_LENGTH) : "";
  if (!rawText) return runtimeFeedError("body is required", 400);
  const parentMessageId = stringValue(payload?.parentMessageId);

  const admin = supabaseAdmin();
  // Self-heal like the channel-list route, so `public` is postable in a tenant
  // seeded through any path.
  await ensureDefaultFeedChannel(admin, tenantId);
  const { data: channelData, error: channelError } = await admin
    .from("feed_channels")
    .select("*")
    .eq("tenant_id", tenantId)
    .eq("slug", channelSlug)
    .maybeSingle();
  if (channelError) return runtimeFeedError(channelError.message, 500);
  const channel = channelData as FeedChannelRow | null;
  if (!channel) {
    return runtimeFeedError(
      `group '${channelSlug}' not found — list the groups with group_read first`,
      404,
    );
  }
  // The agent posts only where it reaches (feed/agent-groups.ts). A
  // members-only group it can't reach reads as nonexistent — same rule as for
  // non-member humans (amendment §2); a public one says why, since its
  // existence is no secret and the fix is someone adding the agent.
  const reach = await runtimeAgentGroupAccess(admin, authorized.actor, GROUP_POST_GRANT_IDS);
  if (!agentReachesGroup(channel, reach)) {
    return isMembersChannel(channel)
      ? runtimeFeedError(
          `group '${channelSlug}' not found — list the groups with group_read first`,
          404,
        )
      : runtimeFeedError(
          `you are not in #${channel.slug} — a group admin has to add you to it before you can post there`,
          403,
        );
  }
  if (channel.archived_at) {
    return runtimeFeedError(`channel '${channelSlug}' is archived`, 409);
  }
  // Answering a mention in this group already posts the reply, live, as the
  // turn's card (src/lib/feed/turns). A group_post into the same group would
  // say it twice.
  const turnId = stringValue(payload?.turnId);
  if (turnId && (await answersTurnInGroup(admin, authorized.actor.tenantId, turnId, channel.id))) {
    return runtimeFeedError(
      `your reply in #${channel.slug} is posted for you — write it as your answer instead of calling group_post`,
      409,
    );
  }

  if (parentMessageId) {
    // One-level threads, same rule as the human route: the parent must be a
    // live top-level message in this channel.
    const { data: parent, error: parentError } = await admin
      .from("feed_messages")
      .select("id, parent_id, channel_id")
      .eq("tenant_id", tenantId)
      .eq("id", parentMessageId)
      .maybeSingle();
    if (parentError) return runtimeFeedError(parentError.message, 500);
    const parentRow = parent as { parent_id: string | null; channel_id: string } | null;
    if (!parentRow || parentRow.channel_id !== channel.id) {
      return runtimeFeedError("parent message not found in this group", 404);
    }
    if (parentRow.parent_id !== null) {
      return runtimeFeedError(
        "that message is already a reply — pass its top-level parent as parentMessageId instead",
        400,
      );
    }
  }

  const throttled = await postThrottleError(admin, tenantId, channel, agent.id);
  if (throttled) return throttled;

  // `@everyone` is delegated, never granted: it reaches the channel's audience
  // when the human this run is acting for could broadcast here themselves, and
  // stays inert for an unattended agent or one working for someone who may
  // not. Same shape as agent-mention dispatch below — the acting user only
  // ever *adds* ability.
  const canBroadcast = await userCanBroadcastInChannel(admin, {
    tenantId,
    channel,
    userId: actingUserId,
  });
  // An agent writes the body directly, so a broadcast arrives as the literal
  // characters `@everyone` and parses as nothing at all. Normalize it into the
  // token the server actually reads — but only when it would be honored, so an
  // inert `@everyone` stays plain text rather than gaining a chip that
  // promises a delivery it cannot make.
  const text = canBroadcast ? normalizeEveryoneMentions(rawText) : rawText;

  const { data: inserted, error: insertError } = await admin
    .from("feed_messages")
    .insert({
      tenant_id: tenantId,
      channel_id: channel.id,
      parent_id: parentMessageId,
      // Attributed to the agent, never to the human it may be helping — the
      // feed must not show a person as the author of text they did not write.
      agent_id: agent.id,
      author_id: null,
      body: text,
    })
    .select("*")
    .single();
  if (insertError || !inserted) {
    return runtimeFeedError(insertError?.message ?? "failed to post message", 500);
  }
  const message = inserted as FeedMessageRow;
  await touchFeedChannel(admin, channel.id, message.created_at);

  // Same directory the human route consults: workspace members for the user
  // filter, display names for notification previews.
  const directory = await loadWorkspaceDirectory(admin, tenantId).catch(() => ({
    people: [],
    agents: [],
  }));
  const names = directoryNameMap(directory);
  // Mentions reach the channel's audience: the workspace in a public channel,
  // the member set in a members channel. Anyone outside it stays inert.
  const audience = await channelAudienceUserIds(admin, channel).catch(() => [] as string[]);
  const audienceSet = audience === null ? null : new Set(audience);
  const memberUserIds = new Set(directory.people.map((person) => person.userId));
  const mentionedPeople = mentionedUserIds(text).filter(
    (userId) =>
      memberUserIds.has(userId) && (audienceSet === null || audienceSet.has(userId)),
  );

  const broadcastToWorkspace = canBroadcast && mentionsEveryone(text);

  const notifiedUserIds = await notifyFeedMessage({
    admin,
    tenantId,
    channel,
    messageId: message.id,
    parentId: parentMessageId,
    authorUserId: null,
    agentId: agent.id,
    mentionedUserIds: mentionedPeople,
    broadcastToWorkspace,
    body: text,
    names,
  });

  const queuedAgents = await dispatchMentionedAgents({
    admin,
    tenantId,
    channel,
    message,
    text,
    names,
    directory,
    author: agent,
    actingUserId,
    triggerKind,
  });

  return NextResponse.json(
    {
      message: { id: message.id, created_at: message.created_at },
      channel: { id: channel.id, slug: channel.slug, name: channel.name },
      queued_agents: queuedAgents,
      // What the post actually did, so the agent can tell "I notified five
      // people" from "every name I used was outside this channel and reached
      // nobody" — until now both came back as the same bare success. Names,
      // not ids: this is read by a model deciding whether to try again, and an
      // id it cannot resolve tells it nothing.
      notified: notifiedUserIds.map((userId) => names.get(`user:${userId}`) ?? userId),
      // Whether `@everyone` was honored. It is delegated authority, so an agent
      // genuinely cannot predict the answer from its own side of the call.
      broadcast: broadcastToWorkspace,
    },
    { status: 201, headers: NO_STORE },
  );
}

async function postThrottleError(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  channel: FeedChannelRow,
  agentId: string,
): Promise<NextResponse | null> {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error } = await admin
    .from("feed_messages")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("channel_id", channel.id)
    .eq("agent_id", agentId)
    .gte("created_at", hourAgo);
  // The throttle is soft: a failed count must not block a legitimate post.
  if (error || count === null) return null;
  if (count < AGENT_POSTS_PER_CHANNEL_PER_HOUR) return null;
  return runtimeFeedError(
    `you have posted ${count} messages in #${channel.slug} within the last hour — wait before posting there again, and consider fewer, more substantial posts`,
    429,
  );
}

/**
 * `@agent` in an agent-authored post runs the mentioned agent, with the
 * amendment's loop guards. Returns the slugs actually queued.
 */
async function dispatchMentionedAgents(input: {
  admin: ReturnType<typeof supabaseAdmin>;
  tenantId: string;
  channel: FeedChannelRow;
  message: FeedMessageRow;
  text: string;
  names: Map<string, string>;
  directory: Awaited<ReturnType<typeof loadWorkspaceDirectory>>;
  author: { id: string; slug: string; name: string };
  actingUserId: string | null;
  triggerKind: string | null;
}): Promise<string[]> {
  // Depth-1 no-chains: a run that was itself started by a feed mention may
  // post, but its mentions never dispatch further runs.
  if (input.triggerKind === "feed_channel") return [];
  // Dispatch rides the acting human's place in the group, exactly like the
  // human send route. No human behind the call, or one who is not in the
  // group → `@agent` stays inert (the post and its user notifications still land).
  if (!input.actingUserId) return [];
  if (!(await personMayAskGroupAgents(input.admin, input.channel, input.actingUserId).catch(() => false))) return [];

  // Only agents added to the group can be woken — groups are human-only
  // until someone adds one, matching the human send route.
  const agentAudience = await channelMemberAgentSlugs(input.admin, input.channel).catch(
    () => new Set<string>(),
  );
  const candidates = mentionedAgentSlugs(input.text)
    // Self-mentions are inert — an agent cannot wake itself.
    .filter((slug) => slug !== input.author.slug)
    .filter((slug) => agentAudience.has(slug))
    .map((slug) => input.directory.agents.find((agent) => agent.slug === slug))
    .filter((agent): agent is (typeof input.directory.agents)[number] => Boolean(agent));
  if (candidates.length === 0) return [];

  // Cap AFTER the filters above, so an inert mention never consumes a slot.
  const runnable = candidates.slice(0, MAX_AGENTS_PER_MESSAGE);

  const locale = await resolveMentionUserLocale(input.admin, input.actingUserId);
  if (await turnEngineActive(input.admin, input.channel)) {
    const turns = await startTurnsForMessage(input.admin, {
      messageId: input.message.id,
      agents: runnable.map((agent) => ({ id: agent.agentId, slug: agent.slug })),
      requestedBy: input.actingUserId,
      locale,
    });
    scheduleTurnDispatch(input.tenantId);
    return turns.map((turn) => turn.agent_slug);
  }
  const requests: FeedRunRequest[] = runnable.map((agent) => ({
    admin: input.admin,
    tenantId: input.tenantId,
    channel: input.channel,
    message: input.message,
    threadRootId: input.message.parent_id ?? input.message.id,
    // A channel-level mention is answered in the channel; a mention inside a
    // thread is answered in that thread — same placement as the human route.
    replyParentId: input.message.parent_id,
    agent: { id: agent.agentId, slug: agent.slug, name: agent.name },
    requestedByUserId: input.actingUserId,
    requestedByEmail: null,
    // An agent wrote this mention: the woken run must not treat it as the
    // person's own request (mention_author, e.g. creating a task).
    writtenByAgent: true,
    // The kickoff prompt reads "{author} wrote:" — the author here is the
    // posting agent, not the human whose access backs the dispatch.
    requestedByName: input.author.name,
    locale,
    names: input.names,
  }));
  const outcomes = await enqueueFeedAgentRuns(requests);
  return outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.agentSlug);
}

/** Whether `turnId` is a live turn of this tenant answering in `channelId`. */
async function answersTurnInGroup(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  turnId: string,
  channelId: string,
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(turnId)) return false;
  const { data } = await admin
    .from("agent_turns")
    .select("channel_id, status")
    .eq("tenant_id", tenantId)
    .eq("id", turnId)
    .maybeSingle();
  const turn = data as { channel_id: string | null; status: string } | null;
  return Boolean(turn && turn.channel_id === channelId && (turn.status === "delivered" || turn.status === "working"));
}
