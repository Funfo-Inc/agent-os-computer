import "server-only";

import { MAX_AGENTS_PER_DISCUSSION_MESSAGE } from "@/lib/discussion/agent-runs";
import { canDispatchFromDepth } from "@/lib/discussion/mention-chain";
import { channelAudienceUserIds, channelMemberAgentSlugs, personMayAskGroupAgents } from "@/lib/feed/access";
import { loadFeedChannel } from "@/lib/feed/channels";
import { loadWorkspaceDirectory } from "@/lib/feed/directory";
import {
  groupReplyBody,
  groupReplyCandidates,
  groupReplyMayHandOff,
  type GroupMessageAuthor,
} from "@/lib/feed/group-reply-hand-off";
import { mentionedAudienceUserIds, notifyFeedMessage } from "@/lib/feed/notifications";
import { normalizeLocale } from "@/lib/i18n/locales";
import { resolveAgentReplyMentions } from "@/lib/projects/agent-reply-mentions";
import { directoryNameMap, type ProjectDirectory } from "@/lib/projects/directory";
import { notifyProjectComment } from "@/lib/projects/notifications";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";
import { notifyTaskComment } from "@/lib/tasks/notifications";

import { parseReplyCard } from "./card";
import { scheduleTurnDispatch } from "./kick";
import { isUuid, type RuntimeTurn } from "./runtime-auth";
import { chainTurn, startTurnsForMessage } from "./store";

/**
 * What a finished reply does in a project or ticket discussion, the turn
 * engine's counterpart of those surfaces' `postReply` on the old engine: it
 * notifies like any comment there, and in a project discussion a reply that
 * names a colleague brings it in, one level deep (agent-reply-mentions.ts),
 * on the authority of the person who started the chain. A group reply
 * notifies too, and brings in the group's agents it names, one level deep as
 * well (group-reply-hand-off.ts). Every reply's notification quotes the
 * message it answers (the turn's trigger) and tells whoever asked that it is
 * a reply to them.
 *
 * Best-effort, as everywhere in discussions: a reply that landed must not
 * report failure over a notification or a hand-off.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * What a turn that ended `done` does next, whoever ended it: the agent
 * computer's complete call, or the lease sweep closing it from the probe's
 * answer.
 */
export async function afterTurnReply(admin: SupabaseAdmin, turn: RuntimeTurn): Promise<void> {
  // A client's conversation has nobody here to notify and no colleague to
  // bring in: the reply reaches its readers as the client's events.
  if (turn.surface === "client") return;
  if (turn.surface === "group") await afterGroupReply(admin, turn);
  else await afterDiscussionReply(admin, turn);
}

export async function afterDiscussionReply(admin: SupabaseAdmin, turn: RuntimeTurn): Promise<void> {
  if (!turn.reply_message_id) return;
  try {
    if (turn.surface === "project") await afterProjectReply(admin, turn, turn.reply_message_id);
    else if (turn.surface === "ticket") await afterTicketReply(admin, turn, turn.reply_message_id);
  } catch (error) {
    console.error("[discussion turns] reply follow-up failed", error instanceof Error ? error.message : error);
  }
}

async function afterProjectReply(admin: SupabaseAdmin, turn: RuntimeTurn, replyId: string): Promise<void> {
  const { project_id: projectId, anchor_kind: anchorKind, anchor_ref: anchorRef } = turn;
  if (!projectId || !anchorKind || !anchorRef) return;
  const { data: reply } = await admin
    .from("project_comments")
    .select("id, parent_id, body")
    .eq("tenant_id", turn.tenant_id)
    .eq("id", replyId)
    .maybeSingle();
  if (!reply) return;

  const resolved = await resolveAgentReplyMentions(admin, {
    tenantId: turn.tenant_id,
    projectId,
    body: reply.body,
    origin: canDispatchFromDepth(turn.mention_depth)
      ? {
          runId: turn.id,
          author: { id: turn.agent_id, slug: turn.agent_slug, name: turn.agent_slug },
          requestedByUserId: turn.requested_by,
          locale: normalizeLocale(turn.locale),
          mentionDepth: turn.mention_depth,
        }
      : undefined,
  });
  if (resolved.wake.length > 0) {
    const turns = await chainTurn(admin, turn.id, {
      body: resolved.body,
      agents: resolved.wake.map((agent) => ({ id: agent.agentId, slug: agent.slug })),
    });
    if (turns.length > 0) scheduleTurnDispatch(turn.tenant_id);
  }

  await notifyProjectComment({
    admin,
    tenantId: turn.tenant_id,
    projectId,
    commentId: reply.id,
    anchorKind,
    anchorRef,
    topicId: anchorKind === "topic" ? anchorRef : null,
    // The artifact's display label arrives only with a person's post; the
    // notification falls back to the anchor's own name.
    anchorName: null,
    parentId: reply.parent_id,
    replyToMessageId: turn.trigger_message_id,
    authorUserId: null,
    agentId: turn.agent_id,
    answeredUserIds: turn.requested_by ? [turn.requested_by] : [],
    body: resolved.body,
    names: resolved.names,
  });
}

async function afterTicketReply(admin: SupabaseAdmin, turn: RuntimeTurn, replyId: string): Promise<void> {
  if (!turn.ticket_id) return;
  const { data: reply } = await admin
    .from("task_comments")
    .select("id, parent_id, body")
    .eq("tenant_id", turn.tenant_id)
    .eq("id", replyId)
    .maybeSingle();
  if (!reply) return;
  await notifyTaskComment({
    admin,
    tenantId: turn.tenant_id,
    ticketId: turn.ticket_id,
    agentId: turn.agent_id,
    parentId: reply.parent_id,
    replyToMessageId: turn.trigger_message_id,
    answeredUserIds: turn.requested_by ? [turn.requested_by] : [],
    body: reply.body,
    commentId: reply.id,
  });
}

