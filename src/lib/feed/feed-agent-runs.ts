import "server-only";

import {
  createDiscussionRunEngine,
  MAX_AGENTS_PER_DISCUSSION_MESSAGE,
  metadataString,
  DISCUSSION_CONTEXT_COLUMNS,
  type DiscussionMentionAgent,
  type DiscussionRunOutcome,
  type DiscussionRunRequestBase,
  type DiscussionRunSurface,
} from "@/lib/discussion/agent-runs";
import { feedMemoryResource } from "@/lib/discussion/memory-resources";
import { channelAudienceUserIds, channelMemberAgentSlugs, isMembersChannel } from "@/lib/feed/access";
import { loadFeedChannel, touchFeedChannel } from "@/lib/feed/channels";
import { groupMentionLine } from "@/lib/feed/group-mention-line";
import { groupHandOffLines } from "@/lib/feed/group-reply-hand-off";
import { mentionedAudienceUserIds, notifyFeedMessage } from "@/lib/feed/notifications";
import { translate } from "@/lib/i18n/translate";
import { onboardingGroupContext, type OnboardingGroupContext } from "@/lib/onboarding/group-context";
import type { FeedChannelRow } from "@/lib/supabase/types";

/**
 * `@agent` in a feed channel → an agent run whose reply lands back in the
 * channel (docs/plans/hq-channels.md).
 *
 * The lifecycle lives in the shared engine (`src/lib/discussion/agent-runs.ts`);
 * this module is the feed surface: `feed_messages` rows, run metadata under
 * `feed_channel`, and the workspace-public kickoff wording. That public-audience
 * line is load-bearing: an agent that also works inside private projects must
 * know its reply here leaves those walls.
 */

/** How many mentioned agents one message may wake. Guards against `@`-spam. */
export const MAX_AGENTS_PER_MESSAGE = MAX_AGENTS_PER_DISCUSSION_MESSAGE;

export type FeedMentionAgent = DiscussionMentionAgent;

export type FeedRunRequest = DiscussionRunRequestBase & {
  channel: FeedChannelRow;
  onboarding?: OnboardingGroupContext;
};

export type FeedRunOutcome = DiscussionRunOutcome;

type FeedAnchor = { channelId: string };

