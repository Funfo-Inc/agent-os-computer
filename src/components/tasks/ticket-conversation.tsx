"use client";

import { MessagesSquare, Trash2 } from "lucide-react";
import * as React from "react";

import { uploadAttachmentDirect, type AttachmentUploadOptions } from "@/components/chat/attachment-upload";
import { DiscussionComposer } from "@/components/discussion/composer";
import { ReplyCardActionsProvider } from "@/components/discussion/live-reply-card";
import { AuthorAvatar, PendingAgentRow, type MessageAuthor } from "@/components/discussion/message";
import { usePendingReplyAuthors } from "@/components/discussion/pending-replies";
import {
  LoadOlderRow,
  MessageStream,
  ThreadPanel,
  useMessageThreads,
} from "@/components/discussion/stream";
import { useConversationLive } from "@/components/discussion/use-conversation-live";
import { useTurnCardActions } from "@/components/discussion/use-turn-card-actions";
import type { TaskComment } from "@/components/shell/types";
import {
  isTaskStatusOnlyBody,
  translateTaskActivityBody,
} from "@/components/tasks/task-activity-feed";
import { formatTaskDate } from "@/components/tasks/task-formatters";
import {
  useTicketMentionables,
  useTicketMessageMutations,
  useTicketMessages,
} from "@/components/tasks/ticket-discussion-hooks";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { ticketDraftKey } from "@/lib/discussion/drafts";
import {
  ticketRecipientKey,
  type RecipientPreference,
} from "@/lib/discussion/recipient-preference";
import { pendingWithoutCards } from "@/lib/feed/turns/events";
import { useT } from "@/lib/i18n";
import { tasksKeys } from "@/lib/query/keys";

/**
 * The ticket's discussion channel — the same surface a project topic uses
 * (`@/components/discussion/*`), with the ticket itself as the one default
 * channel: there is nothing to pick, so there is no topic list.
 *
 * It replaced the ticket's flat comment feed for two reasons. Agent runs
 * already wrote into this stream, but only the ticket's *assigned* agent could
 * act and only through the "Run now" button; here anyone on the ticket can
 * `@mention` any agent they're allowed to run, and the answer lands in the
 * conversation — a thread, not a log. And the stream gets the page's width
 * instead of a card inside a column.
 *
 * `intro` is the ticket itself (title, description, properties summary),
 * rendered as the channel's opening block so it stays the first thing read.
 *
 * Unlike a topic, this channel reads newest-first. A ticket is mostly answered
 * by agent runs — a scheduled one writes to it every day — and what a reader
 * opens it for is the latest run, not the first: the newest message sits
 * directly under the ticket, and the history runs down from there.
 *
 * The composer, the thread's reply box, and the message rows are the HQ
 * group's (`enhanced`): drafts kept per task, remembered recipients,
 * attachments, emoji, formatting — and Markdown bodies, so what the formatting
 * bar writes renders as it does in a group. The recipient control is the
 * group's and a Project chat's too (`agentPicker`): several agents and people
 * at once, kept in step with the draft's `@` mentions, with the task's own
 * agents as pills (`featured`). Until 2026-12-10 a task picked one recipient
 * from a menu in the composer's toolbar.
 */
