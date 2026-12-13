import "server-only";

import { fitContextWindow, CONTEXT_MESSAGE_LIMIT, KICKOFF_CHAR_BUDGET } from "@/lib/discussion/context-window";
import { fileTokensToAgentText } from "@/lib/discussion/file-tokens";
import { feedMemoryResource } from "@/lib/discussion/memory-resources";
import { channelAudienceUserIds, channelMemberAgentSlugs, isMembersChannel } from "@/lib/feed/access";
import { loadFeedChannel } from "@/lib/feed/channels";
import { groupMentionLine } from "@/lib/feed/group-mention-line";
import { groupHandOffLines, groupReplyMayHandOff } from "@/lib/feed/group-reply-hand-off";
import { normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { translate } from "@/lib/i18n/translate";
import { memberOnboardingEnabled } from "@/lib/onboarding/entry";
import { onboardingGroupContext } from "@/lib/onboarding/group-context";
import type { MentionableAgent, ProjectDirectory } from "@/lib/projects/directory";
import { mentionsToPlainText } from "@/lib/projects/mentions";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow } from "@/lib/supabase/types";

import { ACCESS_ERROR_PREFIX, groupConversationKey, type TurnPrompt } from "./delivery";
import { joinsRunningTurn, type TurnDelivery } from "./types";

/**
 * What a group turn's delivery tells the agent beyond the messages
 * themselves: the per-turn instructions the old engine's kickoff prompt
 * carried (which group, who reads the reply, how to attach a file), the
 * conversation since the agent last spoke, and the memory thread to keep.
 *
 * Rendered here, at delivery time, rather than when the message was posted:
 * a queued agent reads the replies of the agents before it, and access is
 * checked against the group as it is now. Membership and grants may change
 * while a turn waits; an answer must never go out on the audience captured
 * at post time.
 */

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

export type TurnPromptResult =
  | { ok: true; prompt: TurnPrompt }
  /** `skip`: a follow-up whose author lost access is left in the group as context, undelivered. */
  | { ok: false; error: string; skip: boolean };

type ContextRow = {
  id: string;
  body: string;
  author_id: string | null;
  agent_id: string | null;
  parent_id: string | null;
  status: string;
  created_at: string;
};

