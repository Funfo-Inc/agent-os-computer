import "server-only";

import { discussionNotificationPreview } from "@/lib/inbox/discussion-preview";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { loadReplyContext } from "@/lib/inbox/reply-context";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

import { discussionCommentRecipients } from "./comment-recipients";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

/**
 * Fan out `project_comment_created` inbox notifications for a new discussion
 * message. Top-level messages notify every user-kind project member; replies
 * notify only the thread's participants (Slack-thread semantics); anyone
 * `@`-mentioned is notified either way and gets `mentioned: true` in the
 * payload so the inbox can say "mentioned you" instead of "commented". The
 * inbox is the only place these arrive: a Project's chat sends no email.
 *
 * Failures are logged and swallowed so posting a message never fails on
 * notification plumbing — same contract as notifyTaskComment.
 */
export async function notifyProjectComment({
  admin,
  tenantId,
  projectId,
  commentId,
  anchorKind,
  anchorRef,
  topicId,
  anchorName,
  parentId,
  authorUserId,
  agentId,
  mentionedUserIds = [],
  answeredUserIds = [],
  replyToMessageId,
  mentionsOnly = false,
  body,
  names,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  projectId: string;
  commentId: string;
  anchorKind: string;
  anchorRef: string;
  /** The project channel's anchor row (the default topic) for topic-anchored messages. */
  topicId?: string | null;
  /** Display label for artifact anchors (table title, page title, app name). */
  anchorName?: string | null;
  parentId?: string | null;
  authorUserId?: string | null;
  agentId?: string | null;
  mentionedUserIds?: string[];
  /**
   * The people an agent's reply answers. Copy only: they get "replied to you"
   * instead of "commented", when they are notified at all.
   */
  answeredUserIds?: string[];
  /** The message this one answers; defaults to the thread's first message. */
  replyToMessageId?: string | null;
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
}): Promise<void> {
  try {
    const { data: project, error: projectError } = await admin
      .from("task_projects")
      .select("id, name")
      .eq("tenant_id", tenantId)
      .eq("id", projectId)
      .maybeSingle();
    if (projectError) throw new Error(projectError.message);
    if (!project) return;

    const mentioned = new Set(mentionedUserIds.filter((id) => id !== authorUserId));
    const recipients = discussionCommentRecipients({
      memberUserIds:
        parentId || mentionsOnly
          ? []
          : await projectMemberUserIds(admin, tenantId, projectId),
      threadParticipantIds:
        parentId && !mentionsOnly
          ? await threadParticipantUserIds(admin, tenantId, projectId, parentId)
          : [],
      mentionedUserIds: Array.from(mentioned),
      authorUserId: authorUserId ?? null,
    });
    if (recipients.size === 0) return;

    // A topic-anchored message is in the project channel, which the inbox and
    // the email name by the PROJECT — the topic row is storage, not a place a
    // reader can go (src/lib/inbox/project-comment-target.ts).
    const base = {
      projectId,
      projectName: project.name,
      topicId: topicId ?? null,
      commentId,
      anchorKind,
      anchorRef,
      anchorName: anchorName ?? null,
      parentId: parentId ?? null,
      preview: discussionNotificationPreview(body, names),
      authorUserId: authorUserId ?? null,
      agentId: agentId ?? null,
      replyTo: await loadReplyContext(admin, {
        table: "project_comments",
        tenantId,
        messageId: replyToMessageId ?? parentId,
        names,
      }),
    };
    const answered = new Set(answeredUserIds);

    // Inbox only: this kind sends no email (`INBOX_ONLY_KINDS`).
    const { error } = await createInboxNotifications(
      admin,
      Array.from(recipients).map((userId) => ({
        tenant_id: tenantId,
        user_id: userId,
        kind: "project_comment_created",
        payload: {
          ...base,
          mentioned: mentioned.has(userId),
          answered: answered.has(userId),
        } satisfies Json,
      })),
    );
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[projects] failed to create project comment notifications", err);
  }
}

async function projectMemberUserIds(
  admin: SupabaseAdmin,
  tenantId: string,
  projectId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("project_members")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .eq("member_kind", "user");
  if (error) throw new Error(error.message);
  return (data ?? [])
    .map((row) => (row as { user_id: string | null }).user_id)
    .filter((id): id is string => !!id);
}

/** The parent comment's author plus every prior reply's human author. */
async function threadParticipantUserIds(
  admin: SupabaseAdmin,
  tenantId: string,
  projectId: string,
  parentId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("project_comments")
    .select("author_id")
    .eq("tenant_id", tenantId)
    .eq("project_id", projectId)
    .or(`id.eq.${parentId},parent_id.eq.${parentId}`);
  if (error) throw new Error(error.message);
  return (data ?? [])
    .map((row) => (row as { author_id: string | null }).author_id)
    .filter((id): id is string => !!id);
}
