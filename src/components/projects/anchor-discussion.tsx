"use client";

import { ChevronLeft, Loader2, PanelRight, PictureInPicture2, X } from "lucide-react";
import * as React from "react";

import { isLocalEdition } from "@/lib/local-edition";
import { DiscussionComposer } from "@/components/discussion/composer";
import { useRuntimeAgents } from "@/components/chat/hooks";
import type { ComposerPromptPreview } from "@/components/chat/composer-prompt-preview";
import { uploadAttachmentDirect, type AttachmentUploadOptions } from "@/components/chat/attachment-upload";
import { DockConversation } from "@/components/discussion/dock-conversation";
import { ReplyCardActionsProvider } from "@/components/discussion/live-reply-card";
import { usePendingReplyAuthors } from "@/components/discussion/pending-replies";
import {
  ThreadPanel,
  useMessageThreads,
  type MessageThread,
} from "@/components/discussion/stream";
import { useConversationLive } from "@/components/discussion/use-conversation-live";
import { useTurnCardActions } from "@/components/discussion/use-turn-card-actions";
import { DiscussionIcon } from "@/components/icons/emblems";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { discussionRecipientKey } from "@/lib/discussion/recipient-preference";
import type { SelectionQuoteSeed } from "@/lib/discussion/selection-quotes";
import { acceptsAnchor, pendingWithoutCards } from "@/lib/feed/turns/events";
import { type MentionKind } from "@/lib/projects/mentions";
import { projectsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

import { useAnchorMessages, useAnchorMutations } from "./anchor-discussion-hooks";
import { useProjectMentionables } from "./discussion-hooks";
import { splitDockRoster } from "./discussion-dock-roster";
import { DiscussionPanelButton } from "./discussion-panel-button";
import { projectCreationAgent } from "./project-creation-agent";

/**
 * The discussion channel of one artifact — a table, one of its rows, a page,
 * an app, or the Overview's project channel — rendered beside the artifact
 * rather than as its own destination
 * (docs/plans/artifact-discussion.md: "discuss the thing, on the thing").
 *
 * The host docks beside the artifact by default and can detach into a movable
 * window. Both layouts keep this body mounted, including its thread/draft.
 *
 * One column does the whole Slack layout: opening a thread swaps the channel
 * for the thread in place (the artifact keeps the rest of the screen), and
 * closing it returns to the channel.
 */

/** What the column is showing, for the host that draws its header. */
export type AnchorDiscussionView = {
  /** The open thread, or `null` while the channel itself is showing. */
  thread: MessageThread | null;
  /** Back to the channel; a no-op when it is already showing. */
  closeThread: () => void;
};

export function AnchorDiscussionBody({
  projectId,
  anchorKind,
  anchorRef,
  anchorLabel,
  scrollerClassName,
  contentClassName,
  seedMention,
  seedKey,
  promptPreview,
  seedSelection,
  onSelectionConsumed,
  header,
  inline = false,
  onOpen,
  suggestions,
}: {
  inline?: boolean;
  onOpen?: () => void;
  suggestions?: readonly string[];
  projectId: string;
  anchorKind: string;
  anchorRef: string;
  /** Display label sent with new messages and shown to notified users. */
  anchorLabel?: string | null;
  /** Height/behavior of the message scroller (defaults to fill). */
  scrollerClassName?: string;
  /** Optional reading width for full-page chats and their reply threads. */
  contentClassName?: string;
  /**
   * A mention dropped into the composer when `seedKey` changes — how the agent
   * bubbles hand one over (see anchor-discussion-dock.tsx). Sets the recipient
   * selector without replacing whatever is already typed.
   */
  seedMention?: { kind: MentionKind; ref: string; label: string } | null;
  seedKey?: string | null;
  /**
   * A starter request pinned above the channel composer, re-pinned with
   * each `seedKey` (the create-with-Project-Manager buttons). Thread replies
   * never carry it.
   */
  promptPreview?: ComposerPromptPreview | null;
  /**
   * Draws the column's header bar, given what the column is showing. The
   * hosts own their chrome (the window's bar is also its drag handle), so
   * rather than stacking the thread panel's own header under the host's, the
   * body hands the host the open thread and the way back, and the host's one
   * bar reads as the channel's or the thread's. Without it the thread panel
   * draws its own header.
   */
  header?: (view: AnchorDiscussionView) => React.ReactNode;
} & SelectionQuoteSeed): React.ReactElement {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const uploadAttachment = React.useCallback(
    (file: File, options?: AttachmentUploadOptions) => uploadAttachmentDirect(apiFetch, file, options),
    [apiFetch],
  );
  const {
    messages,
    pending: loadedPending,
    loading,
    hasOlder,
    loadingOlder,
    loadOlder,
    live,
    canStopAnyTurn,
  } = useAnchorMessages(projectId, anchorKind, anchorRef, !inline);
  const { mentionables: projectMentionables } = useProjectMentionables(projectId);
  const mentionables = React.useMemo(() => {
    const { managers, others } = splitDockRoster(projectMentionables.agents);
    return { ...projectMentionables, agents: [...managers, ...others] };
  }, [projectMentionables]);
  const { agents: runtimeAgents } = useRuntimeAgents();
  const ownManager = projectCreationAgent(runtimeAgents);
  const defaultAgent = mentionables.agents.find((agent) => agent.slug === ownManager?.slug)
    ?? (mentionables.agents.length === 1 ? mentionables.agents[0] : null);
  const callerUserId = mentionables.callerUserId ?? null;
  // A project on the turn engine: its discussions share one live stream, and
  // this column keeps its own anchor's events.
  const messagesKey = projectsKeys.anchorMessages(projectId, anchorKind, anchorRef);
  const accepts = React.useMemo(() => acceptsAnchor(anchorKind, anchorRef), [anchorKind, anchorRef]);
  useConversationLive({
    topic: `project:${projectId}`,
    eventsPath: `/api/projects/${encodeURIComponent(projectId)}/events`,
    enabled: live && !inline,
    ready: !loading,
    caches: [{ kind: "paged", queryKey: messagesKey, listKey: "comments" }],
    accepts,
    seedFromLoaded: false,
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
    turnsPath: `/api/projects/${encodeURIComponent(projectId)}/turns`,
    invalidate: [messagesKey],
    callerUserId,
    canStopAny: canStopAnyTurn,
    canRetry: true,
  });
  const workspaceSlug = useWorkspaceSlug();
  const recipientStorageKey = discussionRecipientKey(workspaceSlug, projectId, callerUserId);
  const { send, edit, remove, react, sending } = useAnchorMutations(
    projectId,
    anchorKind,
    anchorRef,
    anchorLabel,
    callerUserId,
  );
  const threads = useMessageThreads(messages);
  const [threadSelection, setThreadSelection] = React.useState<{ id: string; seedKey: string | null } | null>(null);
  // A fresh creation request belongs in the main conversation, even when
  // the dock was already showing a message's replies.
  const openThreadId = threadSelection?.seedKey === (seedKey ?? null) ? threadSelection.id : null;

  const openThread = React.useMemo(
    () => threads.find((thread) => thread.message.id === openThreadId) ?? null,
    [threads, openThreadId],
  );

  // Agents mid-reply, keyed by the thread their answer will land in; "" is
  // the channel itself.
  const pendingAuthors = usePendingReplyAuthors(pending, mentionables);

  const closeThread = React.useCallback(() => setThreadSelection(null), []);
  const bar = header?.({ thread: openThread, closeThread });

  const threadPanel = openThread ? (
    // The thread takes the column over. The way back is on the host's bar
    // when it draws one, otherwise on the panel's own header.
      <ReplyCardActionsProvider value={cardActions}>
      <div className={cn("min-h-0 min-w-0 flex-1 flex-col", inline ? "hidden" : "flex")}>
        {bar}
        <ThreadPanel
          agentPicker
          variant="panel"
          thread={openThread}
          recipientStorageKey={recipientStorageKey}
          directory={mentionables}
          callerUserId={callerUserId}
          pendingAgents={pendingAuthors(openThread.message.id)}
          className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
          contentClassName={contentClassName}
          showHeader={!header}
          onClose={closeThread}
          onEdit={(commentId, body) => edit({ commentId, body })}
          onDelete={(commentId) => void remove(commentId)}
          onReply={(body) => send({ body, parentId: openThread.message.id })}
          onReact={(commentId, emoji) => void react({ commentId, emoji })}
          uploadAttachment={uploadAttachment}
          seedSelection={seedSelection}
          onSelectionConsumed={onSelectionConsumed}
        />
      </div>
      </ReplyCardActionsProvider>
  ) : null;

  return (
    <ReplyCardActionsProvider value={cardActions}>
    {threadPanel}
    <DockConversation
      inline={inline}
      className={openThread && !inline ? "hidden" : undefined}
      header={bar}
      threads={threads}
      directory={mentionables}
      callerUserId={callerUserId}
      loading={loading}
      hasOlder={hasOlder}
      loadingOlder={loadingOlder}
      onLoadOlder={loadOlder}
      scrollerClassName={scrollerClassName}
      contentClassName={contentClassName}
      onEdit={(commentId, body) => edit({ commentId, body })}
      onDelete={(commentId) => void remove(commentId)}
      onOpenThread={(id) => setThreadSelection({ id, seedKey: seedKey ?? null })}
      onReact={(commentId, emoji) => void react({ commentId, emoji })}
      pendingFor={pendingAuthors}
      pendingAgents={pendingAuthors("")}
      composer={(
        <DiscussionComposer
          agentPicker
          headerAction={inline && onOpen ? <DiscussionPanelButton onClick={onOpen} /> : undefined}
          // "Visible to project members" tells a team who else reads this.
          // On one person's computer nobody else does, so only the place shows.
          audience={
            [anchorLabel, isLocalEdition() ? null : t("Visible to project members")]
              .filter(Boolean)
              .join(" · ") || undefined
          }
          suggestions={inline ? suggestions : undefined}
          defaultRecipient={defaultAgent ? { kind: "agent", ref: defaultAgent.slug } : null}
          preferInlineAgent={false}
          directory={mentionables}
          recipientStorageKey={recipientStorageKey}
          sending={sending}
          placeholder={t("Reply to discussion…")}
          seedMention={seedMention}
          seedKey={seedKey}
          promptPreview={promptPreview}
          seedSelection={openThread ? null : seedSelection}
          onSelectionConsumed={onSelectionConsumed}
          onSend={(body) => {
            setThreadSelection(null);
            onOpen?.();
            return send({ body });
          }}
          uploadAttachment={uploadAttachment}
        />
      )}
    />
    </ReplyCardActionsProvider>
  );
}

/** One compact title bar keeps artifact context visible in both docked and floating layouts. */
export function AnchorDiscussionHeader({
  title, avatar, subtitle, view, loading, onClose, docked, onToggleDock, className, handleProps, returnToPage = false,
}: {
  title?: string | null;
  /**
   * Who the conversation is with — an `AgentAvatarStack`, drawn as-is.
   * While there is nobody to show, the title starts the bar on its own.
   */
  avatar?: React.ReactNode;
  subtitle?: React.ReactNode;
  view: AnchorDiscussionView;
  loading?: boolean;
  onClose: () => void;
  returnToPage?: boolean;
  docked?: boolean;
  onToggleDock?: () => void;
  className?: string;
  handleProps?: React.HTMLAttributes<HTMLElement>;
}): React.ReactElement {
  const t = useT();
  const inThread = view.thread !== null;
  const name = title?.trim();
  const context = inThread ? (name ? t("Thread") : null) : subtitle ?? (name ? t("Discussion") : null);
  const placementLabel = docked ? t("Float discussion") : t("Dock discussion");
  const keepFromDragging = (event: React.PointerEvent) => event.stopPropagation();
  const iconButton = "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:outline focus-visible:outline-ring [@media(pointer:coarse)]:size-11";
  const placementControl = onToggleDock && (
    <Tooltip>
      <TooltipTrigger render={
        <button type="button" onPointerDown={keepFromDragging} onClick={onToggleDock} aria-label={placementLabel} className={cn(iconButton, "max-md:hidden")}>
          {docked ? <PictureInPicture2 className="size-4" /> : <PanelRight className="size-4" />}
        </button>
      } />
      <TooltipContent side="bottom">{placementLabel}</TooltipContent>
    </Tooltip>
  );
  return (
    <header {...handleProps} className={cn(
      "flex min-h-14 shrink-0 items-center gap-2 border-b border-border/60 px-3 py-2",
      className,
    )}>
      {inThread ? (
        <button type="button" onPointerDown={keepFromDragging} onClick={view.closeThread} aria-label={t("Back to the discussion")} className={iconButton}>
          <ChevronLeft className="size-4" />
        </button>
      ) : avatar}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold tracking-tight" title={name}>{name || (inThread ? t("Thread") : t("Discussion"))}</h2>
        {context && <div className="mt-0.5 truncate text-[11px] leading-4 text-muted-foreground">{context}</div>}
      </div>
      {loading && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />}
      <div className="flex shrink-0 items-center gap-1">
        {placementControl}
        {returnToPage ? <DiscussionPanelButton open onClick={onClose} /> : <Tooltip>
          <TooltipTrigger render={
            <button type="button" onPointerDown={keepFromDragging} onClick={onClose} aria-label={t("Close discussion")} className={iconButton}><X className="size-4" /></button>
          } />
          <TooltipContent side="bottom">{t("Close discussion")}</TooltipContent>
        </Tooltip>}
      </div>
    </header>
  );
}

/** Inline right-hand rail host for surfaces that own their pane's height. */
export function AnchorDiscussionRail({
  projectId,
  anchorKind,
  anchorRef,
  anchorLabel,
  title,
  loading,
  onClose,
  className,
}: {
  projectId: string;
  anchorKind: string;
  anchorRef: string;
  anchorLabel?: string | null;
  /** The artifact's name, shown under the bar's "Discussion" / "Thread". */
  title?: string | null;
  loading?: boolean;
  onClose: () => void;
  className?: string;
}): React.ReactElement {
  return (
    <aside
      className={cn(
        "flex w-[min(22rem,45%)] shrink-0 flex-col border-l bg-background",
        className,
      )}
    >
      <AnchorDiscussionBody
        projectId={projectId}
        anchorKind={anchorKind}
        anchorRef={anchorRef}
        anchorLabel={anchorLabel}
        header={(view) => (
          <AnchorDiscussionHeader title={title} view={view} loading={loading} onClose={onClose} />
        )}
      />
    </aside>
  );
}

/** Toolbar affordance that opens/closes an artifact's discussion panel. */
export function DiscussionToggleButton({
  open,
  onToggle,
  className,
}: {
  open: boolean;
  onToggle: () => void;
  className?: string;
}): React.ReactElement {
  const t = useT();
  return (
    <Button
      type="button"
      variant={open ? "secondary" : "ghost"}
      size="sm"
      onClick={onToggle}
      title={open ? t("Close discussion") : t("Open discussion")}
      aria-label={open ? t("Close discussion") : t("Open discussion")}
      aria-expanded={open}
      aria-pressed={open}
      className={className}
    >
      <DiscussionIcon className="size-4" />
      <span className="max-sm:hidden">{t("Discussion")}</span>
    </Button>
  );
}

/**
 * Each artifact starts with its surface's default. A notification deep link
 * (`?discussion=1`) also opens it. Closing lasts for the current artifact;
 * navigating to another starts with that artifact's default again.
 */
export function useDiscussionUrlParam(defaultOpen = false, scope = ""): [boolean, (open: boolean) => void] {
  const [state, setState] = React.useState({ scope, open: defaultOpen });
  const open = state.scope === scope ? state.open : defaultOpen;
  React.useEffect(() => {
    setState({ scope, open: defaultOpen || new URLSearchParams(window.location.search).get("discussion") === "1" });
  }, [scope, defaultOpen]);
  const setOpen = React.useCallback((open: boolean) => setState({ scope, open }), [scope]);
  return [open, setOpen];
}
