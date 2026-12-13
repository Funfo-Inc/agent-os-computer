import { NextResponse, type NextRequest } from "next/server";

import { editableAgentIds } from "@/lib/api/agent-edit-guard";
import {
  reconcileActiveRunsAgainstRuntime,
  type ActiveRunRow,
} from "@/lib/api/background-runs-reconcile";
import { NO_STORE, resolveFeedAccess, type FeedAccess } from "@/lib/api/feed";
import {
  commentMutationFlags,
  type CommentMutationFlags,
} from "@/lib/discussion/comment-access";
import {
  commentCursor,
  olderThanCursorFilter,
  parseCommentCursor,
  parseCommentPageLimit,
  sortCommentsAscending,
  type CommentCursor,
} from "@/lib/discussion/comment-pagination";
import {
  canBroadcastInChannel,
  channelAudienceUserIds,
  channelMemberAgentSlugs,
  resolveFeedChannelView,
  type FeedChannelView,
} from "@/lib/feed/access";
import { touchFeedChannel } from "@/lib/feed/channels";
import { loadFeedReplies } from "@/lib/feed/message-queries";
import { loadWorkspaceDirectory } from "@/lib/feed/directory";
import {
  enqueueFeedAgentRuns,
  MAX_AGENTS_PER_MESSAGE,
  type FeedRunRequest,
} from "@/lib/feed/feed-agent-runs";
import { notifyFeedMessage } from "@/lib/feed/notifications";
import { usesTurnEngine } from "@/lib/feed/turns/engine";
import { turnEngineActive } from "@/lib/feed/turns/runtime-gate";
import { scheduleTurnDispatch } from "@/lib/feed/turns/kick";
import { loadPendingTurnReplies } from "@/lib/feed/turns/pending";
import { postGroupMessage } from "@/lib/feed/turns/store";
import { markFeedMessageNotificationsSubjectDeleted } from "@/lib/inbox/notify";
import { DEFAULT_LOCALE, normalizeLocale } from "@/lib/i18n/locales";
import { memberOnboardingEnabled } from "@/lib/onboarding/entry";
import {
  broadcastNewlyAdded,
  newlyMentionedUserIds,
} from "@/lib/discussion/mention-edit";
import { pendingRepliesFor, type PendingReply } from "@/lib/discussion/mention-queue";
import { readDiscussionBody } from "@/lib/discussion/message-limits";
import {
  directoryNameMap,
  type MentionableAgent,
  type ProjectDirectory,
} from "@/lib/projects/directory";
import {
  mentionedAgentSlugs,
  mentionedUserIds,
  mentionsEveryone,
  normalizeEveryoneMentions,
} from "@/lib/projects/mentions";
import { resolveUserLocale } from "@/lib/projects/topic-agent-runs";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { AgentRow, FeedChannelRow, FeedMessageRow } from "@/lib/supabase/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

type Params = { params: Promise<{ channelId: string }> };

export type FeedMessagePayload = FeedMessageRow &
  CommentMutationFlags & {
    agent: Pick<AgentRow, "id" | "slug" | "name"> | null;
  };

/** A message row as selected below — the author join, before mutation flags. */
type FeedMessageJoined = FeedMessageRow & {
  agent: Pick<AgentRow, "id" | "slug" | "name"> | null;
};

const MESSAGE_SELECT = "*, agent:agents!feed_messages_agent_id_fkey(id, slug, name)";

/** An agent that was mentioned and whose run hasn't produced its reply yet. */
export type PendingAgentReply = PendingReply;

const ACTIVE_RUN_STATUSES = ["queued", "running", "waiting_approval"];