/**
 * The finished reply notifies like any group message — the people it
 * mentions and, in a thread, the thread's participants — plus the people it
 * answers: the card names them, Lark-style, and naming someone without
 * telling them would leave them watching a card. Before that, the agents of
 * the group the reply names are woken (`handOffGroupReply`). Best-effort, as
 * everywhere in the feed: a reply that landed must not report failure over a
 * notification or a hand-off.
 */
async function afterGroupReply(admin: SupabaseAdmin, turn: RuntimeTurn): Promise<void> {
  if (!turn.channel_id || !turn.reply_message_id) return;
  try {
    const channel = await loadFeedChannel(admin, turn.tenant_id, turn.channel_id);
    const { data: message } = await admin
      .from("feed_messages")
      .select("id, parent_id, body, card")
      .eq("tenant_id", turn.tenant_id)
      .eq("id", turn.reply_message_id)
      .maybeSingle();
    if (!channel || !message) return;
    const card = parseReplyCard(message.card);
    const audience = await channelAudienceUserIds(admin, channel);
    const askers = [turn.requested_by, card?.mention ?? null].filter(
      (id): id is string => isUuid(id) && (audience === null || audience.includes(id)),
    );
    const directory = await loadWorkspaceDirectory(admin, turn.tenant_id).catch(
      () => ({ people: [], agents: [] }) satisfies ProjectDirectory,
    );
    const body = await handOffGroupReply(admin, turn, channel, message, directory).catch((error) => {
      console.error("[feed turns] reply hand-off failed", error instanceof Error ? error.message : error);
      return message.body;
    });
    await notifyFeedMessage({
      admin,
      tenantId: turn.tenant_id,
      channel,
      messageId: message.id,
      parentId: message.parent_id,
      replyToMessageId: turn.trigger_message_id,
      authorUserId: null,
      agentId: turn.agent_id,
      mentionedUserIds: [
        ...new Set([...(await mentionedAudienceUserIds(admin, turn.tenant_id, channel, body)), ...askers]),
      ],
      answeredUserIds: askers,
      body,
      names: directoryNameMap(directory),
    });
  } catch (error) {
    console.error("[feed turns] reply notification failed", error instanceof Error ? error.message : error);
  }
}

/**
 * Wakes the agents a group reply names and returns the reply as it now reads.
 * The gates are the `group_post` route's (`/api/runtime/feed/post`): the
 * agents are in the group, the person who asked is one of its people, and at
 * most `MAX_AGENTS_PER_DISCUSSION_MESSAGE` are woken. One more is the reply's own:
 * a person wrote every message this turn answered, so the agents woken here
 * wake nobody in turn. The new turns answer the reply itself, on the asking
 * person's authority, and read as started by an agent (`mention_author`).
 */
async function handOffGroupReply(
  admin: SupabaseAdmin,
  turn: RuntimeTurn,
  channel: FeedChannelRow,
  message: { id: string; body: string },
  directory: ProjectDirectory,
): Promise<string> {
  // Nobody asked, or the person who asked has left the group since: nobody's
  // place in the group backs a hand-off (delegated, never granted).
  if (!turn.requested_by || !turn.channel_id) return message.body;
  if (!groupReplyMayHandOff(await turnInputAuthors(admin, turn))) return message.body;
  if (!(await personMayAskGroupAgents(admin, channel, turn.requested_by))) return message.body;

  const members = await channelMemberAgentSlugs(admin, channel);
  const candidates = groupReplyCandidates(
    message.body,
    turn.agent_slug,
    directory.agents.filter((agent) => members.has(agent.slug)),
  );
  if (candidates.length === 0) return message.body;
  // Cap AFTER the filters above, so a name that wakes nobody never takes a slot.
  const wake = candidates.slice(0, MAX_AGENTS_PER_DISCUSSION_MESSAGE);

  const body = groupReplyBody(message.body, wake);
  if (body !== message.body) {
    const { error } = await admin
      .from("feed_messages")
      .update({ body })
      .eq("tenant_id", turn.tenant_id)
      .eq("id", message.id);
    if (error) throw new Error(error.message);
  }
  const turns = await startTurnsForMessage(admin, {
    messageId: message.id,
    agents: wake.map((agent) => ({ id: agent.agentId, slug: agent.slug })),
    requestedBy: turn.requested_by,
    locale: normalizeLocale(turn.locale),
  });
  if (turns.length > 0) scheduleTurnDispatch(turn.tenant_id);
  return body;
}

/** Who wrote each message a group turn answered: the one that started it and any that joined it. */
async function turnInputAuthors(admin: SupabaseAdmin, turn: RuntimeTurn): Promise<GroupMessageAuthor[]> {
  const { data: inputs, error } = await admin.from("agent_turn_inputs").select("message_id").eq("turn_id", turn.id);
  if (error) throw new Error(error.message);
  const ids = [
    ...new Set([turn.trigger_message_id, ...((inputs ?? []) as { message_id: string }[]).map((row) => row.message_id)]),
  ].filter((id): id is string => Boolean(id));
  if (ids.length === 0) return [];
  const { data: rows, error: readError } = await admin
    .from("feed_messages")
    .select("id, author_id, agent_id")
    .eq("tenant_id", turn.tenant_id)
    .in("id", ids);
  if (readError) throw new Error(readError.message);
  const found = (rows ?? []) as (GroupMessageAuthor & { id: string })[];
  // A message that is gone cannot vouch for the turn: no hand-off.
  return found.length === ids.length ? found : [];
}
