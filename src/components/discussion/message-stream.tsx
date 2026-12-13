"use client";

import * as React from "react";

import type { PendingReplyAuthor } from "@/components/discussion/pending-replies";
import type { MentionDirectory } from "@/components/shell/types";
import { useLocale, useT } from "@/lib/i18n";

import { groupForDisplay, type MessageOrder } from "./grouping";
import {
  AuthorAvatar,
  DiscussionMessage,
  formatDayDivider,
  resolveAuthor,
  type DiscussionMessageData,
  type MessageAuthor,
} from "./message";

/**
 * Grouped messages and reply links shared by project docks, topics, Feed and
 * tickets. Adapters supply content and allowed actions, never their own rows.
 */

/**
 * Top-level messages with their replies attached, oldest first — the order the
 * API returns. Which end a surface reads from is `MessageStream`'s `order`.
 */
export type MessageThread<T extends DiscussionMessageData = DiscussionMessageData> = {
  message: T;
  replies: T[];
};

export function useMessageThreads<T extends DiscussionMessageData>(
  messages: T[],
): MessageThread<T>[] {
  return React.useMemo(() => {
    const replies = new Map<string, T[]>();
    for (const message of messages) {
      if (!message.parent_id) continue;
      const list = replies.get(message.parent_id) ?? [];
      list.push(message);
      replies.set(message.parent_id, list);
    }
    return messages
      .filter((message) => !message.parent_id)
      .map((message) => ({ message, replies: replies.get(message.id) ?? [] }));
  }, [messages]);
}

/**
 * Render one message however the surface wants to. A ticket channel uses this
 * to collapse the runtime's own status lines ("Manual agent run queued.") into
 * a slim row instead of a full message card; returning `null` falls back to the
 * standard message.
 *
 * `replies` and `waiting` come along so a custom row can decline the override
 * when it would swallow a thread — a slim row has no "N replies" strip.
 */
export type MessageRenderer<T extends DiscussionMessageData> = (input: {
  message: T;
  author: MessageAuthor;
  replies: T[];
  waiting: number;
}) => React.ReactNode | null;

export type MessageStreamProps<T extends DiscussionMessageData> = {
  variant?: "default" | "panel";
  enhanced?: boolean;
  messageLink?: (id: string) => string;
  unreadAfter?: string;
  threads: MessageThread<T>[];
  directory: MentionDirectory;
  callerUserId: string | null;
  /**
   * Which end the newest message renders at. A topic reads like a chat
   * transcript (`oldest-first`); a ticket's channel reads like an activity
   * feed, newest at the top, and says so.
   */
  order?: MessageOrder;
  onEdit?: (commentId: string, body: string) => Promise<unknown>;
  onDelete?: (commentId: string) => void;
  onOpenThread?: (messageId: string) => void;
  onReact?: (commentId: string, emoji: string) => void;
  /** Agents mid-reply in the given thread, newest-mention last. */
  pendingFor?: (threadId: string) => PendingReplyAuthor[];
  renderMessage?: MessageRenderer<T>;
  /** Alternate wire formats keep their rich body renderer inside the same row. */
  renderBody?: (message: T) => React.ReactNode;
  renderFooter?: (message: T) => React.ReactNode;
  authorOf?: (message: T) => MessageAuthor;
};

