import "server-only";

import {
  discussionNotificationMessage,
  discussionNotificationPreview,
} from "@/lib/inbox/discussion-preview";
import { createInboxNotifications } from "@/lib/inbox/notify";
import { loadReplyContext } from "@/lib/inbox/reply-context";
import { discussionCommentRecipients } from "@/lib/projects/comment-recipients";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";

type SupabaseAdmin = ReturnType<typeof supabaseAdmin>;

type TaskNotificationTicket = {
  id: string;
  title: string;
  project_id: string | null;
  created_by: string | null;
  assignee_user_id: string | null;
};

type TaskUserAssignee = {
  user_id: string | null;
};

/**
 * Fan out `task_comment_created` for a new message in a ticket's discussion.
 *
 * Same Slack-thread semantics as the project topics: a top-level message
 * notifies everyone on the ticket, a reply notifies only that thread's
 * participants, and anyone `@`-mentioned is notified either way and gets
 * `mentioned: true` so the inbox can say "mentioned you" instead of
 * "commented". Failures are logged and swallowed — posting a message must never
 * fail on notification plumbing.
 */
export async function notifyTaskComment({
  admin,
  tenantId,
  ticketId,
  ticketTitle,
  authorUserId,
  agentId,
  parentId,
  mentionedUserIds = [],
  answeredUserIds = [],
  replyToMessageId,
  mentionsOnly = false,
  body,
  commentId,
  names,
  run,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  ticketId: string;
  ticketTitle?: string | null;
  authorUserId?: string | null;
  agentId?: string | null;
  /** null on top-level messages; the parent comment id on thread replies. */
  parentId?: string | null;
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
  commentId?: string | null;
  /** `user:<id>` / `agent:<slug>` → display name, for the preview text. */
  names?: ReadonlyMap<string, string>;
  /**
   * Set when this message is the line a finished run leaves on its task
   * (`reconcileTaskTicketRun`), not something anyone typed. The Inbox then
   * opens the run's own chat thread for the person it belongs to, and shows
   * `preview` (the result, or the error) under the task's name.
   */
  run?: TaskRunNotice;
}): Promise<void> {
  try {
    const ticket = await loadTicket(admin, tenantId, ticketId);
    if (!ticket) return;

    const mentioned = new Set(mentionedUserIds.filter((id) => id !== authorUserId));
    const recipients = discussionCommentRecipients({
      memberUserIds:
        parentId || mentionsOnly
          ? []
          : Array.from(await taskCommentRecipientIds(admin, tenantId, ticket)),
      threadParticipantIds:
        parentId && !mentionsOnly
          ? await threadParticipantUserIds(admin, tenantId, ticketId, parentId)
          : [],
      mentionedUserIds: Array.from(mentioned),
      authorUserId: authorUserId ?? null,
    });
    if (recipients.size === 0) return;

    const base = {
      ticketId,
      ticketTitle: ticketTitle ?? ticket.title,
      projectId: ticket.project_id,
      commentId: commentId ?? null,
      parentId: parentId ?? null,
      preview: discussionNotificationPreview(run?.preview?.trim() || body, names),
      authorUserId: authorUserId ?? null,
      agentId: agentId ?? null,
      ...(run ? { runStatus: run.status, runSessionId: run.sessionId } : {}),
      replyTo: await loadReplyContext(admin, {
        table: "task_comments",
        tenantId,
        messageId: replyToMessageId ?? parentId,
        names,
      }),
    };
    const answered = new Set(answeredUserIds);
    const emailMessage = discussionNotificationMessage(body, names);

    const { error } = await createInboxNotifications(
      admin,
      Array.from(recipients).map((userId) => ({
        tenant_id: tenantId,
        user_id: userId,
        kind: "task_comment_created",
        payload: {
          ...base,
          mentioned: mentioned.has(userId),
          answered: answered.has(userId),
        } satisfies Json,
        emailMessage,
      })),
    );
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[tasks] failed to create task comment notifications", err);
  }
}

/** What `notifyTaskComment` is told about the run a completion line reports. */
export type TaskRunNotice = {
  status: "succeeded" | "failed" | "cancelled";
  /** The chat thread the run wrote into; null when it had none. */
  sessionId: string | null;
  /** The agent's final reply, or the error. Falls back to the comment's own text. */
  preview: string | null;
};

