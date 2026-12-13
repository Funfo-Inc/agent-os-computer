/**
 * Who gets an inbox notification for a new discussion message. Shared by both
 * channel surfaces — a project topic (`project_comment_created`) and a ticket's
 * discussion (`task_comment_created`) — and pure, so the routes and the
 * notification fan-out stay testable without a Supabase client:
 *
 * - Top-level message in a channel → everyone who belongs to it
 *   (`memberUserIds`): a project's user-kind members, or a ticket's
 *   creator + user assignees.
 * - Reply → only the thread's participants (`threadParticipantIds`): the
 *   parent's author plus prior human repliers, Slack-thread style.
 * - `@`-mentioned people are always notified, even when a reply would
 *   otherwise pass them by.
 * - The author never notifies themselves.
 *
 * Callers pass exactly one of the first two id lists (the other empty);
 * passing both unions them, which is harmless but unused today.
 */
export function discussionCommentRecipients({
  memberUserIds,
  threadParticipantIds,
  mentionedUserIds = [],
  authorUserId,
}: {
  memberUserIds: string[];
  threadParticipantIds: string[];
  mentionedUserIds?: string[];
  authorUserId: string | null;
}): Set<string> {
  const out = new Set<string>([
    ...memberUserIds,
    ...threadParticipantIds,
    ...mentionedUserIds,
  ]);
  if (authorUserId) out.delete(authorUserId);
  return out;
}