export async function GET(request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const limit = parseCommentPageLimit(request.nextUrl.searchParams.get("limit"));
  const beforeParam = request.nextUrl.searchParams.get("before");
  const before = parseCommentCursor(beforeParam);
  if (beforeParam && !before) {
    return NextResponse.json({ error: "invalid before cursor" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  // A members channel reads as nonexistent to non-members.
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;

  // Pending runs before the page: reconciling them is what lands an overdue
  // reply, and this response must carry the reply it retires the typing
  // indicator for — the project comments route says why in full. A group on
  // the turn engine lists its live turns, plus any background run still in
  // flight from before it switched.
  const pending = before
    ? []
    : usesTurnEngine(resolvedView.view.channel)
      ? [
          ...(await loadPendingTurnReplies(admin, resolved.access.tenantId, channelId)),
          ...(await pendingAgentReplies(admin, resolved.access.tenantId, channelId)),
        ]
      : await pendingAgentReplies(admin, resolved.access.tenantId, channelId);
  const loaded =
    limit === null
      ? await loadAllMessages(admin, resolved.access.tenantId, channelId)
      : await loadMessagePage(admin, resolved.access.tenantId, channelId, limit, before);
  if (!loaded.ok) {
    return NextResponse.json({ error: loaded.error }, { status: 500, headers: NO_STORE });
  }

  // Per-row edit/delete capability, so the UI's affordances can't drift from
  // what PATCH/DELETE below enforce. Same rule as the other channels.
  const rows = loaded.messages;
  const editableAgents = await editableAgentIds({
    tenantId: resolved.access.tenantId,
    agentIds: rows.map((row) => row.agent_id),
    userId: resolved.access.userId,
    callerRole: resolved.access.role,
  });

  return NextResponse.json(
    {
      messages: rows.map((row) => ({
        ...row,
        ...commentMutationFlags(row, resolved.access.userId, editableAgents),
      })),
      pending,
      has_more: loaded.hasMore,
      next_before: loaded.nextBefore,
    },
    { headers: NO_STORE },
  );
}

type LoadedMessages =
  | { ok: true; messages: FeedMessageJoined[]; hasMore: boolean; nextBefore: string | null }
  | { ok: false; error: string };

function channelMessages(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  channelId: string,
) {
  return admin
    .from("feed_messages")
    .select(MESSAGE_SELECT)
    .eq("tenant_id", tenantId)
    .eq("channel_id", channelId);
}

async function loadAllMessages(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  channelId: string,
): Promise<LoadedMessages> {
  const { data, error } = await channelMessages(admin, tenantId, channelId).order("created_at", {
    ascending: true,
  });
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    messages: (data ?? []) as FeedMessageJoined[],
    hasMore: false,
    nextBefore: null,
  };
}

/**
 * One page: the newest `limit` top-level messages older than `before`, plus
 * every reply of those parents — the client attaches replies to their parent,
 * so a page must keep threads whole or the orphaned replies would silently
 * vanish. `next_before` points at the page's oldest top-level message. Same
 * shape as the project and ticket channels' pages.
 */
async function loadMessagePage(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  channelId: string,
  limit: number,
  before: CommentCursor | null,
): Promise<LoadedMessages> {
  let query = channelMessages(admin, tenantId, channelId).is("parent_id", null);
  if (before) query = query.or(olderThanCursorFilter(before));
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);
  if (error) return { ok: false, error: error.message };

  const fetched = (data ?? []) as FeedMessageJoined[];
  const hasMore = fetched.length > limit;
  const page = fetched.slice(0, limit);
  const nextBefore = hasMore && page.length > 0 ? commentCursor(page[page.length - 1]) : null;
  if (page.length === 0) return { ok: true, messages: [], hasMore, nextBefore };

  const { data: replyData, error: replyError } = await loadFeedReplies(
    admin,
    tenantId,
    channelId,
    page.map((row) => row.id),
  );
  if (replyError) return { ok: false, error: replyError.message };

  return {
    ok: true,
    messages: sortCommentsAscending([...page, ...((replyData ?? []) as FeedMessageJoined[])]),
    hasMore,
    nextBefore,
  };
}

export async function POST(request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  const checkedBody = readDiscussionBody(body.body);
  if (!checkedBody.ok) {
    return NextResponse.json({ error: checkedBody.error }, { status: checkedBody.status, headers: NO_STORE });
  }
  const clientId = uuidOrNull(body.client_id);
  if (body.client_id != null && !clientId) return NextResponse.json({ error: "Invalid message ID." }, { status: 400, headers: NO_STORE });
  const rawText = checkedBody.text;
  const parentId = uuidOrNull(body.parent_id);
  if (body.parent_id != null && !parentId) {
    return NextResponse.json({ error: "parent_id must be a UUID" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  // A members channel reads as nonexistent to non-members.
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;
  const { channel } = resolvedView.view;
  // `@everyone` is the announcement escape hatch, addressed to this channel's
  // audience and honored for workspace owners/admins — plus, in a members
  // channel, its managers.
  const canBroadcast = canBroadcastInChannel(resolved.access, resolvedView.view);
  // The composer inserts the broadcast token when someone picks `@everyone`
  // from the suggestions — but nothing makes them pick it, and a typed
  // `@everyone` parses as nothing at all: an announcement that reads to the
  // whole channel as delivered and in fact notified no one. Normalizing makes
  // the text mean what it says — and ONLY for an author who may broadcast
  // here, so that an inert `@everyone` keeps looking inert instead of gaining
  // a chip that promises a delivery it cannot make.
  const text = canBroadcast ? normalizeEveryoneMentions(rawText) : rawText;
  if (channel.archived_at) {
    return NextResponse.json({ error: "group is archived" }, { status: 409, headers: NO_STORE });
  }

  if (parentId) {
    // One-level threads: the parent must be a live top-level message in the
    // same channel.
    const { data: parent, error: parentError } = await admin
      .from("feed_messages")
      .select("id, parent_id, channel_id")
      .eq("tenant_id", resolved.access.tenantId)
      .eq("id", parentId)
      .maybeSingle();
    if (parentError) {
      return NextResponse.json({ error: parentError.message }, { status: 500, headers: NO_STORE });
    }
    if (!parent || parent.channel_id !== channelId) {
      return NextResponse.json({ error: "parent message not found" }, { status: 404, headers: NO_STORE });
    }
    if (parent.parent_id !== null) {
      return NextResponse.json(
        { error: "replies to replies are not supported" },
        { status: 400, headers: NO_STORE },
      );
    }
  }

  if (await turnEngineActive(admin, channel)) {
    return postWithTurnEngine({
      admin,
      access: resolved.access,
      channel,
      canBroadcast,
      messageId: clientId ?? crypto.randomUUID(),
      parentId,
      text,
    });
  }

  const { data, error } = await admin
    .from("feed_messages")
    .insert({
      ...(clientId ? { id: clientId } : {}),
      tenant_id: resolved.access.tenantId,
      channel_id: channelId,
      parent_id: parentId,
      author_id: resolved.access.userId,
      body: text,
    })
    .select("*")
    .single();
  if (error?.code === "23505" && clientId) {
    const { data: existing } = await admin.from("feed_messages").select("*")
      .eq("id", clientId).eq("tenant_id", resolved.access.tenantId).eq("channel_id", channelId)
      .eq("author_id", resolved.access.userId).is("agent_id", null).maybeSingle();
    if (existing && existing.body === text && existing.parent_id === parentId) {
      return NextResponse.json({ message: existing, queued_agents: [] }, { headers: NO_STORE });
    }
    return NextResponse.json({ error: "This message ID has already been used." }, { status: 409, headers: NO_STORE });
  }
  if (error || !data) {
    return NextResponse.json(
      { error: error?.message ?? "failed to create message" },
      { status: 500, headers: NO_STORE },
    );
  }
  const message = data as FeedMessageRow;
  await touchFeedChannel(admin, channelId, message.created_at);

  const { directory, names, mentionedPeople, broadcastToWorkspace, mentionedAgents } =
    await resolveMessageMentions(admin, resolved.access, channel, text, canBroadcast);

  await notifyFeedMessage({
    admin,
    tenantId: resolved.access.tenantId,
    channel,
    messageId: message.id,
    parentId,
    authorUserId: resolved.access.userId,
    mentionedUserIds: mentionedPeople,
    broadcastToWorkspace,
    body: text,
    names,
  });

  // `@agent` runs the agent; its reply is posted back into this thread when
  // the run finishes (src/lib/feed/feed-agent-runs.ts).
  let queuedAgents: string[] = [];
  if (mentionedAgents.length > 0) {
    const caller = directory.people.find((person) => person.userId === resolved.access.userId);
    const locale = await resolveUserLocale(admin, resolved.access.userId);
    const onboarding = channel.onboarding_owner_user_id === resolved.access.userId
      ? (await admin.from("member_onboardings")
        .select("step, locale, setup_state, project_id, table_id, agent_manager_slug, project_manager_slug, office_agent_slug")
        .eq("tenant_id", resolved.access.tenantId).eq("user_id", resolved.access.userId)
        .eq("channel_id", channel.id).maybeSingle()).data ?? undefined
      : undefined;
    const requests: FeedRunRequest[] = mentionedAgents.map((agent) => ({
      admin,
      tenantId: resolved.access.tenantId,
      channel,
      onboarding: onboarding ? {
        ...onboarding,
        locale: normalizeLocale(onboarding.locale),
        guided_actions_enabled: memberOnboardingEnabled(),
      } : undefined,
      message,
      threadRootId: parentId ?? message.id,
      // A channel-level mention is answered in the channel; a mention inside a
      // thread is answered in that thread.
      replyParentId: parentId,
      agent: { id: agent.agentId, slug: agent.slug, name: agent.name },
      requestedByUserId: resolved.access.userId,
      requestedByEmail: resolved.access.userEmail,
      requestedByName: caller?.name ?? null,
      locale,
      names,
    }));
    const outcomes = await enqueueFeedAgentRuns(requests);
    queuedAgents = outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.agentSlug);
  }

  return NextResponse.json(
    { message, queued_agents: queuedAgents },
    { status: 201, headers: NO_STORE },
  );
}

type MessageMentions = {
  directory: ProjectDirectory;
  names: Map<string, string>;
  mentionedPeople: string[];
  broadcastToWorkspace: boolean;
  mentionedAgents: MentionableAgent[];
};

/** Who a new message notifies and which agents it wakes. Both engines share it. */
async function resolveMessageMentions(
  admin: ReturnType<typeof supabaseAdmin>,
  access: FeedAccess,
  channel: FeedChannelRow,
  text: string,
  canBroadcast: boolean,
): Promise<MessageMentions> {
  // The feed's mention directory is the channel's audience: the whole
  // workspace in a public channel, the member set in a members channel
  // (docs/plans/hq-channels.md amendment §2). An `@` that names anyone
  // outside it is inert. `names` keeps the unfiltered workspace directory so
  // already-posted mentions of past members still render their names.
  const directory = await loadWorkspaceDirectory(admin, access.tenantId).catch(() => ({
    people: [],
    agents: [],
  }));
  const names = directoryNameMap(directory);
  const audience = await channelAudienceUserIds(admin, channel).catch(() => [] as string[]);
  const audienceSet = audience === null ? null : new Set(audience);
  const memberUserIds = new Set(directory.people.map((person) => person.userId));
  const mentionedPeople = mentionedUserIds(text).filter(
    (userId) =>
      memberUserIds.has(userId) && (audienceSet === null || audienceSet.has(userId)),
  );
  const broadcastToWorkspace = canBroadcast && mentionsEveryone(text);
  // Mentioning an agent RUNS it. In a group, being in the group is the gate
  // on both sides (`personMayAskGroupAgents`): the agent was added to this
  // group and may still be in it, and the poster is one of the group's
  // people. A mention that doesn't clear both stays inert.
  // Cap AFTER that filter, so an inert mention (an agent nobody added, one
  // whose membership stopped counting) never consumes one of the dispatch slots.
  const agentAudience =
    audienceSet === null || audienceSet.has(access.userId)
      ? await channelMemberAgentSlugs(admin, channel).catch(() => new Set<string>())
      : new Set<string>();
  // The personal welcome group is no exception: its composer remembers a
  // recipient (the Agent Manager at first) and writes that mention into the
  // body itself, the way a Page's dock does, so a post that names nobody
  // wakes nobody — and the sender can see exactly who will answer.
  const recipients = mentionedAgentSlugs(text);
  const mentionedAgents = recipients
    .filter((slug) => agentAudience.has(slug))
    .map((slug) => directory.agents.find((agent) => agent.slug === slug))
    .filter((agent): agent is (typeof directory.agents)[number] => Boolean(agent))
    .slice(0, MAX_AGENTS_PER_MESSAGE);
  return { directory, names, mentionedPeople, broadcastToWorkspace, mentionedAgents };
}

/**
 * The turn engine's send path (docs/plans/robust-group-chat.md): the message
 * and the turns it starts or joins are written in one transaction, then the
 * dispatcher is kicked. A retried send (same client id) replays instead of
 * posting twice, and its turns already exist, so a crash between the two
 * steps can no longer drop a mention. The agent's reply arrives as its own
 * live card, written by the agent computer.
 */
async function postWithTurnEngine(input: {
  admin: ReturnType<typeof supabaseAdmin>;
  access: FeedAccess;
  channel: FeedChannelRow;
  canBroadcast: boolean;
  messageId: string;
  parentId: string | null;
  text: string;
}): Promise<NextResponse> {
  const { admin, access, channel, text } = input;
  const mentions = await resolveMessageMentions(admin, access, channel, text, input.canBroadcast);
  const locale =
    mentions.mentionedAgents.length > 0 ? await resolveUserLocale(admin, access.userId) : DEFAULT_LOCALE;
  const posted = await postGroupMessage(admin, {
    tenantId: access.tenantId,
    channelId: channel.id,
    authorId: access.userId,
    messageId: input.messageId,
    parentId: input.parentId,
    body: text,
    agents: mentions.mentionedAgents.map((agent) => ({ id: agent.agentId, slug: agent.slug })),
    locale,
  });
  if (!posted.ok) {
    return NextResponse.json({ error: posted.error }, { status: posted.status, headers: NO_STORE });
  }

  const { data: message } = await admin
    .from("feed_messages")
    .select("*")
    .eq("tenant_id", access.tenantId)
    .eq("id", posted.posted.message.id)
    .maybeSingle();
  if (!message) {
    return NextResponse.json({ error: "failed to load the message" }, { status: 500, headers: NO_STORE });
  }
  const queuedAgents = posted.posted.turns.map((turn) => turn.agent_slug);
  if (posted.posted.replayed) {
    return NextResponse.json({ message, queued_agents: queuedAgents }, { headers: NO_STORE });
  }

  await notifyFeedMessage({
    admin,
    tenantId: access.tenantId,
    channel,
    messageId: message.id,
    parentId: input.parentId,
    authorUserId: access.userId,
    mentionedUserIds: mentions.mentionedPeople,
    broadcastToWorkspace: mentions.broadcastToWorkspace,
    body: text,
    names: mentions.names,
  });
  if (posted.posted.turns.length > 0) scheduleTurnDispatch(access.tenantId);

  return NextResponse.json({ message, queued_agents: queuedAgents }, { status: 201, headers: NO_STORE });
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }

  const messageId = uuidOrNull(body.message_id ?? body.id);
  if (!messageId) {
    return NextResponse.json({ error: "message_id is required" }, { status: 400, headers: NO_STORE });
  }
  const checkedBody = readDiscussionBody(body.body);
  if (!checkedBody.ok) {
    return NextResponse.json({ error: checkedBody.error }, { status: checkedBody.status, headers: NO_STORE });
  }
  const rawText = checkedBody.text;

  const admin = supabaseAdmin();
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;
  // Only an author who may broadcast here gets a typed `@everyone` turned into
  // the token — same rule as the send path, so an edit can neither gain nor
  // lose the escape hatch.
  const text = canBroadcastInChannel(resolved.access, resolvedView.view)
    ? normalizeEveryoneMentions(rawText)
    : rawText;
  const target = await loadMutableMessage(admin, {
    access: resolved.access,
    channelId,
    messageId,
  });
  if (!target.ok) return target.response;
  if (!target.flags.can_edit) {
    return NextResponse.json(
      { error: "message not found or not editable" },
      { status: 403, headers: NO_STORE },
    );
  }

  const { data, error } = await admin
    .from("feed_messages")
    .update({ body: text })
    .eq("tenant_id", resolved.access.tenantId)
    .eq("channel_id", channelId)
    .eq("id", messageId)
    .select("*")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!data) {
    return NextResponse.json(
      { error: "message not found or not editable" },
      { status: 403, headers: NO_STORE },
    );
  }

  await notifyFeedMessageEdit({
    admin,
    access: resolved.access,
    view: resolvedView.view,
    messageId,
    previous: target.message,
    nextBody: text,
  });

  return NextResponse.json(
    { message: { ...(data as FeedMessageRow), ...target.flags } },
    { headers: NO_STORE },
  );
}

/**
 * Notify the people an edit newly names.
 *
 * Mentioning someone used to be a send-time-only event, so the ordinary way
 * people loop a colleague in — post, notice you left them out, edit them in —
 * reached nobody, while the edited message sat in the channel looking exactly
 * like one that had been delivered. Only the names the edit ADDED are news:
 * the thread has already heard about the message itself, and re-pinging it
 * over a typo fix is how a channel teaches people to ignore it.
 *
 * The notification is attributed to the message's own author, which is not
 * necessarily the editor (an agent's post can be edited by someone who may
 * edit that agent) — `newlyMentionedUserIds` drops the editor, and the
 * fan-out drops the author.
 *
 * Best-effort, like every other fan-out here: an edit that saved must not
 * report failure because a notification didn't.
 */
async function notifyFeedMessageEdit(input: {
  admin: ReturnType<typeof supabaseAdmin>;
  access: FeedAccess;
  view: FeedChannelView;
  messageId: string;
  previous: MutableFeedMessage;
  nextBody: string;
}): Promise<void> {
  const added = newlyMentionedUserIds({
    previousBody: input.previous.body,
    nextBody: input.nextBody,
    authorUserId: input.access.userId,
  });
  // An `@everyone` the edit introduced is an announcement nobody has heard —
  // but only from an author who may broadcast here, exactly as at send time.
  const broadcast =
    broadcastNewlyAdded({ previousBody: input.previous.body, nextBody: input.nextBody }) &&
    canBroadcastInChannel(input.access, input.view);
  if (added.length === 0 && !broadcast) return;

  const { channel } = input.view;
  const directory = await loadWorkspaceDirectory(input.admin, input.access.tenantId).catch(
    () => ({ people: [], agents: [] }),
  );
  const audience = await channelAudienceUserIds(input.admin, channel).catch(() => [] as string[]);
  const audienceSet = audience === null ? null : new Set(audience);
  const memberUserIds = new Set(directory.people.map((person) => person.userId));
  const reachable = added.filter(
    (userId) => memberUserIds.has(userId) && (audienceSet === null || audienceSet.has(userId)),
  );
  if (reachable.length === 0 && !broadcast) return;

  await notifyFeedMessage({
    admin: input.admin,
    tenantId: input.access.tenantId,
    channel,
    messageId: input.messageId,
    parentId: input.previous.parent_id,
    authorUserId: input.previous.author_id,
    agentId: input.previous.agent_id,
    mentionedUserIds: reachable,
    broadcastToWorkspace: broadcast,
    mentionsOnly: true,
    body: input.nextBody,
    names: directoryNameMap(directory),
  });
}

/**
 * Delete a message you control — your own, or one posted by an agent you may
 * edit. Replies cascade with their parent (the FK is `on delete cascade`),
 * which matches how a deleted Slack message takes its thread with it, so the
 * notifications for those replies are marked deleted alongside the parent's.
 *
 * The notifications are marked, never removed: their emails have already been
 * delivered, so the inbox keeps a row saying the message was deleted rather
 * than leaving the recipient with a mail for something it denies happened.
 */
export async function DELETE(request: NextRequest, { params }: Params) {
  const { channelId } = await params;
  const resolved = await resolveFeedAccess();
  if (!resolved.ok) return resolved.response;

  const messageId = uuidOrNull(request.nextUrl.searchParams.get("message_id"));
  if (!messageId) {
    return NextResponse.json({ error: "message_id is required" }, { status: 400, headers: NO_STORE });
  }

  const admin = supabaseAdmin();
  // The same view check the other methods make: someone who is no longer in a
  // members-only group does not act in it, even on their own messages.
  const resolvedView = await resolveFeedChannelView(admin, resolved.access, channelId);
  if (!resolvedView.ok) return resolvedView.response;
  const target = await loadMutableMessage(admin, {
    access: resolved.access,
    channelId,
    messageId,
  });
  if (!target.ok) return target.response;
  if (!target.flags.can_delete) {
    return NextResponse.json(
      { error: "message not found or not deletable" },
      { status: 403, headers: NO_STORE },
    );
  }

  // Read the replies before the cascade takes them, so their notifications can
  // be cleared too.
  const { data: replies } = await admin
    .from("feed_messages")
    .select("id")
    .eq("tenant_id", resolved.access.tenantId)
    .eq("channel_id", channelId)
    .eq("parent_id", messageId);

  const { data, error } = await admin
    .from("feed_messages")
    .delete()
    .eq("tenant_id", resolved.access.tenantId)
    .eq("channel_id", channelId)
    .eq("id", messageId)
    .select("id")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
  }
  if (!data) {
    return NextResponse.json(
      { error: "message not found or not deletable" },
      { status: 403, headers: NO_STORE },
    );
  }

  await markFeedMessageNotificationsSubjectDeleted(admin, {
    tenantId: resolved.access.tenantId,
    messageIds: [messageId, ...((replies ?? []) as { id: string }[]).map((row) => row.id)],
  });
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}