export function TicketConversation({
  ticketId,
  ticketRunning,
  agentTask = false,
  defaultRecipient = null,
  agents,
  intro,
  onThreadOpenChange,
}: {
  ticketId: string;
  ticketRunning: boolean;
  /** An agent runs this task by itself: the empty state speaks of runs, not
   * of a conversation between people. */
  agentTask?: boolean;
  /**
   * Pre-selected until this person picks a recipient here. An agent's own
   * task starts on that agent: a message to the task is a message to it.
   */
  defaultRecipient?: RecipientPreference | null;
  /**
   * The task's own agents (slugs), shown as pills over the message box as a
   * Project's agents are; every other agent the person may run waits in the
   * picker's list.
   */
  agents?: readonly string[];
  intro: React.ReactNode;
  /**
   * Fires when a thread panel opens or closes, so the page can give the thread
   * the width the properties rail was using.
   */
  onThreadOpenChange?: (open: boolean) => void;
}): React.ReactElement {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const slug = useWorkspaceSlug();
  const {
    messages,
    pending: loadedPending,
    loading,
    hasOlder,
    loadingOlder,
    loadOlder,
    live,
    canStopAnyTurn,
  } = useTicketMessages(ticketId, ticketRunning);
  const { mentionables, loading: mentionablesLoading } = useTicketMentionables(ticketId);
  const callerUserId = mentionables.callerUserId ?? null;
  // A ticket on the turn engine: agent replies are live cards on its stream.
  const messagesKey = tasksKeys.comments(ticketId);
  useConversationLive({
    topic: `ticket:${ticketId}`,
    eventsPath: `/api/tasks/${encodeURIComponent(ticketId)}/events`,
    enabled: live,
    ready: !loading,
    caches: [{ kind: "paged", queryKey: messagesKey, listKey: "comments" }],
    directory: mentionables,
    callerUserId,
  });
  // The card is a turn's indicator: once it is here, the turn's waiting row goes.
  const pending = React.useMemo(
    () => (live ? pendingWithoutCards(loadedPending, messages) : loadedPending),
    [live, loadedPending, messages],
  );
  const cardActions = useTurnCardActions({
    enabled: live,
    turnsPath: `/api/tasks/${encodeURIComponent(ticketId)}/turns`,
    invalidate: [messagesKey],
    callerUserId,
    canStopAny: canStopAnyTurn,
    canRetry: true,
  });
  const { send, edit, remove, react, sending } = useTicketMessageMutations(
    ticketId,
    callerUserId,
  );
  const draftKey = ticketDraftKey(slug, callerUserId, ticketId);
  const recipientKey = ticketRecipientKey(slug, ticketId, callerUserId);
  const postToTask = t("Post to task");
  const agentsKey = (agents ?? []).join("\n");
  const recipientPicker = React.useMemo(
    () => ({
      unaddressedLabel: postToTask,
      featured: agentsKey ? agentsKey.split("\n") : [],
    }),
    [postToTask, agentsKey],
  );
  const upload = React.useCallback(
    (file: File, options?: AttachmentUploadOptions) => uploadAttachmentDirect(apiFetch, file, options),
    [apiFetch],
  );

  // Status lines the runtime persisted in English ("Manual agent run queued.")
  // are translated at render time, so historical rows read in the active
  // locale. An agent message can be edited by whoever controls that agent, so
  // `edit_body` carries the stored text along — otherwise saving an edit would
  // write this reader's locale into the row.
  const displayed = React.useMemo(
    () =>
      messages.map((message) =>
        message.agent_id
          ? {
              ...message,
              body: translateTaskActivityBody(message.body, t),
              edit_body: message.body,
            }
          : message,
      ),
    [messages, t],
  );
  const threads = useMessageThreads(displayed);
  const [openThreadId, setOpenThreadId] = React.useState<string | null>(null);
  const openThread = React.useMemo(
    () => threads.find((thread) => thread.message.id === openThreadId) ?? null,
    [threads, openThreadId],
  );
  const threadOpen = Boolean(openThread);
  React.useEffect(() => {
    onThreadOpenChange?.(threadOpen);
  }, [onThreadOpenChange, threadOpen]);

  const { ref: scrollRef, streamRef, scrollToNewest } = useStickToNewest(
    messages.length + pending.length,
  );

  // Agents mid-reply, keyed by the thread their answer will land in; "" is
  // the channel itself.
  const pendingAuthors = usePendingReplyAuthors(pending, mentionables);

  const renderStatusRow = React.useCallback(
    (input: Parameters<typeof renderTicketStatusRow>[0]) =>
      renderTicketStatusRow({ ...input, onDelete: (id) => void remove(id) }),
    [remove],
  );

  return (
    <ReplyCardActionsProvider value={cardActions}>
    <div className="relative flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto pb-3">
          {intro}
          {/* Everything below the intro is the newest end of the channel: an
              agent still working belongs above its own answer. */}
          <div ref={streamRef}>
            {pendingAuthors("").map((agent) => (
              <PendingAgentRow key={agent.runId} author={agent} status={agent.status} progress={agent.progress} />
            ))}
            {threads.length === 0 ? (
              // Only once we know the channel is empty — not while it loads.
              loading ? null : <ConversationIntro agentTask={agentTask} />
            ) : (
              <MessageStream
                enhanced
                threads={threads}
                directory={mentionables}
                callerUserId={callerUserId}
                order="newest-first"
                onEdit={(commentId, body) => edit({ commentId, body })}
                onDelete={(commentId) => void remove(commentId)}
                onOpenThread={setOpenThreadId}
                onReact={(commentId, emoji) => void react({ commentId, emoji })}
                pendingFor={pendingAuthors}
                renderMessage={renderStatusRow}
              />
            )}
            {/* Newest-first: history extends downward, so the way into it sits
                at the bottom. Older rows append below the reader — no scroll
                jump to compensate for. */}
            {hasOlder && <LoadOlderRow loading={loadingOlder} onLoad={loadOlder} />}
          </div>
        </div>

        <div className="shrink-0 px-3 pb-3 pt-1 sm:px-5 sm:pb-4">
          <DiscussionComposer
            // Remount once the caller is known, so the draft hydrates under its key.
            key={draftKey}
            agentPicker={recipientPicker}
            preferInlineAgent={false}
            retryFailedSend
            attachmentContext="feed"
            draftStorageKey={draftKey}
            recipientStorageKey={recipientKey}
            defaultRecipient={defaultRecipient}
            directory={mentionables}
            disabled={mentionablesLoading || !callerUserId}
            sending={sending}
            placeholder={t("Message this task…")}
            // Posting is the one moment the reader definitely wants the newest
            // end of the channel, wherever they were reading before.
            onSend={(body, clientId) => send({ body, clientId }).then(scrollToNewest)}
            uploadAttachment={upload}
          />
        </div>
      </div>

      {openThread && (
        <ThreadPanel
          key={openThread.message.id}
          enhanced
          agentPicker={recipientPicker}
          draftStorageKey={ticketDraftKey(slug, callerUserId, ticketId, openThread.message.id)}
          recipientStorageKey={recipientKey}
          defaultRecipient={defaultRecipient}
          thread={openThread}
          directory={mentionables}
          callerUserId={callerUserId}
          pendingAgents={pendingAuthors(openThread.message.id)}
          onClose={() => setOpenThreadId(null)}
          onEdit={(commentId, body) => edit({ commentId, body })}
          onDelete={(commentId) => void remove(commentId)}
          onReply={(body, clientId) => send({ body, clientId, parentId: openThread.message.id })}
          onReact={(commentId, emoji) => void react({ commentId, emoji })}
          uploadAttachment={upload}
        />
      )}
    </div>
    </ReplyCardActionsProvider>
  );
}