const feedSurface: DiscussionRunSurface<FeedRunRequest, FeedAnchor> = {
  triggerKind: "feed_channel",
  metadataKey: "feed_channel",
  logScope: "[feed] channel",
  // The group as people see it; the slug keeps only ASCII (「群组2 仅成员」 is `2`).
  sessionTitle: (req) => `#${req.channel.name.trim() || req.channel.slug}`,
  memoryResource: (req) => feedMemoryResource(req.channel.id),
  threadMetadata: (req) => ({
    source: "feed-channel",
    channel_id: req.channel.id,
  }),
  sessionKey: (req) => ({ field: "channel_id", value: req.channel.id }),
  runMetadata: (req) => ({
    channel_id: req.channel.id,
    channel_slug: req.channel.slug,
    message_id: req.message.id,
    thread_root_id: req.threadRootId,
    reply_parent_id: req.replyParentId,
    requested_by: req.requestedByUserId,
    locale: req.locale,
  }),
  requestContextExtras: (req) => ({ feed_channel_id: req.channel.id }),
  canStart: async (req) => {
    const channel = await loadFeedChannel(req.admin, req.tenantId, req.channel.id);
    if (!channel || channel.archived_at || !req.requestedByUserId) return false;
    const { data: member } = await req.admin.from("tenant_members").select("user_id")
      .eq("tenant_id", req.tenantId).eq("user_id", req.requestedByUserId).maybeSingle();
    if (!member) return false;
    const eligible = await channelMemberAgentSlugs(req.admin, channel);
    const audience = await channelAudienceUserIds(req.admin, channel);
    return eligible.has(req.agent.slug) && (audience === null || audience.includes(req.requestedByUserId));
  },
  introLines: (req) => {
    const lines = [groupMentionLine(req.locale, req.channel)];
    if (req.channel.purpose?.trim()) {
      lines.push(
        translate(req.locale, "Group purpose: {purpose}", {
          purpose: req.channel.purpose.trim(),
        }),
      );
    }
    if (req.onboarding) lines.push(onboardingGroupContext(req.locale, req.onboarding));
    return lines;
  },
  replyInstruction: (locale, req) =>
    [
      // The audience line is load-bearing both ways: a public group's reply
      // leaves private-project walls, and a members group's reply does NOT
      // reach the whole workspace.
      isMembersChannel(req.channel)
        ? translate(
            locale,
            "Reply to this message. Your final response is posted into the group as your reply, so write it as a message to the people in the conversation — no preamble about what you are about to do, and keep it short unless detail was asked for. This is a members-only group: only the people and agents on its member list can read it.",
          )
        : translate(
            locale,
            "Reply to this message. Your final response is posted into the group as your reply, so write it as a message to the people in the conversation — no preamble about what you are about to do, and keep it short unless detail was asked for. This group is visible to everyone in the agent computer, so don't include private material from projects or conversations the whole agent computer shouldn't see.",
          ),
      // How an agent ships its workspace artifacts into the channel: the same
      // `<file:…>` body-token contract the human composer uses, fed by the
      // `drive_upload` tool. Rendering handles agent messages too.
      translate(
        locale,
        "To attach a file from your agent computer to your reply, first upload it with the `drive_upload` tool, then put the returned id in your reply as `<file:DRIVE_OBJECT_ID|FILENAME>` on its own line — it renders as a real attachment (images show inline). Skip this if you don't have `drive_upload`.",
      ),
      // The old engine's replies wake nobody (the hand-off is the turn
      // engine's, turns/reply-effects.ts), so its agents are told so.
      ...groupHandOffLines(locale, null),
    ].join(" "),
  contextQuery: (req) =>
    req.admin
      .from("feed_messages")
      .select(DISCUSSION_CONTEXT_COLUMNS)
      .eq("tenant_id", req.tenantId)
      .eq("channel_id", req.channel.id),
  anchorOf: (req) => ({ channelId: req.channel.id }),
  anchorFromMetadata: (meta) => {
    const channelId = metadataString(meta.channel_id);
    return channelId ? { channelId } : null;
  },
  /** Insert an agent-authored message and fan out its notifications. */
  postReply: async (admin, input) => {
    const { data: channelRow } = await admin
      .from("feed_channels")
      .select("*")
      .eq("tenant_id", input.tenantId)
      .eq("id", input.anchor.channelId)
      .maybeSingle();
    if (!channelRow) {
      console.error(
        "[feed] channel disappeared before agent message could post",
        input.anchor.channelId,
      );
      return;
    }
    // Membership and grants may change while the agent is working. Never
    // publish an answer using only the audience captured at queue time.
    if (input.origin) {
      if (!input.origin.requestedByUserId) return;
      const { data: member } = await admin.from("tenant_members").select("user_id")
        .eq("tenant_id", input.tenantId).eq("user_id", input.origin.requestedByUserId).maybeSingle();
      if (!member) return;
      const eligible = await channelMemberAgentSlugs(admin, channelRow);
      if (!eligible.has(input.origin.author.slug)) return;
      const audience = await channelAudienceUserIds(admin, channelRow);
      if (audience !== null && (!input.origin.requestedByUserId || !audience.includes(input.origin.requestedByUserId))) return;
    }
    if (channelRow.archived_at) return;

    const { data, error } = await admin
      .from("feed_messages")
      .insert({
        tenant_id: input.tenantId,
        channel_id: input.anchor.channelId,
        parent_id: input.parentId,
        agent_id: input.agentId,
        body: input.body,
      })
      .select("id, created_at")
      .maybeSingle();
    if (error || !data) {
      console.error("[feed] failed to post agent channel message", error);
      return;
    }

    await touchFeedChannel(admin, input.anchor.channelId, (data as { created_at: string }).created_at);
    // Mention tokens the agent wrote into its reply notify the members they
    // name (amendment §3) — but NEVER dispatch further agent runs: this reply
    // is itself the product of a run, and mentions in a run's output must not
    // chain (depth 1). `@everyone` stays inert for agents (quiet-by-default
    // applies to agents most of all), so no broadcast either; thread
    // participants still hear about a reply as before.
    const mentionedPeople = await mentionedAudienceUserIds(
      admin,
      input.tenantId,
      channelRow as FeedChannelRow,
      input.body,
    );
    await notifyFeedMessage({
      admin,
      tenantId: input.tenantId,
      channel: channelRow,
      messageId: (data as { id: string }).id,
      parentId: input.parentId,
      authorUserId: null,
      agentId: input.agentId,
      mentionedUserIds: mentionedPeople,
      body: input.body,
    });
  },
};

export const feedDiscussionEngine = createDiscussionRunEngine(feedSurface);

/**
 * Fire one run per mentioned agent. Never throws: a runtime that's down leaves
 * a short agent-authored note in the channel instead of failing the human's
 * message, which has already been persisted by the time we get here.
 */
export const enqueueFeedAgentRuns = feedDiscussionEngine.enqueueRuns;

export const reconcileFeedAgentRunById = feedDiscussionEngine.reconcileRunById;

/**
 * Post the agent's answer into the channel once its run finishes. Idempotent
 * via `metadata.feed_channel.reconciled_at`, so the several places that notice
 * a terminal run (stream drain, runtime sweeper, UI-triggered probe) can all
 * call it without duplicating the message.
 */
export const reconcileFeedAgentRun = feedDiscussionEngine.reconcileRun;