/**
 * Load a message in this channel together with what the caller may do to it.
 * Missing rows read as 404; the caller turns a false flag into 403.
 */
async function loadMutableMessage(
  admin: ReturnType<typeof supabaseAdmin>,
  params: { access: FeedAccess; channelId: string; messageId: string },
): Promise<
  | { ok: true; flags: CommentMutationFlags; message: MutableFeedMessage }
  | { ok: false; response: NextResponse<{ error: string }> }
> {
  const { data, error } = await admin
    .from("feed_messages")
    .select("id, author_id, agent_id, parent_id, body, status")
    .eq("tenant_id", params.access.tenantId)
    .eq("channel_id", params.channelId)
    .eq("id", params.messageId)
    .maybeSingle();
  if (error) {
    return {
      ok: false,
      response: NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE }),
    };
  }
  if (!data) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "message not found" },
        { status: 404, headers: NO_STORE },
      ),
    };
  }
  const message = data as MutableFeedMessage & { status?: string };
  // An agent's live card is still being written: an edit would be
  // overwritten by its next frame, and a deleted card written again.
  if (message.status === "streaming") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "This reply is still being written. Stop it first, or wait until it finishes." },
        { status: 409, headers: NO_STORE },
      ),
    };
  }
  const editableAgents = await editableAgentIds({
    tenantId: params.access.tenantId,
    agentIds: [message.agent_id],
    userId: params.access.userId,
    callerRole: params.access.role,
  });
  return {
    ok: true,
    flags: commentMutationFlags(message, params.access.userId, editableAgents),
    message,
  };
}