/**
 * Run bookkeeping ("Manual agent run queued.", "Next run scheduled for …") is
 * an event, not a message: it renders as a slim one-line row so a ticket that
 * runs hourly doesn't bury its conversation under identical cards. Without
 * `onDelete` the row is read-only (the agent Logs tab's run feed).
 */
export function renderTicketStatusRow({
  message,
  author,
  replies,
  waiting,
  onDelete,
}: {
  message: TaskComment;
  author: MessageAuthor;
  replies: TaskComment[];
  waiting: number;
  onDelete?: (commentId: string) => void;
}): React.ReactNode | null {
  if (!message.agent_id || message.card || !isTaskStatusOnlyBody(message.body)) return null;
  // A slim row has no "N replies" strip, so anything with a thread hanging off
  // it stays a full message.
  if (replies.length > 0 || waiting > 0) return null;
  return (
    <div className="group flex items-center gap-2 px-4 py-1 text-[11px] text-muted-foreground hover:bg-muted/40">
      <AuthorAvatar author={author} className="size-4 rounded" />
      <span className="font-medium text-foreground/80">{author.name}</span>
      <span className="text-muted-foreground/60" aria-hidden>
        ·
      </span>
      <span className="min-w-0 flex-1 truncate text-foreground/70">{message.body}</span>
      {/* These rows are where a duplicate run posts, so they get a remove
          control too — the full message card's lives in its hover toolbar. */}
      {message.can_delete && onDelete && (
        <StatusRowDelete onDelete={() => onDelete(message.id)} />
      )}
      <span className="shrink-0 tabular-nums">{formatTaskDate(message.created_at)}</span>
    </div>
  );
}