export function MessageStream<T extends DiscussionMessageData>({
  threads,
  directory,
  callerUserId,
  order = "oldest-first",
  onEdit,
  onDelete,
  onOpenThread,
  onReact,
  pendingFor,
  renderMessage,
  renderBody,
  renderFooter,
  authorOf,
  variant = "default",
  enhanced = false,
  messageLink,
  unreadAfter,
}: MessageStreamProps<T>): React.ReactElement {
  const t = useT();
  // Everything below indexes into `ordered`, so reversing here — once, at the
  // top — is the whole of what reading direction changes.
  const ordered = React.useMemo(
    () => (order === "newest-first" ? [...threads].reverse() : threads),
    [threads, order],
  );
  const rows = React.useMemo(
    () =>
      groupForDisplay(
        ordered.map((thread) => thread.message),
        (message) => authorOf?.(message) ?? resolveAuthor(message, directory, t),
      ),
    [ordered, directory, t, authorOf],
  );

  return (
    <>
      {rows.map(({ message, author, grouped, newDay }, index) => {
        const waiting = pendingFor?.(message.id) ?? [];
        const custom = renderMessage?.({
          message,
          author,
          replies: ordered[index].replies,
          waiting: waiting.length,
        });
        const row = custom ?? (
          <DiscussionMessage
            variant={variant}
            enhanced={enhanced}
            messageLink={messageLink?.(message.id)}
            message={message}
            author={author}
            directory={directory}
            callerUserId={callerUserId}
            grouped={grouped}
            canEdit={Boolean(message.can_edit && onEdit)}
            onEdit={onEdit}
            onDelete={message.can_delete ? onDelete : undefined}
            onReply={onOpenThread && !message.id.startsWith("pending:") ? () => onOpenThread(message.id) : undefined}
            onReact={onReact && !message.id.startsWith("pending:") ? (emoji) => onReact(message.id, emoji) : undefined}
            replyCount={ordered[index].replies.length}
            body={renderBody?.(message)}
            footer={renderFooter?.(message) ?? (onOpenThread && <ThreadFooter replies={ordered[index].replies} waiting={waiting.length} directory={directory} onOpen={() => onOpenThread(message.id)} />)}
          />
        );
        return (
          <React.Fragment key={message.id}>
            {newDay && message.created_at && <DayDivider value={message.created_at} variant={variant} />}
            {unreadAfter !== undefined && message.created_at > unreadAfter && (index === 0 || rows[index - 1].message.created_at <= unreadAfter) && <div data-feed-unread className="my-3 flex items-center gap-3 px-4 text-[11px] font-medium text-primary"><span className="h-px flex-1 bg-primary/35" />{t("New messages")}<span className="h-px flex-1 bg-primary/35" /></div>}
            {row}
          </React.Fragment>
        );
      })}
    </>
  );
}

/**
 * The channel's edge into unloaded history. Sits wherever the surface's oldest
 * end is — the bottom of a newest-first ticket channel, the top of an
 * oldest-first topic — and pulls one more page per click.
 */
export function LoadOlderRow({
  loading,
  onLoad,
}: {
  loading: boolean;
  onLoad: () => void;
}): React.ReactElement {
  const t = useT();
  return (
    <div className="my-2 flex justify-center px-4">
      <button
        type="button"
        disabled={loading}
        onClick={onLoad}
        className="rounded-full border bg-background px-3 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-60"
      >
        {loading ? t("Loading older messages…") : t("Load older messages")}
      </button>
    </div>
  );
}

export function DayDivider({ value, variant = "default" }: { value: string; variant?: "default" | "panel" }): React.ReactElement {
  const t = useT();
  const { locale } = useLocale();
  if (variant === "panel") {
    const day = formatDayDivider(value, t);
    const date = new Date(value);
    const recent = day === t("Today") || day === t("Yesterday");
    return <div className="mt-1 mb-5 flex justify-center gap-2 text-[11px] text-muted-foreground">
      <span>{day}</span>
      {recent && Number.isFinite(date.getTime()) && <span className="opacity-80">{new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date)}</span>}
    </div>;
  }
  return (
    <div className="my-3 flex items-center gap-3 px-4">
      <span className="h-px flex-1 bg-border" />
      <span data-discussion-meta className="rounded-full border bg-background px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
        {formatDayDivider(value, t)}
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * Slack's "N replies" strip: opens an existing thread. Starting one moved to
 * the hover toolbar's reply button — a second hover affordance under the
 * message was one too many.
 */
function ThreadFooter({
  replies,
  waiting,
  directory,
  onOpen,
}: {
  replies: DiscussionMessageData[];
  waiting: number;
  directory: MentionDirectory;
  onOpen: () => void;
}): React.ReactElement | null {
  const t = useT();
  if (replies.length === 0 && waiting === 0) return null;
  const faces = replies.slice(0, 3).map((reply) => resolveAuthor(reply, directory, t));
  return (
    <button
      type="button"
      onClick={onOpen}
      data-discussion-meta
      className="mt-1 flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/5"
    >
      <span className="flex -space-x-1">
        {faces.map((face, index) => (
          <AuthorAvatar key={index} author={face} className="size-4 rounded" />
        ))}
      </span>
      {replies.length > 0 && (
        <span>
          {replies.length === 1
            ? t("1 reply")
            : t("{count} replies", { count: replies.length })}
        </span>
      )}
      {waiting > 0 && <span className="text-muted-foreground">{t("typing…")}</span>}
    </button>
  );
}
