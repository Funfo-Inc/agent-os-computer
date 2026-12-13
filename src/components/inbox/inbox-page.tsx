"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, CircleCheck, Loader2 } from "lucide-react";
import * as React from "react";

import { InboxNotificationRow, useOpenNotificationParam } from "@/components/audit/inbox-notifications";
import { AgentAvatarWithOwner, useAgentOwner } from "@/components/chat/agent-owner-mark";
import { ChatPage } from "@/components/chat/chat-page";
import { useInboxNotifications, useWorkspaceInvitations } from "@/components/chat/hooks";
import { FeedLiveUpdates } from "@/components/feed/feed-live";
import { FeedPage } from "@/components/feed/feed-page";
import { ProjectChatConversation } from "@/components/projects/project-chats";
import { buildFeedGroupUrl, updateShellUrl } from "@/components/shell/navigation";
import type { InboxNotificationsResponse } from "@/components/shell/types";
import { TaskDetailPage } from "@/components/tasks/task-board-page";
import { Button, buttonVariants } from "@/components/ui/button";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";

import {
  inboxDetailTarget,
  inboxItemDigest,
  inboxItemKey,
  isInboxItemUnread,
  mergeInboxItems,
  notificationIdOfKey,
  type InboxItem,
} from "./inbox-items";
import { InboxCloneInvitation } from "./inbox-clone-invitation";
import { InboxList } from "./inbox-list";
import { useInboxHasListColumn, useInboxSelection } from "./use-inbox-selection";

/**
 * The Inbox's wide area: what the picked notification is about, opened in
 * place. An agent's question opens the chat thread, a reply opens the project
 * discussion or the group, a finished task opens that run's thread, and a
 * message on a task opens the task. All live, with the
 * same composer as on their own pages, so the person answers here and picks
 * the next row. An invitation to clone opens the agent, with the button that
 * adds a copy. The list itself is in the left column (`InboxList`, mounted by
 * the shell).
 *
 * On a wide screen something is always open: restore the last selection in
 * this tab, or preview the newest unread row (newest when all are read). A phone has no left
 * column, so it shows the list here and opens a row over it, with a way back.
 *
 * Only selecting a row in the list marks it read. Automatic previews and
 * restored selections never do. The list keeps the selected row in place.
 */
