"use client";

import {
  ArrowDown,
  AtSign,
  ChevronLeft,
  Loader2,
  Lock,
  MessageSquare,
  Search,
  Settings2,
  WifiOff,
  X,
} from "lucide-react";
import * as React from "react";
import { GroupChatIcon } from "@/components/icons/emblems";
import toast from "react-hot-toast";
import { uploadAttachmentDirect, type AttachmentUploadOptions } from "@/components/chat/attachment-upload";
import {
  DiscussionComposer,
  type ComposerUploadResult,
} from "@/components/discussion/composer";
import { AgentConnectAskProvider, type AskAgentToConnect } from "@/components/agents/agent-connect-ask";
import { ReplyCardActionsProvider } from "@/components/discussion/live-reply-card";
import type { ConnectContinuation } from "@/components/discussion/reply-connect-requests";
import { useConversationLive } from "@/components/discussion/use-conversation-live";
import { useTurnCardActions } from "@/components/discussion/use-turn-card-actions";
import { MessageBody, PendingAgentRow } from "@/components/discussion/message";
import { MemberOnboardingGuide } from "@/components/onboarding/member-onboarding";
import { useMemberOnboarding } from "@/components/onboarding/member-onboarding-hooks";
import { usePendingReplyAuthors } from "@/components/discussion/pending-replies";
import {
  LoadOlderRow,
  MessageStream,
  ThreadPanel,
  useMessageThreads,
} from "@/components/discussion/stream";
import { buildFeedGroupUrl, updateShellUrl } from "@/components/shell/navigation";
import type { FeedChannel } from "@/components/shell/types";
import { composeConversationConfirmation, stableUuid } from "@/lib/connections/conversation-confirmation";
import { formatMention } from "@/lib/projects/mentions";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { readStoredSize, writeStoredSize } from "@/lib/stored-size";
import { cn } from "@/lib/utils";
import { groupRecipientKey } from "@/lib/discussion/recipient-preference";
import { feedDraftKey, isNearLatest } from "@/lib/feed/conversation-state";
import { personalGroupDefaultRecipient } from "@/lib/feed/group-recipient";
import { usesTurnEngine } from "@/lib/feed/turns/engine";
import { pendingWithoutCards } from "@/lib/feed/turns/events";
import { feedKeys } from "@/lib/query/keys";
import {
  useFeedChannels,
  useFeedMentionables,
  useFeedMessages,
  useFeedMessageContext,
  useFeedMutations,
  useMarkChannelRead,
} from "./feed-hooks";
import { ChannelSettingsDialog, NewChannelDialog } from "./group-dialogs";
import { FeedNavigation } from "./feed-navigation";
import { FeedArchives, FeedThreads } from "./feed-collections";
import { feedThreadHref, setFeedParams, useFeedLocation } from "./feed-location";
import { useVisibleMessages } from "./use-visible-messages";
import { useFocusMessage } from "./use-focus-message";
import { useFeedLiveStatus } from "./feed-live";
import styles from "./group-conversation.module.css";

/** An open thread's pane beside a group: its width until dragged, and how far it may be. */
const THREAD_WIDTH_DEFAULT = 400;
const THREAD_WIDTH_MIN = 320;
const THREAD_WIDTH_MAX = 520;
/** The thread pane's width as last dragged, kept in this browser so a reload opens it there. */
const THREAD_WIDTH_KEY = "agent-os-hq-group-thread-width";

function clampThreadWidth(width: number): number {
  return Math.max(THREAD_WIDTH_MIN, Math.min(THREAD_WIDTH_MAX, width));
}

