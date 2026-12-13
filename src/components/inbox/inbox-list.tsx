"use client";

import { AlertTriangle, CheckCheck, CircleCheck, RefreshCw, Users } from "lucide-react";
import * as React from "react";

import { ChatRailFilter } from "@/components/chat/chat-rail-filter";
import {
  formatChatRelative,
  useInboxNotifications,
  useWorkspaceInvitations,
} from "@/components/chat/hooks";
import { Button } from "@/components/ui/button";
import { LIST_CARD_META_CLASS, listCardClassName, listCardTitleClassName } from "@/components/ui/list-card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

import {
  INBOX_LANES,
  LOCAL_HIDDEN_LANES,
  filterInboxItems,
  inboxDetailTarget,
  inboxItemDigest,
  inboxItemKey,
  inboxItemLane,
  isInboxItemUnread,
  mergeInboxItems,
  type InboxItem,
  type InboxLane,
} from "./inbox-items";
import { NotificationSourceIcon } from "./notification-source-icon";
import { useInboxSelection } from "./use-inbox-selection";

/**
 * The Inbox's list: every notification, newest first, unread ones marked.
 * Picking a row opens what it is about in the wide area (`InboxDetailPane`).
 *
 * `rail` is the list in the left column, where a module's menu usually sits.
 * `page` is the same list filling the wide area, which a phone shows until a
 * row is picked, because a phone has no left column.
 */