/** Two-step so a stray click on a one-line row can't drop it. */
function StatusRowDelete({ onDelete }: { onDelete: () => void }): React.ReactElement {
  const t = useT();
  const [confirming, setConfirming] = React.useState(false);
  React.useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 4_000);
    return () => clearTimeout(timer);
  }, [confirming]);

  if (confirming) {
    return (
      <button
        type="button"
        className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-destructive hover:bg-destructive/10"
        onClick={() => {
          setConfirming(false);
          onDelete();
        }}
      >
        {t("Delete?")}
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-label={t("Delete")}
      title={t("Delete")}
      className="hidden shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive group-hover:block"
      onClick={() => setConfirming(true)}
    >
      <Trash2 className="size-3.5" />
    </button>
  );
}

function ConversationIntro({ agentTask }: { agentTask: boolean }): React.ReactElement {
  const t = useT();
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <MessagesSquare className="size-7 text-muted-foreground/30" aria-hidden />
      <p className="max-w-md text-xs text-muted-foreground">
        {t(agentTask
          ? "Run updates and results will appear here. Run the task now, or let it follow its schedule."
          : "No messages yet. Type @ to bring in a teammate — or mention an agent and it will pick this task up and answer here.")}
      </p>
    </div>
  );
}

/** How far past the newest message still counts as "reading the newest". */
const STICK_THRESHOLD_PX = 80;

/**
 * Keep the newest message in view without stealing the reader's place.
 *
 * Newest-first puts that message at the top of the stream, directly under the
 * ticket, so nothing has to scroll on load — the channel opens on exactly what
 * a reader came for. Two cases still move the view: a message arriving while
 * the reader sits at the newest end (it would otherwise be inserted just above
 * the fold, unnoticed), and sending one (`scrollToNewest`). A reader further
 * down the history is left alone — the browser's scroll anchoring holds their
 * place as older rows shift down.
 */
function useStickToNewest(count: number): {
  ref: React.RefObject<HTMLDivElement | null>;
  streamRef: React.RefObject<HTMLDivElement | null>;
  scrollToNewest: () => void;
} {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const streamRef = React.useRef<HTMLDivElement | null>(null);
  const lastCount = React.useRef(0);
  const atNewest = React.useRef(false);

  /** Scroll offset that puts the top of the stream at the top of the view. */
  const streamTop = React.useCallback((): number => {
    const element = ref.current;
    const stream = streamRef.current;
    if (!element) return 0;
    if (!stream) return element.scrollTop;
    return (
      element.scrollTop +
      (stream.getBoundingClientRect().top - element.getBoundingClientRect().top)
    );
  }, []);

  const scrollToNewest = React.useCallback(() => {
    const element = ref.current;
    if (!element) return;
    element.scrollTop = streamTop();
    atNewest.current = true;
  }, [streamTop]);

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const onScroll = () => {
      // Only once the intro has been scrolled off: above that the reader is
      // still on the ticket itself, where a new message needs no room made
      // for it.
      const past = element.scrollTop - streamTop();
      atNewest.current = past >= 0 && past < STICK_THRESHOLD_PX;
    };
    onScroll();
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, [streamTop]);

  // Layout, not passive: a message prepended above the reader makes the browser
  // anchor the scroll to what it was showing, and the scroll event that follows
  // would rewrite `atNewest` before a passive effect ever ran.
  React.useLayoutEffect(() => {
    if (count === lastCount.current) return;
    lastCount.current = count;
    if (!atNewest.current) return;
    scrollToNewest();
  }, [count, scrollToNewest]);

  return { ref, streamRef, scrollToNewest };
}