export function FeedPage({
  channelId,
  onSelectChannel,
}: {
  channelId: string | null;
  onSelectChannel: (id: string) => void;
}) {
  const t = useT();
  const { params } = useFeedLocation();
  const { channels, loading, error, refresh } = useFeedChannels(
    params.get("archived") === "1",
  );
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const mobile = useIsMobile();
  const view = params.get("view");
  const channel = channelId
    ? channels.find((c) => c.id === channelId)
    : (channels.find((c) => c.is_default) ??
      channels.find((c) => !c.archived_at));
  if (view === "threads") return <FeedThreads />;
  if (view === "archived") return <FeedArchives />;
  if (mobile && !channelId)
    return (
      <div className="h-full overflow-auto">
        <FeedNavigation mobile />
      </div>
    );
  if (loading)
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("Loading…")}
      </div>
    );
  if (error)
    return <FeedError title={t("Could not load groups.")} onRetry={refresh} />;
  // No group was asked for and there is none to fall back on: a local edition
  // starts this way (nothing makes it a default group), and so does anyone
  // who archived the last one.
  if (!channel && !channelId && !channels.some((c) => !c.archived_at))
    return <NoGroupsYet onCreated={onSelectChannel} />;
  if (!channel)
    return (
      <FeedError
        title={t("Group unavailable")}
        detail={t(
          "This group may have been archived or you may no longer have access.",
        )}
        onRetry={refresh}
      />
    );
  return (
    <>
      <ChannelConversation
        key={channel.id}
        channel={channel}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <ChannelSettingsDialog
        channel={channel}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        onGone={() => {
          const fallback = channels.find(
            (c) => c.id !== channel.id && !c.archived_at,
          );
          if (fallback) onSelectChannel(fallback.id);
        }}
      />
    </>
  );
}

function NoGroupsYet({ onCreated }: { onCreated: (id: string) => void }) {
  const t = useT();
  const [creating, setCreating] = React.useState(false);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-muted/70 text-muted-foreground">
        <GroupChatIcon className="size-7" />
      </span>
      <p className="font-medium">{t("No groups yet")}</p>
      <p className="max-w-sm text-sm leading-6 text-muted-foreground">
        {t(
          "A group is one conversation with several of your agents. Mention an agent to ask it something.",
        )}
      </p>
      <Button onClick={() => setCreating(true)}>{t("New group")}</Button>
      <NewChannelDialog open={creating} onOpenChange={setCreating} onCreated={onCreated} />
    </div>
  );
}

function FeedError({
  title,
  detail,
  onRetry,
}: {
  title: string;
  detail?: string;
  onRetry: () => void;
}) {
  const t = useT();
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <MessageSquare className="size-9 text-muted-foreground/50" />
      <p className="font-medium">{title}</p>
      {detail && (
        <p className="max-w-sm text-sm text-muted-foreground">{detail}</p>
      )}
      <Button variant="outline" onClick={onRetry}>
        {t("Retry")}
      </Button>
    </div>
  );
}

