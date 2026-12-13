import type { MessageAuthor } from "./message";

/**
 * The pure display decoration behind a discussion stream: date dividers and
 * Slack's header-less continuation rows.
 *
 * It lives apart from `stream.tsx` because it is the one part of the channel
 * with rules worth testing on its own, and because it must behave the same in
 * both reading directions — a project topic reads oldest-first, a ticket's
 * channel newest-first.
 */

/** Which end of a channel the newest message is rendered at. */
export type MessageOrder = "oldest-first" | "newest-first";

/** Consecutive messages by one author inside this window share a header. */
export const MESSAGE_GROUP_WINDOW_MS = 5 * 60_000;

export type DisplayRow<T> = {
  message: T;
  author: MessageAuthor;
  /** Continuation of the previous row's run — no avatar/name header. */
  grouped: boolean;
  /** First row of a calendar day — gets a date divider above it. */
  newDay: boolean;
};

/**
 * Decorate a message list — already in the order it will be rendered — with
 * a date divider when the day changes and continuation rows for consecutive
 * messages from the same author inside the grouping window.
 *
 * "Previous" means the row above, not the earlier message, so a newest-first
 * channel puts the header on the newest message of a run and the divider above
 * the newest message of a day. That is why the window compares the *distance*
 * between timestamps rather than their difference.
 */
export function groupForDisplay<T extends { created_at: string }>(
  messages: T[],
  authorOf: (message: T) => MessageAuthor,
): DisplayRow<T>[] {
  let previous: { author: MessageAuthor; at: number; day: string } | null = null;
  const rows: DisplayRow<T>[] = [];
  for (const message of messages) {
    const author = authorOf(message);
    const at = new Date(message.created_at).getTime();
    const day = new Date(message.created_at).toDateString();
    const newDay = previous?.day !== day;
    rows.push({
      message,
      author,
      newDay,
      grouped:
        !newDay &&
        previous !== null &&
        previous.author.key === author.key &&
        Math.abs(at - previous.at) < MESSAGE_GROUP_WINDOW_MS,
    });
    previous = { author, at, day };
  }
  return rows;
}
