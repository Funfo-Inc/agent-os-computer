/**
 * What a discussion notification (`feed_message_created`,
 * `project_comment_created`, `task_comment_created`) stores about a message,
 * and the shape of the message it answers.
 *
 * Pure — the loader that reads the answered message lives in
 * `reply-context.ts` — so the rules are testable on their own.
 */

import { fileTokensToPlainText } from "@/lib/discussion/file-tokens";
import { clipPreview } from "@/lib/inbox/preview-text";
import { mentionsToPlainText } from "@/lib/projects/mentions";

/**
 * The message a notified message answers, stored with the notification so the
 * inbox and the email can say what is being replied to: the request an agent's
 * reply answers, or the first message of the thread a reply lands in. Ids, not
 * names — readers resolve the author the same way they resolve the sender.
 */
export type NotificationReplyContext = {
  messageId: string;
  authorUserId: string | null;
  agentId: string | null;
  preview: string;
};

/**
 * A message body as a notification stores it: mention and file tokens spelled
 * out, clipped, and its line breaks kept. The inbox row flattens it to one line
 * on its own; the email shows it as written, so an agent's bulleted answer
 * arrives as a list instead of one run-on paragraph.
 */
export function discussionNotificationPreview(
  body: string,
  names?: ReadonlyMap<string, string>,
): string {
  return clipPreview(discussionNotificationMessage(body, names));
}

/**
 * The same text unclipped, for the email: it carries the whole message (the
 * part past the preview folded away), so nobody has to open the app to read
 * the end of it. Handed to the email in memory and never stored — the row
 * keeps only the preview, once per recipient.
 */
export function discussionNotificationMessage(
  body: string,
  names?: ReadonlyMap<string, string>,
): string {
  return fileTokensToPlainText(mentionsToPlainText(body, names))
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