function ChannelConversation({
  channel,
  onOpenSettings,
}: {
  channel: FeedChannel;
  onOpenSettings: () => void;
}) {
  const t = useT();
  const liveStatus = useFeedLiveStatus();
  const slug = useWorkspaceSlug();
  const apiFetch = useWorkspaceApi();
  const { params } = useFeedLocation();
  const focusMessageId = params.get("message");
  const threadId = params.get("feedThread");
  // A turn-engine group: replies are live cards on the group's own topic.
  const turnEngine = usesTurnEngine({ agent_engine: channel.agent_engine ?? "legacy" });
  const {
    messages,
    pending: loadedPending,
    loading,
    error,
    refresh,
    hasOlder,
    loadingOlder,
    loadOlder,
  } = useFeedMessages(channel.id, { live: turnEngine });
  const { mentionables, loading: directoryLoading } = useFeedMentionables(
    channel.visibility === "members" ? channel.id : null,
  );
  // Who the composers offer: this group's people and only the agents added to
  // it (groups are human-only until someone adds one). History still renders
  // against `mentionables` above, which knows every agent that may have
  // posted. For a members-only group the two are the same cached query.
  const { mentionables: composerDirectory } = useFeedMentionables(channel.id);
  const { onboarding } = useMemberOnboarding();
  const personalTour = onboarding?.channel_id === channel.id ? onboarding : null;
  const callerUserId = mentionables.callerUserId ?? null;
  useConversationLive({
    topic: `group:${channel.id}`,
    eventsPath: `/api/feed/channels/${encodeURIComponent(channel.id)}/events`,
    enabled: turnEngine,
    ready: !loading && !error,
    caches: [
      { kind: "paged", queryKey: feedKeys.channelMessages(channel.id), listKey: "messages" },
      { kind: "thread", queryKey: ["feed", "context", channel.id] },
    ],
    directory: mentionables,
    callerUserId,
  });
  // The card is a turn's indicator: once it is in the group, the turn's
  // waiting row goes. Turns that haven't written a card yet keep theirs.
  const pending = React.useMemo(
    () => (turnEngine ? pendingWithoutCards(loadedPending, messages) : loadedPending),
    [turnEngine, loadedPending, messages],
  );
  const cardActions = useTurnCardActions({
    enabled: turnEngine,
    turnsPath: `/api/feed/channels/${encodeURIComponent(channel.id)}/turns`,
    invalidate: [feedKeys.channelMessages(channel.id)],
    callerUserId,
    // The group directory carries agent computer roles.
    canStopAny: ["owner", "admin"].includes(
      mentionables.people.find((person) => person.userId === callerUserId)?.role ?? "",
    ),
    canRetry: !channel.archived_at,
  });
  // As in a Page's dock, the composer remembers whom this member addresses
  // here and prepends that mention itself; the personal welcome group starts
  // on their Agent Manager. The server dispatches on mentions alone.
  const defaultRecipient = personalGroupDefaultRecipient(channel, callerUserId, composerDirectory.agents);
  const postToGroup = t("Post to group");
  const recipientPicker = React.useMemo(
    () => ({ unaddressedLabel: postToGroup }),
    [postToGroup],
  );
  const { send, edit, remove, react, sending } = useFeedMutations(
    channel.id,
    callerUserId,
  );
  // A connect card under a reply was completed: tell its agent with a group
  // message that mentions it, so its next turn starts like any other. The id
  // comes from the card, not from this browser, so the group gets the
  // message once however many people watched the connection complete; a
  // second post is refused, which is the point.
  const agentNames = mentionables.agents;
  const replyCardActions = React.useMemo(
    () =>
      cardActions && !channel.archived_at
        ? {
            ...cardActions,
            continueAfterConnect: async ({ agentSlug, text, key, parentId }: ConnectContinuation) => {
              const name = agentNames.find((agent) => agent.slug === agentSlug)?.name ?? null;
              await send({
                body: composeConversationConfirmation({ slug: agentSlug, name }, text),
                parentId,
                clientId: await stableUuid(`connect:${channel.id}:${key}`),
              }).catch(() => undefined);
            },
          }
        : cardActions,
    [cardActions, channel.archived_at, channel.id, agentNames, send],
  );
  // Connect on an agent's profile card: ask that agent for its connect card
  // with a message that mentions it, as someone typing the request would.
  // Offered where the group draws the card under the reply (the same
  // condition as the continuation above) and for the agents a message here
  // can mention, which are the ones added to this group.
  const askableAgents = composerDirectory.agents;
  const canAskAgents = Boolean(cardActions) && !channel.archived_at;
  const askAgentToConnect = React.useMemo<AskAgentToConnect | null>(
    () =>
      canAskAgents
        ? (agentSlug) => {
            const agent = askableAgents.find((entry) => entry.slug === agentSlug);
            if (!agent) return null;
            return (request) =>
              send({ body: `${formatMention({ kind: "agent", ref: agent.slug, label: agent.name })} ${request}` });
          }
        : null,
    [canAskAgents, askableAgents, send],
  );
  const threads = useMessageThreads(messages);
  const context = useFeedMessageContext(channel.id, focusMessageId ?? threadId);
  const contextThreads = useMessageThreads(context.data?.messages ?? []);
  const openThread = context.isError
    ? undefined
    : (contextThreads.find(
        (thread) => thread.message.id === (context.data?.root_id ?? threadId),
      ) ?? threads.find((thread) => thread.message.id === threadId));
  const [initialRead] = React.useState({
    at: channel.last_read_at ?? null,
    unread: channel.has_unread,
  });
  const pendingAuthors = usePendingReplyAuthors(pending, mentionables);
  const [online, setOnline] = React.useState(true);
  React.useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const open = React.useCallback(
    (id: string) => {
      updateShellUrl(
        feedThreadHref(window.location.href, {
          workspaceSlug: slug,
          channelId: channel.id,
          threadId: id,
        }),
      );
    },
    [slug, channel.id],
  );
  React.useEffect(() => {
    if (
      focusMessageId &&
      context.data?.root_id &&
      context.data.root_id !== threadId
    )
      setFeedParams({ feedThread: context.data.root_id }, true);
  }, [focusMessageId, context.data?.root_id, threadId]);
  const clearFocus = React.useCallback(
    () => setFeedParams({ message: null }, true),
    [],
  );
  useFocusMessage({
    focusMessageId,
    messages: context.data?.messages ?? [],
    loading: context.isLoading || (!!focusMessageId && !threadId),
    hasOlder: false,
    loadingOlder: false,
    loadOlder: () => undefined,
    onOpenThread: open,
    onSettled: clearFocus,
  });

  const scrollRef = React.useRef<HTMLDivElement>(null);
  const nearLatest = React.useRef(true);
  const lastNewest = React.useRef<string | null>(null);
  const sent = React.useRef(false);
  const [newMessages, setNewMessages] = React.useState(false);
  const roots = messages.filter((m) => !m.parent_id);
  const newestRoot = roots.at(-1);
  const newest = newestRoot?.id ?? null;
  // A live card still being written is no "new message" yet: it announces
  // itself (the jump pill) once it is complete.
  const newestStreaming = newestRoot?.status === "streaming";
  const announceWhenDone = React.useRef<string | null>(null);
  const jump = React.useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    nearLatest.current = true;
    setNewMessages(false);
  }, []);
  React.useLayoutEffect(() => {
    if (!newest) return;
    if (newest === lastNewest.current) {
      if (!newestStreaming && announceWhenDone.current === newest) {
        announceWhenDone.current = null;
        if (!nearLatest.current) setNewMessages(true);
      }
      return;
    }
    const firstUnread =
      !lastNewest.current && initialRead.unread
        ? scrollRef.current?.querySelector<HTMLElement>("[data-feed-unread]")
        : null;
    if (firstUnread && scrollRef.current) {
      const el = scrollRef.current;
      el.scrollTop +=
        firstUnread.getBoundingClientRect().top -
        el.getBoundingClientRect().top -
        16;
      nearLatest.current = isNearLatest(
        el.scrollTop,
        el.clientHeight,
        el.scrollHeight,
      );
    } else if (!lastNewest.current || nearLatest.current || sent.current)
      jump();
    else if (newestStreaming) announceWhenDone.current = newest;
    else setNewMessages(true);
    lastNewest.current = newest;
    sent.current = false;
  }, [newest, newestStreaming, jump, initialRead.unread]);
  // A card grows as it streams; a reader at the bottom stays at the bottom.
  const newestVersion = newestRoot?.updated_at ?? null;
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !newestStreaming || !nearLatest.current) return;
    el.scrollTop = el.scrollHeight;
  }, [newestVersion, newestStreaming]);
  const previousHeight = React.useRef<number | null>(null);
  const older = () => {
    previousHeight.current = scrollRef.current?.scrollHeight ?? null;
    loadOlder();
  };
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || previousHeight.current === null || loadingOlder) return;
    el.scrollTop += el.scrollHeight - previousHeight.current;
    previousHeight.current = null;
  }, [messages.length, loadingOlder]);
  const markRead = useMarkChannelRead(channel.id);
  const markThreadRead = useMarkChannelRead(channel.id, openThread?.message.id);

  const upload = React.useCallback(
    async (file: File, options?: AttachmentUploadOptions): Promise<ComposerUploadResult> => {
      const uploaded = await uploadAttachmentDirect(apiFetch, file, {
        ...options,
        context: "feed",
      });
      return uploaded;
    },
    [apiFetch],
  );
  const act = (work: Promise<unknown>) => {
    void work.catch(() =>
      toast.error(t("Could not update message. Please try again.")),
    );
  };
  const copyLink = (id: string) => {
    const row =
      messages.find((message) => message.id === id) ??
      context.data?.messages.find((message) => message.id === id);
    const root = row ? (row.parent_id ?? row.id) : id;
    return `${window.location.origin}${buildFeedGroupUrl(slug, channel.id)}?message=${id}&feedThread=${root}${channel.archived_at ? "&archived=1" : ""}`;
  };
  const focusComposer = (mention = false) => {
    const editor = scrollRef.current?.parentElement?.querySelector<HTMLElement>(
      '[contenteditable="true"]',
    );
    editor?.focus();
    if (mention)
      editor?.dispatchEvent(
        new CustomEvent("agent-os:insert-mention", { bubbles: true }),
      );
  };

  const container = React.useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = React.useState(false);
  useVisibleMessages(
    scrollRef,
    // A card being written is read once it's done.
    roots.filter((m) => m.status !== "streaming").map((m) => m.id),
    markRead,
    !loading && !error && online && !(narrow && (threadId || focusMessageId)),
  );
  const [threadWidth, setThreadWidth] = React.useState(THREAD_WIDTH_DEFAULT);
  // A reload opens the pane as wide as it was dragged. Before paint, so it
  // does not open at the default and then jump.
  React.useLayoutEffect(() => {
    const stored = readStoredSize(THREAD_WIDTH_KEY, THREAD_WIDTH_MIN, THREAD_WIDTH_MAX);
    if (stored !== null) setThreadWidth(stored);
  }, []);
  React.useEffect(() => {
    const el = container.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) =>
      setNarrow(entries[0].contentRect.width < 840),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const resizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    const startX = event.clientX;
    const startWidth = threadWidth;
    let width = startWidth;
    const element = event.currentTarget;
    element.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => {
      width = clampThreadWidth(startWidth + startX - e.clientX);
      setThreadWidth(width);
    };
    const end = () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", end);
      element.removeEventListener("pointercancel", end);
      if (width !== startWidth) writeStoredSize(THREAD_WIDTH_KEY, width);
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", end);
    element.addEventListener("pointercancel", end);
  };

  return (
    <ReplyCardActionsProvider value={replyCardActions}>
    <AgentConnectAskProvider value={askAgentToConnect}>
    <div
      ref={container}
      className={cn(styles.conversation, "relative flex h-full min-h-0 min-w-0 overflow-hidden bg-background")}
    >
      <div
        inert={!!(narrow && (threadId || focusMessageId))}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        data-attachment-drop-zone
      >
        <header className="flex min-h-16 shrink-0 items-center gap-2 border-b px-4 sm:px-5">
          <button
            type="button"
            aria-label={t("Groups")}
            onClick={() =>
              updateShellUrl(buildFeedGroupUrl(slug))
            }
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted md:hidden"
          >
            <ChevronLeft className="size-5" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-2.5 py-1">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground">
              {channel.visibility === "members" && !isLocalEdition() ? (
                <Lock className="size-4" />
              ) : (
                <GroupChatIcon className="size-5" />
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{channel.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {channel.purpose ||
                  t(
                    isLocalEdition()
                      ? "You and your agents"
                      : channel.visibility === "members"
                        ? "Members-only group"
                        : "Everyone in this agent computer",
                  )}
              </span>
            </span>
          </div>
          <button
            type="button"
            aria-label={t("Search messages")}
            title={t("Search messages")}
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("agent-os:feed-search", {
                  detail: { groupId: channel.id },
                }),
              )
            }
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
          >
            <Search className="size-4" />
          </button>
          <button
            type="button"
            aria-label={t("Group settings")}
            title={t("Group settings")}
            onClick={onOpenSettings}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
          >
            <Settings2 className="size-4" />
          </button>
        </header>
        {!online && (
          <div
            role="status"
            className="flex items-center justify-center gap-2 border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          >
            <WifiOff className="size-3.5" />
            {t("You're offline. Your draft is saved on this device.")}
          </div>
        )}
        {online && liveStatus === "reconnecting" && (
          <div
            role="status"
            className="border-b bg-muted/30 p-2 text-center text-xs text-muted-foreground"
          >
            {t("Reconnecting to live updates…")}
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="flex items-center justify-center gap-3 border-b bg-destructive/5 p-2 text-xs"
          >
            <span>{t("Could not load messages.")}</span>
            <button className="font-medium underline" onClick={refresh}>
              {t("Retry")}
            </button>
          </div>
        )}
        <div
          ref={scrollRef}
          onScroll={(event) => {
            const el = event.currentTarget;
            nearLatest.current = isNearLatest(
              el.scrollTop,
              el.clientHeight,
              el.scrollHeight,
            );
            if (nearLatest.current) setNewMessages(false);
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-4 [overflow-anchor:none]"
        >
          {hasOlder && <LoadOlderRow loading={loadingOlder} onLoad={older} />}
          {loading && (
            <div className="flex justify-center p-10">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          )}
          {!loading && !error && !threads.length && !personalTour ? (
            <ChannelIntro
              channel={channel}
              onWrite={() => focusComposer()}
              onMention={() => focusComposer(true)}
            />
          ) : (
            !error && (
              <MessageStream
                threads={threads}
                directory={mentionables}
                callerUserId={callerUserId}
                onEdit={
                  channel.archived_at
                    ? undefined
                    : (id, body) => edit({ messageId: id, body })
                }
                onDelete={
                  channel.archived_at ? undefined : (id) => act(remove(id))
                }
                onOpenThread={open}
                onReact={
                  channel.archived_at
                    ? undefined
                    : (id, emoji) => act(react({ messageId: id, emoji }))
                }
                pendingFor={pendingAuthors}
                enhanced
                messageLink={copyLink}
                unreadAfter={
                  initialRead.unread ? (initialRead.at ?? "") : undefined
                }
                renderBody={(message) => (
                  <MessageBody
                    message={message}
                    directory={mentionables}
                    callerUserId={callerUserId}
                    markdown
                  />
                )}
              />
            )
          )}
          {personalTour && <MemberOnboardingGuide channelId={channel.id} readOnly={!!channel.archived_at} />}
          {pendingAuthors("").map((agent) => (
            <PendingAgentRow
              key={agent.runId}
              author={agent}
              status={agent.status}
              progress={agent.progress}
            />
          ))}
        </div>
        {newMessages && (
          <div className="pointer-events-none relative h-0">
            <button
              type="button"
              onClick={jump}
              className="agent-os-primary-button pointer-events-auto absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-xs font-medium shadow-md"
            >
              <ArrowDown className="size-3.5" />
              {t("New messages")}
            </button>
          </div>
        )}
        <div className="shrink-0 px-3 pb-3 pt-1 sm:px-5 sm:pb-4">
          {channel.archived_at ? (
            <p className="rounded-lg border bg-muted/30 p-4 text-center text-sm text-muted-foreground">
              {t("This group is archived. Its messages are read-only.")}
            </p>
          ) : (
            <>
            <DiscussionComposer
              key={feedDraftKey(slug, callerUserId, channel.id)}
              // The same recipient picker as a Project's chat: the group's
              // agents as pills, its members in the list, several at once.
              agentPicker={recipientPicker}
              preferInlineAgent={false}
              retryFailedSend
              attachmentContext="feed"
              draftStorageKey={feedDraftKey(slug, callerUserId, channel.id)}
              recipientStorageKey={groupRecipientKey(slug, channel.id, callerUserId)}
              defaultRecipient={defaultRecipient}
              directory={composerDirectory}
              disabled={directoryLoading || !callerUserId || !!error}
              sending={sending}
              placeholder={t("Message #{topic}", { topic: channel.name })}
              onSend={(body, clientId) => {
                sent.current = true;
                return send({ body, clientId });
              }}
              uploadAttachment={upload}
            />
            </>
          )}
        </div>
      </div>
      {(threadId || focusMessageId) && (
        <>
          {!narrow && (
            <div
              role="separator"
              aria-label={t("Resize thread")}
              aria-orientation="vertical"
              aria-valuemin={THREAD_WIDTH_MIN}
              aria-valuemax={THREAD_WIDTH_MAX}
              aria-valuenow={threadWidth}
              tabIndex={0}
              onPointerDown={resizeStart}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  const width = clampThreadWidth(threadWidth + (event.key === "ArrowLeft" ? 20 : -20));
                  setThreadWidth(width);
                  writeStoredSize(THREAD_WIDTH_KEY, width);
                }
              }}
              className="z-30 w-px shrink-0 cursor-col-resize touch-none bg-border after:absolute after:inset-y-0 after:w-2 after:-translate-x-1/2 hover:bg-primary focus-visible:bg-primary focus-visible:outline-none"
            />
          )}
          <div
            style={narrow ? undefined : { width: threadWidth }}
            className={cn(
              "flex min-h-0 shrink-0 flex-col bg-background",
              narrow && "absolute inset-0 z-20",
            )}
          >
            {openThread ? (
              <ThreadPanel
                key={openThread.message.id}
                className="flex h-full min-h-0 flex-col"
                enhanced
                agentPicker={recipientPicker}
                recipientStorageKey={groupRecipientKey(slug, channel.id, callerUserId)}
                defaultRecipient={defaultRecipient}
                draftStorageKey={feedDraftKey(
                  slug,
                  callerUserId,
                  channel.id,
                  openThread.message.id,
                )}
                messageLink={copyLink}
                onRead={markThreadRead}
                disabled={!!channel.archived_at}
                thread={openThread}
                directory={mentionables}
                composerDirectory={composerDirectory}
                callerUserId={callerUserId}
                pendingAgents={pendingAuthors(openThread.message.id)}
                onClose={() =>
                  setFeedParams({ feedThread: null, message: null })
                }
                onEdit={(id, body) => edit({ messageId: id, body })}
                onDelete={(id) => act(remove(id))}
                onReply={(body, clientId) =>
                  send({ body, parentId: openThread.message.id, clientId })
                }
                onReact={
                  channel.archived_at
                    ? undefined
                    : (id, emoji) => act(react({ messageId: id, emoji }))
                }
                uploadAttachment={upload}
              />
            ) : (
              <>
                <header className="flex h-16 items-center justify-between border-b px-4">
                  <span className="text-sm font-semibold">{t("Thread")}</span>
                  <button
                    type="button"
                    aria-label={t("Close")}
                    onClick={() =>
                      setFeedParams({ feedThread: null, message: null })
                    }
                  >
                    <X className="size-4" />
                  </button>
                </header>
                {context.isLoading ? (
                  <Loader2 className="m-auto size-5 animate-spin" />
                ) : (
                  <FeedError
                    title={t("Message unavailable")}
                    onRetry={() => void context.refetch()}
                  />
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
    </AgentConnectAskProvider>
    </ReplyCardActionsProvider>
  );
}

function ChannelIntro({
  channel,
  onWrite,
  onMention,
}: {
  channel: FeedChannel;
  onWrite: () => void;
  onMention: () => void;
}) {
  const t = useT();
  return (
    <div className="flex min-h-full flex-col justify-end px-5 pb-6 pt-12 sm:px-6">
      <div className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-muted/70 text-muted-foreground">
        {channel.visibility === "members" && !isLocalEdition() ? (
          <Lock className="size-6" />
        ) : (
          <GroupChatIcon className="size-7" />
        )}
      </div>
      <h2 className="text-2xl font-semibold tracking-tight">
        {t("Welcome to #{topic}", { topic: channel.name })}
      </h2>
      <p className="mt-2 max-w-lg text-sm leading-6 text-muted-foreground">
        {channel.purpose ||
          t(
            isLocalEdition()
              ? "A place for you and your agents to talk."
              : "A place for your team and agents to talk.",
          )}
      </p>
      {/* Who else can read a group is a team's question. */}
      {isLocalEdition() ? null : (
        <p className="mt-1 max-w-lg text-xs leading-5 text-muted-foreground">
          {t(
            channel.visibility === "members"
              ? "Only this group's members and the agents added to it can read these messages."
              : "Everyone in this agent computer can read and post here.",
          )}
        </p>
      )}
      {!channel.archived_at && (
        <div className="mt-5 flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onWrite}>
            <MessageSquare className="size-3.5" />
            {t("Write a message")}
          </Button>
          <Button variant="ghost" size="sm" onClick={onMention}>
            <AtSign className="size-3.5" />
            {t("Mention an agent")}
          </Button>
        </div>
      )}
    </div>
  );
}