export async function buildGroupTurnPrompt(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  directory: ProjectDirectory,
  names: ReadonlyMap<string, string>,
): Promise<TurnPromptResult> {
  const { turn } = delivery;
  const locale = normalizeLocale(turn.locale);
  const redirect = joinsRunningTurn(turn);
  const channel = turn.channel_id ? await loadFeedChannel(admin, turn.tenant_id, turn.channel_id) : null;
  const denied = (reason: string): TurnPromptResult => ({
    ok: false,
    error: `${ACCESS_ERROR_PREFIX}${reason}`,
    skip: redirect,
  });
  if (!channel || channel.archived_at) return denied("the group was archived or deleted");

  const people = [
    ...new Set(
      [turn.requested_by, ...delivery.inputs.map((message) => message.author_id)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
  if (people.length === 0) return denied("nobody asked for this turn");
  const { data: members } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", turn.tenant_id)
    .in("user_id", people);
  const memberIds = new Set(((members ?? []) as { user_id: string }[]).map((row) => row.user_id));
  if (people.some((id) => !memberIds.has(id))) {
    return denied("the person who asked is no longer in this agent computer");
  }
  const [eligible, audience] = await Promise.all([
    channelMemberAgentSlugs(admin, channel),
    channelAudienceUserIds(admin, channel),
  ]);
  if (!eligible.has(turn.agent_slug)) return denied("the agent is no longer in this group");
  if (audience !== null && people.some((id) => !audience.includes(id))) {
    return denied("the person who asked is no longer in this group");
  }

  const asker = turn.requested_by ? directory.people.find((person) => person.userId === turn.requested_by) : null;
  // Whom this reply may bring in (group-reply-hand-off.ts): the group's other
  // agents, or null when the reply wakes nobody. The asking person is one of
  // the group's people (checked above), which is what lets them wake its agents.
  const peers: MentionableAgent[] | null =
    turn.requested_by && groupReplyMayHandOff(delivery.inputs)
      ? directory.agents.filter((agent) => eligible.has(agent.slug) && agent.slug !== turn.agent_slug)
      : null;
  const thread = await legacyMemoryThread(admin, turn.tenant_id, turn.agent_id, channel.id);
  const requestContext: Record<string, string> = {
    tenant_id: turn.tenant_id,
    trigger_kind: "feed_channel",
    // An agent's post started this turn: the woken agent must not treat it
    // as the person's own request (mention-chain.ts).
    mention_author: delivery.inputs.some((message) => message.agent_id && !message.author_id) ? "agent" : "person",
    feed_channel_id: channel.id,
    agent_turn_id: turn.id,
    // A group draws the connect cards an agent asks for under its reply
    // (reply-connect-requests.tsx). The agent computer shows them only where
    // it is told so (CONNECT_CARDS_CONTEXT_KEY in agentos-turns.ts).
    connect_cards: "1",
  };
  if (turn.requested_by) {
    requestContext.user_id = turn.requested_by;
    requestContext.owner_user_id = turn.requested_by;
  }
  if (asker?.email) requestContext.user_email = asker.email;
  if (thread) requestContext.session_id = thread;

  return {
    ok: true,
    prompt: {
      conversation: {
        key: groupConversationKey(channel.id),
        surface: "group",
        id: channel.id,
        title: `#${channel.name.trim() || channel.slug}`,
      },
      memory: { thread, resource: feedMemoryResource(channel.id) },
      asker: turn.requested_by
        ? {
            id: turn.requested_by,
            name: names.get(`user:${turn.requested_by}`) ?? null,
            email: asker?.email ?? null,
          }
        : null,
      requestContext,
      instructions: (await instructionLines(admin, delivery, channel, locale, names, peers)).join("\n"),
      // A redirect joins a run that already read the conversation.
      context: redirect ? null : await conversationContext(admin, delivery, locale, names),
    },
  };
}

async function instructionLines(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  channel: FeedChannelRow,
  locale: Locale,
  names: ReadonlyMap<string, string>,
  peers: ReadonlyArray<MentionableAgent> | null,
): Promise<string[]> {
  const lines = [groupMentionLine(locale, channel)];
  if (channel.purpose?.trim()) {
    lines.push(translate(locale, "Group purpose: {purpose}", { purpose: channel.purpose.trim() }));
  }
  const onboarding = await onboardingContext(admin, delivery, channel, locale);
  if (onboarding) lines.push(onboarding);
  const order = await mentionOrder(admin, delivery);
  if (order.length > 1) {
    lines.push(
      translate(
        locale,
        "This message mentioned several agents. They answer one at a time, in this order: {agents}. Build on the replies before yours instead of repeating them, and leave the agents after you their part.",
        { agents: order.map((slug) => names.get(`agent:${slug}`) ?? slug).join(", ") },
      ),
    );
  }
  // The audience line is load-bearing both ways: a public group's reply
  // leaves private-project walls, and a members group's reply does NOT reach
  // the whole agent computer.
  lines.push(
    isMembersChannel(channel)
      ? translate(
          locale,
          "Reply to this message. Your final response is posted into the group as your reply, so write it as a message to the people in the conversation — no preamble about what you are about to do, and keep it short unless detail was asked for. This is a members-only group: only the people and agents on its member list can read it.",
        )
      : translate(
          locale,
          "Reply to this message. Your final response is posted into the group as your reply, so write it as a message to the people in the conversation — no preamble about what you are about to do, and keep it short unless detail was asked for. This group is visible to everyone in the agent computer, so don't include private material from projects or conversations the whole agent computer shouldn't see.",
        ),
    translate(
      locale,
      "To attach a file from your agent computer to your reply, first upload it with the `drive_upload` tool, then put the returned id in your reply as `<file:DRIVE_OBJECT_ID|FILENAME>` on its own line — it renders as a real attachment (images show inline). Skip this if you don't have `drive_upload`.",
    ),
    ...groupHandOffLines(locale, peers),
  );
  return lines;
}

/**
 * A member's personal welcome group carries its guided-setup context, when
 * the member it belongs to is the one asking (the old engine's rule).
 */
async function onboardingContext(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  channel: FeedChannelRow,
  locale: Locale,
): Promise<string | null> {
  const owner = channel.onboarding_owner_user_id;
  if (!owner || owner !== delivery.turn.requested_by) return null;
  const { data } = await admin
    .from("member_onboardings")
    .select("step, locale, setup_state, project_id, table_id, agent_manager_slug, project_manager_slug, office_agent_slug")
    .eq("tenant_id", delivery.turn.tenant_id)
    .eq("user_id", owner)
    .eq("channel_id", channel.id)
    .maybeSingle();
  if (!data) return null;
  return onboardingGroupContext(locale, {
    ...data,
    locale: normalizeLocale(data.locale),
    guided_actions_enabled: memberOnboardingEnabled(),
  });
}

/** The agents one message mentioned, in answering order, when it was more than one. */
async function mentionOrder(admin: SupabaseAdmin, delivery: TurnDelivery): Promise<string[]> {
  const { data } = await admin
    .from("agent_turns")
    .select("agent_slug, created_at")
    .eq("tenant_id", delivery.turn.tenant_id)
    .eq("trigger_message_id", delivery.turn.trigger_message_id)
    .order("created_at", { ascending: true });
  return ((data ?? []) as { agent_slug: string }[]).map((row) => row.agent_slug);
}

/**
 * The conversation before the turn's first message, from just after the
 * agent's own latest message: what came before that it read on an earlier
 * turn, and its memory keeps. A mention inside a thread reads that thread; a
 * group-level one reads the group. Oldest first, fitted to the kickoff budget
 * with the newest kept whole.
 */
async function conversationContext(
  admin: SupabaseAdmin,
  delivery: TurnDelivery,
  locale: Locale,
  names: ReadonlyMap<string, string>,
): Promise<string | null> {
  const { turn, inputs } = delivery;
  const first = inputs[0];
  if (!first || !turn.channel_id) return null;
  let query = admin
    .from("feed_messages")
    .select("id, body, author_id, agent_id, parent_id, status, created_at")
    .eq("tenant_id", turn.tenant_id)
    .eq("channel_id", turn.channel_id)
    .lt("created_at", first.created_at);
  if (first.parent_id) query = query.or(`id.eq.${first.parent_id},parent_id.eq.${first.parent_id}`);
  const { data } = await query.order("created_at", { ascending: false }).limit(CONTEXT_MESSAGE_LIMIT);
  const newestFirst = (data ?? []) as ContextRow[];
  const ownLatest = newestFirst.findIndex((row) => row.agent_id === turn.agent_id);
  const inputIds = new Set(inputs.map((message) => message.id));
  const rows = (ownLatest === -1 ? newestFirst : newestFirst.slice(0, ownLatest))
    .filter((row) => row.status === "complete" && !inputIds.has(row.id))
    .reverse();
  if (rows.length === 0) return null;

  const agentNames = await agentNamesById(
    admin,
    rows.map((row) => row.agent_id).filter((id): id is string => Boolean(id)),
  );
  const entries = rows.map((row) => ({
    speaker: row.agent_id
      ? agentNames.get(row.agent_id) ?? translate(locale, "Agent")
      : names.get(`user:${row.author_id ?? ""}`) ?? translate(locale, "An agent computer member"),
    // Line breaks survive, indented under the speaker's line; attachments
    // keep their drive_object_id so a file shared earlier can be fetched.
    text: fileTokensToAgentText(mentionsToPlainText(row.body, names))
      .trim()
      .replace(/\r\n?/g, "\n")
      .replace(/\n/g, "\n  "),
  }));
  const budget = KICKOFF_CHAR_BUDGET - inputs.reduce((total, message) => total + message.body.length, 0);
  const fitted = fitContextWindow(
    entries.map((entry) => entry.text),
    budget,
  );
  if (fitted.length === 0) return null;
  const shown = entries.slice(entries.length - fitted.length);
  return [
    translate(locale, "Recent messages in this thread (oldest first):"),
    ...fitted.map((text, index) => `- ${shown[index].speaker}: ${text}`),
  ].join("\n");
}

async function agentNamesById(admin: SupabaseAdmin, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const { data } = await admin.from("agents").select("id, name").in("id", unique);
  return new Map(((data ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]));
}

/**
 * The memory thread the old engine kept for this agent in this group (one
 * `chat_sessions` row per group and agent, found through its latest run).
 * The adapter adopts it so switching engines doesn't make the agent forget.
 */
async function legacyMemoryThread(
  admin: SupabaseAdmin,
  tenantId: string,
  agentId: string,
  channelId: string,
): Promise<string | null> {
  const { data } = await admin
    .from("background_agent_runs")
    .select("session_id")
    .eq("tenant_id", tenantId)
    .eq("agent_id", agentId)
    .eq("trigger_kind", "feed_channel")
    .filter("metadata->feed_channel->>channel_id", "eq", channelId)
    .not("session_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { session_id?: string | null } | null)?.session_id ?? null;
}