/**
 * The parts of a message an edit or delete needs: who owns it (for the
 * permission flags), where it sits (for the notification's deep link), and the
 * body being replaced — an edit's fan-out is a diff against it, so the old text
 * has to be read before the update overwrites it.
 */
type MutableFeedMessage = {
  author_id: string | null;
  agent_id: string | null;
  parent_id: string | null;
  body: string;
};

/**
 * Agent runs this channel is still waiting on, so the UI can show "thinking…"
 * next to the thread instead of silence between the mention and the reply.
 * Reconciling here means the polling UI is itself the trigger that lands the
 * answer, same as the other channel surfaces.
 */
async function pendingAgentReplies(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantId: string,
  channelId: string,
): Promise<PendingAgentReply[]> {
  const listActive = async () => {
    const { data } = await admin
      .from("background_agent_runs")
      .select("id, tenant_id, agent_id, session_id, runtime_run_id, status, metadata, created_at, updated_at")
      .eq("tenant_id", tenantId)
      .eq("trigger_kind", "feed_channel")
      .in("status", ACTIVE_RUN_STATUSES)
      .filter("metadata->feed_channel->>channel_id", "eq", channelId)
      .order("created_at", { ascending: true })
      .limit(20);
    return (data ?? []) as (ActiveRunRow & {
      agent_id: string | null;
      metadata: unknown;
    })[];
  };
  const rows = await listActive();
  if (rows.length === 0) return [];

  let active = await reconcileActiveRunsAgainstRuntime(rows);
  // A run reconciled just now hands the turn to the next mentioned agent,
  // whose row is registered AFTER the listing above. Re-list once, or this
  // response says nothing is pending and the group relaxes to its idle poll
  // right as that agent starts. A row this fresh is trusted without a probe.
  if (active.length < rows.length) {
    const known = new Set(rows.map((run) => run.id));
    const fresh = await listActive();
    active = [...active, ...fresh.filter((run) => !known.has(run.id))];
  }
  return pendingRepliesFor(active, "feed_channel");
}

function uuidOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
}