export function InboxList({ variant }: { variant: "rail" | "page" }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const {
    invitations,
    loading: invitationsLoading,
    error: invitationsError,
    refresh: refreshInvitations,
  } = useWorkspaceInvitations();
  const {
    notifications,
    loading: notificationsLoading,
    error: notificationsError,
    refresh: refreshNotifications,
    unreadCount,
    hasMore,
    loadingMore,
    loadMore,
  } = useInboxNotifications();
  const { selectedKey, select } = useInboxSelection();
  const [lane, setLane] = React.useState<InboxLane>("all");
  const [unreadOnly, setUnreadOnly] = React.useState(false);
  const [markingAllRead, setMarkingAllRead] = React.useState(false);

  const items = React.useMemo(
    () => mergeInboxItems(invitations, notifications),
    [invitations, notifications],
  );
  const visible = React.useMemo(
    () => filterInboxItems(items, { lane, unreadOnly, keepKey: selectedKey }),
    [items, lane, unreadOnly, selectedKey],
  );
  const pendingInvitations = invitations.filter((invitation) => invitation.status === "pending").length;
  // The server's exact count, not what happens to be loaded: the badge on the
  // rail reads the same number.
  const unreadTotal = unreadCount + pendingInvitations;
  const unreadByLane = React.useMemo(() => {
    const counts = new Map<InboxLane, number>();
    for (const item of items) {
      if (!isInboxItemUnread(item)) continue;
      const itemLane = inboxItemLane(item);
      counts.set(itemLane, (counts.get(itemLane) ?? 0) + 1);
    }
    return counts;
  }, [items]);
  const localEdition = isLocalEdition();
  const laneOptions = INBOX_LANES.filter(
    (option) => !localEdition || !LOCAL_HIDDEN_LANES.has(option.id),
  ).map((option) => ({
    value: option.id,
    label: t(option.label),
    count:
      option.id === "all"
        ? unreadTotal || undefined
        : unreadByLane.get(option.id) || undefined,
  }));

  const loading = invitationsLoading || notificationsLoading;
  const error = invitationsError ?? notificationsError;
  const refreshAll = React.useCallback(() => {
    void refreshInvitations();
    void refreshNotifications();
  }, [refreshInvitations, refreshNotifications]);

  const markAllRead = React.useCallback(() => {
    if (markingAllRead) return;
    setMarkingAllRead(true);
    void (async () => {
      try {
        const res = await apiFetch("/api/inbox/notifications/read-all", {
          method: "POST",
          cache: "no-store",
        });
        if (!res.ok) {
          console.error("[inbox] mark all notifications read failed", res.status);
          return;
        }
        window.dispatchEvent(new Event("agent-os:inbox-changed"));
      } catch (err) {
        console.error("[inbox] mark all notifications read failed", err);
      } finally {
        setMarkingAllRead(false);
      }
    })();
  }, [apiFetch, markingAllRead]);

  const open = React.useCallback(
    (item: InboxItem) => {
      const target = item.kind === "notification" ? inboxDetailTarget(item.notification) : null;
      select(inboxItemKey(item), {
        groupMessageId: target?.view === "group" ? target.messageId : null,
      });
      // Reading follows a deliberate click/keyboard activation, never the
      // preview selected on arrival, a reload, or Back/Forward navigation.
      if (item.kind === "notification" && !item.notification.readAt) {
        void apiFetch(`/api/inbox/notifications/${encodeURIComponent(item.id)}/read`, {
          method: "POST",
          cache: "no-store",
        })
          .then((res) => {
            if (res.ok) window.dispatchEvent(new Event("agent-os:inbox-changed"));
            else console.error("[inbox] mark notification read failed", res.status);
          })
          .catch((err) => console.error("[inbox] mark notification read failed", err));
      }
    },
    [apiFetch, select],
  );

  const rail = variant === "rail";

  let body: React.ReactNode;
  if (loading && items.length === 0) {
    body = (
      <div className="space-y-1 px-1" aria-busy="true">
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex items-start gap-2 px-2 py-2">
            <Skeleton className="size-7 shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-full" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (error) {
    body = (
      <div className="flex flex-col items-center gap-2 px-3 py-8 text-center">
        <AlertTriangle className="size-5 text-amber-500" />
        <p className="text-xs font-medium">{t("Couldn't load notifications")}</p>
        <p className="text-[11px] text-muted-foreground">{error}</p>
        <Button size="sm" variant="outline" onClick={refreshAll}>
          {t("Try again")}
        </Button>
      </div>
    );
  } else if (visible.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-1.5 px-3 py-8 text-center">
        <CircleCheck className="size-5 text-emerald-500" />
        <p className="text-xs font-medium">
          {items.length === 0
            ? t("No notifications yet")
            : unreadOnly && lane === "all"
              ? t("No unread notifications")
              : t("Nothing matches this filter")}
        </p>
        {items.length === 0 ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            {t(
              localEdition
                ? "When an agent asks you something, answers you or finishes a task, it shows up here."
                : "Invitations, things shared with you, and what your agents ask, answer or finish show up here.",
            )}
          </p>
        ) : null}
      </div>
    );
  } else {
    body = (
      <ul className={cn("space-y-1", rail ? "px-1" : "px-2")}>
        {visible.map((item) => (
          <InboxListRow
            key={inboxItemKey(item)}
            item={item}
            selected={inboxItemKey(item) === selectedKey}
            roomy={!rail}
            onOpen={open}
          />
        ))}
      </ul>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-col text-sm",
        rail ? "gap-2 py-3" : "h-full gap-2 overflow-y-auto py-3",
      )}
    >
      <div className={cn("flex items-center gap-1", rail ? "px-3" : "px-4")}>
        <h2 className="min-w-0 truncate text-sm font-semibold">{t("Notifications")}</h2>
        {unreadTotal > 0 ? (
          <span
            className="shrink-0 rounded-full bg-unread px-1.5 py-px text-[10px] font-semibold tabular-nums text-unread-foreground"
            aria-label={t("{count} unread", { count: unreadTotal })}
          >
            {unreadTotal}
          </span>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center">
          {unreadCount > 0 ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={markingAllRead}
                    aria-label={t("Mark all as read")}
                    onClick={markAllRead}
                  />
                }
              >
                <CheckCheck className="size-3.5" />
              </TooltipTrigger>
              <TooltipContent side="bottom">{t("Mark all as read")}</TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger
              render={
                <Button size="icon-sm" variant="ghost" aria-label={t("Refresh")} onClick={refreshAll} />
              }
            >
              <RefreshCw className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="bottom">{t("Refresh")}</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <div className={cn("flex min-w-0 items-center gap-1", rail ? "px-2" : "px-3")}>
        <ChatRailFilter<InboxLane>
          label={t("Filter notifications")}
          value={lane}
          options={laneOptions}
          onValueChange={setLane}
        />
        <button
          type="button"
          aria-pressed={unreadOnly}
          onClick={() => setUnreadOnly((value) => !value)}
          className={cn(
            "ml-auto inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-md px-2 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            unreadOnly
              ? "bg-foreground/10 text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
        >
          {t("Unread only")}
        </button>
      </div>
      {body}
      {hasMore && !error ? (
        <div className="flex justify-center px-3 pb-1">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? t("Loading…") : t("Load older notifications")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function InboxListRow({
  item,
  selected,
  roomy,
  onOpen,
}: {
  item: InboxItem;
  selected: boolean;
  /** The full-width list on a phone: a little more air than the column's rows. */
  roomy: boolean;
  onOpen: (item: InboxItem) => void;
}) {
  const t = useT();
  const digest = inboxItemDigest(item, t);
  const primary = digest.context?.subject || digest.context?.sender || digest.title;
  const sender = digest.context?.subject ? digest.context.sender : null;
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        aria-label={[digest.title, digest.context?.subject, digest.preview, digest.unread ? t("Unread") : null].filter(Boolean).join(". ")}
        onClick={() => onOpen(item)}
        // Unread rows are white cards on the column's grey; read rows sit flat.
        className={listCardClassName({
          tone: selected ? "filled" : digest.unread ? "card" : "flat",
          className: cn("group/row", roomy ? "py-3" : "py-2.5"),
        })}
      >
        <span className={LIST_CARD_META_CLASS}>
          <span aria-hidden="true" className={cn("shrink-0", digest.attention && "text-amber-700 dark:text-amber-300")}>
            {item.kind === "invitation" ? (
              <Users className="size-3.5" />
            ) : (
              <NotificationSourceIcon kind={item.notification.kind} className="size-3.5" />
            )}
          </span>
          {digest.context ? <span className="min-w-0 truncate">{digest.context.event}</span> : null}
          <span className="ml-auto shrink-0 tabular-nums">{formatChatRelative(item.createdAt)}</span>
          {digest.unread ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-unread" /> : null}
        </span>
        <span className="w-full min-w-0">
          <span className={listCardTitleClassName(digest.unread)} title={primary}>
            {primary}
          </span>
          {sender ? <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={sender}>{sender}</span> : null}
          {digest.preview ? (
            <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {digest.preview}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}
