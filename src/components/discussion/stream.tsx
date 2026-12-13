"use client";

import { useVisibleMessages } from "@/components/feed/use-visible-messages";
import { isNearLatest } from "@/lib/feed/conversation-state";
import { X } from "lucide-react";
import * as React from "react";
import type { PendingReplyAuthor } from "./pending-replies";
import type { MentionDirectory } from "@/components/shell/types";
import { useT } from "@/lib/i18n";
import type { DiscussionAgentPickerOptions } from "./agent-picker";
import { DiscussionComposer } from "./composer";
import { DockConversation } from "./dock-conversation";
import { groupForDisplay } from "./grouping";
import { DiscussionMessage, PendingAgentRow, resolveAuthor, type DiscussionMessageData } from "./message";
import type { MessageThread } from "./message-stream";
import type { SelectionQuoteSeed } from "@/lib/discussion/selection-quotes";

export { DayDivider, LoadOlderRow, MessageStream, useMessageThreads } from "./message-stream";
export type { MessageThread, MessageRenderer } from "./message-stream";

export function ThreadPanel<T extends DiscussionMessageData>({
  thread,
  directory,
  composerDirectory,
  callerUserId,
  pendingAgents,
  className,
  contentClassName,
  showHeader = true,
  onClose,
  onEdit,
  onDelete,
  onReply,
  onReact,
  uploadAttachment,
  recipientStorageKey,
  defaultRecipient,
  variant = "default",
  seedSelection,
  onSelectionConsumed,
  enhanced = false,
  draftStorageKey,
  messageLink,
  onRead,
  disabled = false,
  agentPicker = false,
}: {
  /** The reply box picks recipients as the conversation's own composer does. */
  agentPicker?: boolean | DiscussionAgentPickerOptions;
  enhanced?: boolean;
  draftStorageKey?: string | null;
  messageLink?: (id: string) => string;
  onRead?: (id: string) => Promise<unknown>;
  disabled?: boolean;
  variant?: "default" | "panel";
  thread: MessageThread<T>;
  directory: MentionDirectory;
  /**
   * Who the reply composer offers to `@`-mention, when that is narrower than
   * who the messages may name — an HQ group suggests only the agents added to
   * it, while its history renders against the whole directory. Defaults to
   * `directory`.
   */
  composerDirectory?: MentionDirectory;
  callerUserId: string | null;
  /** Agents mid-reply in this thread — drawn under the last message. */
  pendingAgents: PendingReplyAuthor[];
  /**
   * Overrides the default sizing when the host lays the panel out itself. The
   * default is a column beside the channel on a desktop and, on a phone, a
   * layer over the whole channel — which needs the host's pane to be
   * `relative`.
   */
  className?: string;
  /** Reading width for the panel variant's messages and composer. */
  contentClassName?: string;
  /**
   * Whether the panel draws its own "Thread" bar with a close button. A host
   * whose single header already says where the reader is — the artifact
   * discussion window turns its bar into the thread's, with the way back —
   * passes `false` so two bars don't stack.
   */
  showHeader?: boolean;
  onClose: () => void;
  onEdit: (commentId: string, body: string) => Promise<unknown>;
  onDelete: (commentId: string) => void;
  onReply: (body: string, clientId?: string) => Promise<unknown>;
  onReact?: (commentId: string, emoji: string) => void;
  /** Passed through to the reply composer — see `DiscussionComposer`. */
  uploadAttachment?: React.ComponentProps<typeof DiscussionComposer>["uploadAttachment"];
  recipientStorageKey?: string | null;
  defaultRecipient?: React.ComponentProps<typeof DiscussionComposer>["defaultRecipient"];
} & SelectionQuoteSeed): React.ReactElement {
  const t = useT();
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const nearLatest = React.useRef(true);
  const [replying, setReplying] = React.useState(false);
  const [hasNew, setHasNew] = React.useState(false);
  const jump = () => { const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight; nearLatest.current = true; setHasNew(false); };
  const newest = thread.replies.at(-1)?.id ?? thread.message.id;
  React.useLayoutEffect(() => { if (!enhanced) return; if (nearLatest.current) jump(); else setHasNew(true); }, [newest, enhanced]);
  useVisibleMessages(scrollRef, [thread.message.id, ...thread.replies.map(m => m.id)], onRead, enhanced);
  const reply = async (body: string, clientId?: string) => { setReplying(true); nearLatest.current = true; try { await onReply(body, clientId); } finally { setReplying(false); } };
  // A thread reads top-down whichever way the channel does: the message that
  // started it, then the replies in the order they were written.
  const rows = React.useMemo(
    () =>
      groupForDisplay([thread.message, ...thread.replies], (message) =>
        resolveAuthor(message, directory, t),
      ),
    [thread, directory, t],
  );

  if (variant === "panel") {
    return (
      <DockConversation
        className={className}
        contentClassName={contentClassName}
        threads={[thread.message, ...thread.replies].map((message, index) => ({
          message: index === 0 ? { ...message, can_delete: false } : message,
          replies: [],
        }))}
        directory={directory}
        callerUserId={callerUserId}
        pendingAgents={pendingAgents}
        onEdit={onEdit}
        onDelete={onDelete}
        onReact={onReact}
        renderFooter={(message) => message.id === thread.message.id && thread.replies.length > 0 ? (
          <div className="mt-3 flex items-center gap-3">
            <span className="text-[11px] text-muted-foreground">
              {thread.replies.length === 1 ? t("1 reply") : t("{count} replies", { count: thread.replies.length })}
            </span>
            <span className="h-px flex-1 bg-border" />
          </div>
        ) : null}
        header={showHeader && (
          <header className="flex min-h-16 items-center justify-between border-b px-4 py-2.5">
            <span className="text-sm font-semibold">{t("Thread")}</span>
            <button type="button" onClick={onClose} aria-label={t("Close")} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
              <X className="size-4" />
            </button>
          </header>
        )}
        composer={(
          <DiscussionComposer
            agentPicker={agentPicker}
            preferInlineAgent={false}
            directory={composerDirectory ?? directory}
            autoFocus
            sending={replying}
            disabled={disabled}
            draftStorageKey={draftStorageKey}
            recipientStorageKey={recipientStorageKey}
            defaultRecipient={defaultRecipient}
            placeholder={t("Reply…")}
            onSend={reply}
            uploadAttachment={uploadAttachment}
            seedSelection={seedSelection}
            onSelectionConsumed={onSelectionConsumed}
          />
        )}
      />
    );
  }

  return (
    <aside
      className={
        className ??
        "flex w-[min(24rem,45%)] shrink-0 flex-col border-l bg-background max-md:absolute max-md:inset-0 max-md:z-20 max-md:w-auto max-md:border-l-0"
      }
    >
      {showHeader && (
        <header className="flex min-h-16 items-center justify-between border-b px-4 py-2.5">
          <span className="text-sm font-semibold">{t("Thread")}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close")}
            className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </header>
      )}
      <div ref={scrollRef} onScroll={event => { const el = event.currentTarget; nearLatest.current = isNearLatest(el.scrollTop, el.clientHeight, el.scrollHeight); if (nearLatest.current) setHasNew(false); }} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3">
        {rows.map(({ message: row, author, grouped }, index) => (
          <React.Fragment key={row.id}>
            <DiscussionMessage
              variant={variant}
              enhanced={enhanced}
              messageLink={messageLink?.(row.id)}
              message={row}
              author={author}
              directory={directory}
              callerUserId={callerUserId}
              // The thread's opening message always shows its header, even
              // when it and the first reply share an author.
              grouped={index > 0 && grouped}
              canEdit={!disabled && Boolean(row.can_edit)}
              onEdit={onEdit}
              // Deleting the thread's opening message from inside the panel
              // would pull the panel out from under the reader (its replies
              // cascade with it) — that one stays on the channel.
              onDelete={!disabled && row.can_delete && index > 0 ? onDelete : undefined}
              onReact={!disabled && onReact && !row.id.startsWith("pending:") ? (emoji) => onReact(row.id, emoji) : undefined}
            />
            {index === 0 && thread.replies.length > 0 && (
              <div className="my-2 flex items-center gap-3 px-4">
                <span data-discussion-meta className="text-[11px] text-muted-foreground">
                  {thread.replies.length === 1
                    ? t("1 reply")
                    : t("{count} replies", { count: thread.replies.length })}
                </span>
                <span className="h-px flex-1 bg-border" />
              </div>
            )}
          </React.Fragment>
        ))}
        {pendingAgents.map((agent) => (
          <PendingAgentRow variant={variant} key={agent.runId} author={agent} status={agent.status} progress={agent.progress} />
        ))}
      </div>
      {hasNew && <button type="button" onClick={jump} className="agent-os-primary-button mx-auto mb-2 rounded-full px-3 py-1.5 text-xs">{t("New replies")}</button>}
      <div className="px-3 py-3">
        {disabled ? <p className="text-center text-xs text-muted-foreground">{t("This group is archived. Its messages are read-only.")}</p> : <DiscussionComposer
          agentPicker={agentPicker}
          // With the picker, everyone it shows is addressed; without it, a
          // typed agent mention replaces the remembered one.
          preferInlineAgent={agentPicker ? false : undefined}
          retryFailedSend={enhanced}
          attachmentContext="feed"
          draftStorageKey={draftStorageKey}
          sending={replying}
          disabled={enhanced && !callerUserId}
          directory={composerDirectory ?? directory}
          autoFocus
          recipientStorageKey={recipientStorageKey}
          defaultRecipient={defaultRecipient}
          placeholder={t("Reply…")}
          onSend={reply}
          uploadAttachment={uploadAttachment}
          seedSelection={seedSelection}
          onSelectionConsumed={onSelectionConsumed}
        />}
      </div>
    </aside>
  );
}