export function InboxNotificationsPage({
  onOpenConversation,
}: {
  /** Leaves the Inbox for a chat in Agent HQ. */
  onOpenConversation: (conversationId: string) => void;
}) {
  const t = useT();
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  // An email's button names one notification (`?open=`): mark it read and go
  // to what it is about, as before.
  const opening = useOpenNotificationParam();
  const hasListColumn = useInboxHasListColumn();
  const { invitations, loading: invitationsLoading } = useWorkspaceInvitations();
  const { notifications, loading: notificationsLoading } = useInboxNotifications();
  const { selectedKey, select, restore } = useInboxSelection();
  const loading = invitationsLoading || notificationsLoading;

  const items = React.useMemo(
    () => mergeInboxItems(invitations, notifications),
    [invitations, notifications],
  );
  const listed = selectedKey
    ? items.find((item) => inboxItemKey(item) === selectedKey) ?? null
    : null;

  // A link to a notification older than the loaded pages: read that one row.
  const missingId = selectedKey && !listed && !loading ? notificationIdOfKey(selectedKey) : null;
  const single = useQuery({
    queryKey: ["inbox-notification", workspaceSlug, missingId],
    enabled: Boolean(missingId),
    queryFn: ({ signal }) =>
      fetchJson<InboxNotificationsResponse>(
        `/api/inbox/notifications?id=${encodeURIComponent(missingId ?? "")}`,
        { signal },
      ),
    retry: false,
  });
  const fetched = missingId ? single.data?.notifications?.[0] ?? null : null;
  const selected = React.useMemo<InboxItem | null>(
    () =>
      listed ??
      (fetched
        ? { kind: "notification", id: fetched.id, createdAt: fetched.createdAt, notification: fetched }
        : null),
    [fetched, listed],
  );
  const resolving = loading || (Boolean(missingId) && single.isLoading);

  // Wide screens always have a row open. Also where a picked row that no
  // longer exists (deleted, or a stale link) falls back to.
  React.useEffect(() => {
    if (opening || resolving) return;
    if (selectedKey && selected) return;
    if (!hasListColumn) {
      if (selectedKey) select(null, { replace: true });
      return;
    }
    if (!selectedKey) {
      const saved = restore();
      if (saved) {
        select(saved.key, { replace: true, groupMessageId: saved.groupMessageId });
        return;
      }
    }
    const first = items.find(isInboxItemUnread) ?? items[0];
    if (!first) {
      if (selectedKey) select(null, { replace: true });
      return;
    }
    const target = first.kind === "notification" ? inboxDetailTarget(first.notification) : null;
    select(inboxItemKey(first), {
      replace: true,
      groupMessageId: target?.view === "group" ? target.messageId : null,
    });
  }, [hasListColumn, items, opening, resolving, restore, select, selected, selectedKey]);

  const backToList = React.useCallback(() => select(null), [select]);

  if (opening) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {t("Opening…")}
      </div>
    );
  }

  // A phone: the list, until a row is picked.
  if (!hasListColumn && !selectedKey) return <InboxList variant="page" />;

  if (!selected) {
    if (resolving || items.length > 0) {
      return (
        <div className="flex flex-1 items-center justify-center text-muted-foreground">
          <Loader2 className="size-5 animate-spin" aria-label={t("Loading…")} />
        </div>
      );
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
        <CircleCheck className="size-7 text-emerald-500" />
        <p className="text-sm font-medium">{t("No notifications yet")}</p>
        <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
          {t(
            isLocalEdition()
              ? "When an agent asks you something, answers you or finishes a task, it shows up here."
              : "Invitations, things shared with you, and what your agents ask, answer or finish show up here.",
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
      {hasListColumn ? null : (
        <div className="flex shrink-0 items-center border-b px-1 py-1">
          <Button variant="ghost" size="sm" className="gap-1.5" onClick={backToList}>
            <ArrowLeft className="size-4" />
            {t("Notifications")}
          </Button>
        </div>
      )}
      <InboxDetailPane
        key={inboxItemKey(selected)}
        item={selected}
        onBack={backToList}
        onOpenConversation={onOpenConversation}
      />
    </div>
  );
}

function InboxDetailPane({
  item,
  onBack,
  onOpenConversation,
}: {
  item: InboxItem;
  onBack: () => void;
  onOpenConversation: (conversationId: string) => void;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const target = item.kind === "notification" ? inboxDetailTarget(item.notification) : null;
  const taskBack = React.useMemo(
    () => ({ href: window.location.pathname, label: t("Notifications") }),
    [t],
  );
  const agentOwner = useAgentOwner(target?.view === "chat" ? target.agentSlug : null);

  if (target?.view === "chat" && item.kind === "notification") {
    const { sessionId, agentSlug, task } = target;
    const { notification } = item;
    const agentName =
      ("agentName" in notification.payload ? notification.payload.agentName : null) || agentSlug;
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The thread view has no header of its own: in Agent HQ the list
            beside it says whose thread it is. Here this bar does. */}
        <header className="flex min-h-14 shrink-0 items-center gap-3 border-b border-border/70 px-4 py-2">
          <AgentAvatarWithOwner slug={agentSlug} name={agentName} owner={agentOwner} px={32} />
          <div className="min-w-0 flex-1">
            {/* Whose agent it is, when it is another member's: a thread
                someone shared can be with their own Office Nina, named like
                the viewer's. */}
            <div className="flex min-w-0 items-baseline gap-1.5">
              <h2 className="min-w-0 truncate text-sm font-semibold leading-5 tracking-tight">{agentName}</h2>
              {agentOwner ? (
                <span className="min-w-0 max-w-[60%] shrink-0 truncate text-xs text-muted-foreground">
                  {t("{name}'s agent", { name: agentOwner.name })}
                </span>
              ) : null}
            </div>
            {/* One run of a task: the bar names the task, and the link beside
                it goes to the task, where its schedule and other runs are. */}
            <p className="truncate text-[11px] leading-4 text-muted-foreground">
              {task ? task.title || t("Task") : inboxItemDigest(item, t).title}
            </p>
          </div>
          <a
            href={notification.href}
            onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              updateShellUrl(notification.href);
            }}
            className={cn(
              buttonVariants({ variant: "ghost", size: "sm" }),
              "h-8 shrink-0 gap-1 text-xs text-muted-foreground",
            )}
          >
            {t(task ? "Open task" : "Open in Agent HQ")}
            <ArrowRight aria-hidden="true" className="size-3.5" />
          </a>
        </header>
        <ChatPage
          subview="dm"
          selectedConversationId={sessionId}
          selectedAgentSlug={agentSlug}
          // The thread this notification is about stays here. Anything else
          // the chat view selects (another thread, a new chat) belongs to
          // Agent HQ, so it opens there.
          onSelectConversation={(id) => {
            if (id && id !== sessionId) onOpenConversation(id);
          }}
          showConversationSwitcher={false}
        />
      </div>
    );
  }

  if (target?.view === "discussion") {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ProjectChatConversation
          projectId={target.projectId}
          kind={target.anchorKind}
          anchorRef={target.anchorRef}
          title={target.title ?? undefined}
          heading="source"
          onBack={onBack}
        />
      </div>
    );
  }

  if (target?.view === "group") {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The group view's live updates, which the shell mounts only in Agent HQ. */}
        <FeedLiveUpdates />
        <FeedPage
          channelId={target.channelId}
          // Leaving this group (it was deleted, or its settings moved on) is
          // leaving the notification: go to the other group in Agent HQ.
          onSelectChannel={(channelId) => updateShellUrl(buildFeedGroupUrl(workspaceSlug ?? "", channelId))}
        />
      </div>
    );
  }

  if (target?.view === "task") {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TaskDetailPage ticketId={target.ticketId} back={taskBack} />
      </div>
    );
  }

  if (target?.view === "clone-invitation" && item.kind === "notification" && item.notification.kind === "agent_introduced") {
    return (
      <InboxCloneInvitation
        item={item}
        agentSlug={target.agentSlug}
        payload={item.notification.payload}
        href={item.notification.href}
      />
    );
  }

  // Nothing to converse in: the notification itself, with its own actions.
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-2xl px-4 py-8">
        <ul className="overflow-hidden rounded-lg border bg-card">
          <InboxNotificationRow item={item} />
        </ul>
      </div>
    </div>
  );
}
