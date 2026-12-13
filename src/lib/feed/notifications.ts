import "server-only";

import { channelAudienceUserIds } from "@/lib/feed/access";
import { feedNotificationRecipients } from "@/lib/feed/notification-preferences";
import {
  discussionNotificationMessage,
  discussionNotificationPreview,
} from "@/lib/inbox/discussion-preview";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { loadReplyContext } from "@/lib/inbox/reply-context";
import { discussionCommentRecipients } from "@/lib/projects/comment-recipients";
import { mentionedUserIds } from "@/lib/projects/mentions";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { FeedChannelRow, Json } from "@/lib/supabase/types";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Fan out `feed_message_created` inbox notifications for a new feed message.
 *
 * The feed's audience is the whole workspace, so the policy is quieter than a
 * project topic's (docs/plans/hq-channels.md):
 *
 * - Top-level message → only `@`-mentioned users. No everyone-blast; the
 *   channel itself is the feed you check (the sidebar unread dot carries the
 *   ambient signal).
 * - `@everyone` (already validated by the route: workspace owners/admins only)
 *   → every workspace member.
 * - Reply → the thread's participants, Slack-thread style.
 * - Mentioned users are flagged `mentioned: true` — and so is every recipient
 *   of an `@everyone` broadcast, matching the payload contract ("@-mentioned
 *   or @everyone-broadcast"): an admin announcement gets the mention
 *   treatment in the inbox and email, not the weak ambient copy. The author
 *   never notifies themselves.
 * - The people an agent's reply answers are flagged `answered: true`, so the
 *   copy says "replied to you" rather than "mentioned you"; and the message it
 *   answers (or, for any thread reply, the thread's first message) rides along
 *   as `replyTo`, so the reader sees what it is a reply to.
 *
 * Failures are logged and swallowed so posting never fails on notification
 * plumbing — same contract as notifyProjectComment.
 *
 * Returns the user ids actually notified — empty when nobody was, including
 * when the fan-out failed. An agent posting through `group_post` gets this back
 * as names: until it did, a post that reached five people and a post whose
 * mentions all landed outside the channel's audience were the same silent
 * success, and the agent had no way to notice it had addressed nobody.
 */
export async function notifyFeedMessage({
  admin,
  tenantId,
  channel,
  messageId,
  parentId,
  replyToMessageId,
  authorUserId,
  agentId,
  mentionedUserIds = [],
  answeredUserIds = [],
  broadcastToWorkspace = false,
  mentionsOnly = false,
  body,
  names,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  channel: FeedChannelRow;
  messageId: string;
  parentId?: string | null;
  /** The message this one answers; defaults to the thread's first message. */
  replyToMessageId?: string | null;
  authorUserId?: string | null;
  agentId?: string | null;
  mentionedUserIds?: string[];
  /**
   * The people an agent's reply answers. Copy only — they are notified as
   * whatever else they are (mentioned, in the thread); this changes what the
   * notification says to them, not whether it reaches them.
   */
  answeredUserIds?: string[];
  /**
   * True only when the route honored an authorized `@everyone`. "Everyone"
   * means this channel's audience: the workspace in a public channel, the
   * member set in a members channel (docs/plans/hq-channels.md amendment §2).
   */
  broadcastToWorkspace?: boolean;
  /**
   * Notify only the people named in `mentionedUserIds` (plus an authorized
   * broadcast), skipping the ambient audience — the channel's members and the
   * thread's participants.
   *
   * An edit sets this. The message itself has already been announced to
   * everyone it was going to reach, so the only news an edit carries is the
   * names it ADDED; re-notifying the room would turn a typo fix into a second
   * ping, which is how a channel teaches people to ignore it.
   */
  mentionsOnly?: boolean;
  body: string;
  /** `user:<id>` / `agent:<slug>` → display name, for the preview text. */
  names?: ReadonlyMap<string, string>;
}): Promise<string[]> {
  try {
    const mentioned = new Set(mentionedUserIds.filter((id) => id !== authorUserId));
    const baseRecipients = discussionCommentRecipients({
      memberUserIds: broadcastToWorkspace
        ? (await channelAudienceUserIds(admin, channel)) ??
          (await tenantMemberUserIds(admin, tenantId))
        : [],
      threadParticipantIds:
        parentId && !mentionsOnly
          ? await threadParticipantUserIds(admin, tenantId, channel.id, parentId)
          : [],
      mentionedUserIds: Array.from(mentioned),
      authorUserId: authorUserId ?? null,
    });
    const audience = new Set((await channelAudienceUserIds(admin, channel)) ?? await tenantMemberUserIds(admin, tenantId));
    const { data: preferences, error: preferencesError } = await admin.from("feed_notification_preferences")
      .select("user_id, mode").eq("tenant_id", tenantId).eq("channel_id", channel.id);
    if (preferencesError && preferencesError.code !== "42P01" && preferencesError.code !== "PGRST205") throw preferencesError;
    const recipients = feedNotificationRecipients({ recipients: baseRecipients, audience, preferences: preferences ?? [], authorUserId, mentionsOnly });
    if (recipients.size === 0) return [];

    const answered = new Set(answeredUserIds);
    const base = {
      channelId: channel.id,
      channelSlug: channel.slug,
      channelName: channel.name,
      messageId,
      parentId: parentId ?? null,
      preview: discussionNotificationPreview(body, names),
      authorUserId: authorUserId ?? null,
      agentId: agentId ?? null,
      replyTo: await loadReplyContext(admin, {
        table: "feed_messages",
        tenantId,
        messageId: replyToMessageId ?? parentId,
        names,
      }),
    };
    const emailMessage = discussionNotificationMessage(body, names);

    const { error } = await createInboxNotifications(
      admin,
      Array.from(recipients).map((userId) => ({
        tenant_id: tenantId,
        user_id: userId,
        kind: "feed_message_created",
        payload: {
          ...base,
          mentioned: mentioned.has(userId) || broadcastToWorkspace,
          answered: answered.has(userId),
        } satisfies Json,
        emailMessage,
      })),
    );
    if (error) throw new Error(error.message);
    return Array.from(recipients);
  } catch (err) {
    console.error("[feed] failed to create feed message notifications", err);
    return [];
  }
}

/**
 * The `<@u:…>` mentions in an agent-authored body that name people inside the
 * channel's audience — the set an agent's post or reconciled reply notifies
 * (amendment §3). The audience is the workspace for a public channel and the
 * member set for a members channel; a mention of anyone outside it stays
 * inert. Same filter the human send route applies via its directory; this one
 * skips the name hydration because notifying needs ids, not labels.
 */
export async function mentionedAudienceUserIds(
  admin: SupabaseAdmin,
  tenantId: string,
  channel: FeedChannelRow,
  body: string,
): Promise<string[]> {
  const mentioned = mentionedUserIds(body);
  if (mentioned.length === 0) return [];
  try {
    const audience = new Set(
      (await channelAudienceUserIds(admin, channel)) ??
        (await tenantMemberUserIds(admin, tenantId)),
    );
    return mentioned.filter((userId) => audience.has(userId));
  } catch (err) {
    console.error("[feed] failed to resolve mentioned members", err);
    return [];
  }
}

async function tenantMemberUserIds(
  admin: SupabaseAdmin,
  tenantId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("tenant_members")
    .select("user_id")
    .eq("tenant_id", tenantId);
  if (error) throw new Error(error.message);
  return (data ?? [])
    .map((row) => (row as { user_id: string | null }).user_id)
    .filter((id): id is string => !!id);
}

/** The parent message's author plus every prior reply's human author. */
async function threadParticipantUserIds(
  admin: SupabaseAdmin,
  tenantId: string,
  channelId: string,
  parentId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("feed_messages")
    .select("author_id, body")
    .eq("tenant_id", tenantId)
    .eq("channel_id", channelId)
    .or(`id.eq.${parentId},parent_id.eq.${parentId}`);
  if (error) throw new Error(error.message);
  return [...new Set((data ?? []).flatMap(row => [
    ...(row.author_id ? [row.author_id] : []), ...mentionedUserIds(row.body),
  ]))];
}