export async function notifyTaskMention({
  admin,
  tenantId,
  ticketId,
  ticketTitle,
  addedUserIds,
  actorUserId,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  ticketId: string;
  ticketTitle?: string | null;
  addedUserIds: string[];
  actorUserId?: string | null;
}): Promise<void> {
  try {
    const recipients = new Set(addedUserIds);
    if (actorUserId) recipients.delete(actorUserId);
    if (recipients.size === 0) return;

    const ticket = await loadTicket(admin, tenantId, ticketId);
    if (!ticket) return;

    const payload = {
      ticketId,
      ticketTitle: ticketTitle ?? ticket.title,
      projectId: ticket.project_id,
      mentionedBy: actorUserId ?? null,
    } satisfies Json;

    const { error } = await createInboxNotifications(
      admin,
      Array.from(recipients).map((userId) => ({
        tenant_id: tenantId,
        user_id: userId,
        kind: "task_mentioned",
        payload,
      })),
    );
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[tasks] failed to create task mention notifications", err);
  }
}

/**
 * Tell the person who asked for a task that it was marked done
 * (`task_completed`, docs/tasks.md#tasks-for-people-task_assign-runtime-0384).
 *
 * Only a task for a person: an agent's task reports its own runs. Only on the
 * step into done (the caller compares the old status), and never to the one
 * who closed it — closing your own to-do is not news. Failures are logged and
 * swallowed: closing the task must never fail on notification plumbing.
 */
export async function notifyTaskCompleted({
  admin,
  tenantId,
  ticketId,
  ticketTitle,
  actorUserId,
}: {
  admin: SupabaseAdmin;
  tenantId: string;
  ticketId: string;
  ticketTitle?: string | null;
  actorUserId: string | null;
}): Promise<void> {
  try {
    const ticket = await loadTicket(admin, tenantId, ticketId);
    const askedBy = ticket?.created_by ?? null;
    if (!ticket || !askedBy || askedBy === actorUserId) return;

    const { error } = await createInboxNotifications(admin, [
      {
        tenant_id: tenantId,
        user_id: askedBy,
        kind: "task_completed",
        payload: {
          ticketId,
          ticketTitle: ticketTitle ?? ticket.title,
          projectId: ticket.project_id,
          completedBy: actorUserId,
        } satisfies Json,
      },
    ]);
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[tasks] failed to create task completed notification", err);
  }
}

async function loadTicket(
  admin: SupabaseAdmin,
  tenantId: string,
  ticketId: string,
): Promise<TaskNotificationTicket | null> {
  const { data, error } = await admin
    .from("task_tickets")
    .select("id, title, project_id, created_by, assignee_user_id")
    .eq("tenant_id", tenantId)
    .eq("id", ticketId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return data as TaskNotificationTicket | null;
}

async function taskCommentRecipientIds(
  admin: SupabaseAdmin,
  tenantId: string,
  ticket: TaskNotificationTicket,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (ticket.created_by) out.add(ticket.created_by);
  if (ticket.assignee_user_id) out.add(ticket.assignee_user_id);

  const { data, error } = await admin
    .from("task_ticket_assignees")
    .select("user_id")
    .eq("tenant_id", tenantId)
    .eq("ticket_id", ticket.id)
    .eq("assignee_type", "user");

  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as TaskUserAssignee[]) {
    if (row.user_id) out.add(row.user_id);
  }
  return out;
}

/** The parent comment's author plus every prior reply's human author. */
async function threadParticipantUserIds(
  admin: SupabaseAdmin,
  tenantId: string,
  ticketId: string,
  parentId: string,
): Promise<string[]> {
  const { data, error } = await admin
    .from("task_comments")
    .select("author_id")
    .eq("tenant_id", tenantId)
    .eq("ticket_id", ticketId)
    .or(`id.eq.${parentId},parent_id.eq.${parentId}`);
  if (error) throw new Error(error.message);
  return (data ?? [])
    .map((row) => (row as { author_id: string | null }).author_id)
    .filter((id): id is string => !!id);
}
