"use client";

import * as React from "react";
import { ChevronDown, Lock, Plus, Settings2 } from "lucide-react";
import { GroupChatIcon } from "@/components/icons/emblems";
import { isLocalEdition } from "@/lib/local-edition";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { buildFeedGroupUrl, parseShellPath, updateShellUrl } from "@/components/shell/navigation";
import { matchesHqSearch, matchesHqSearchOnlyByHandle } from "@/components/shell/hq-search";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useFeedChannels } from "./feed-hooks";
import { ChannelSettingsDialog, NewChannelDialog } from "./group-dialogs";
import { useFeedLocation } from "./feed-location";

const INITIAL_GROUP_LIMIT = 10;

export function FeedNavigation({
  onNavigate,
  mobile = false,
  searchQuery = "",
  variant = "section",
  showFirstGroupAction = false,
  onUnreadChange,
}: {
  onNavigate?: () => void;
  mobile?: boolean;
  searchQuery?: string;
  /** A tab already labels the list, so only show its New group action. */
  variant?: "section" | "tab";
  showFirstGroupAction?: boolean;
  onUnreadChange?: (unread: boolean) => void;
}) {
  const t = useT();
  const slug = useWorkspaceSlug();
  const base = buildFeedGroupUrl(slug);
  const { channels, error, refresh, loading } = useFeedChannels();
  const [expanded, setExpanded] = React.useState(true);
  const [showAllGroups, setShowAllGroups] = React.useState(false);
  const groupListId = React.useId();
  const searching = searchQuery.trim().length > 0;
  const showGroups = variant === "tab" || expanded || searching;
  const matchingChannels = channels.filter(
    (channel) => !channel.archived_at && matchesHqSearch(searchQuery, channel.name, channel.slug),
  );
  const [creating, setCreating] = React.useState(false);
  // The group whose settings the row's hover action opened. It stays named
  // after closing so the dialog can finish its exit.
  const [settings, setSettings] = React.useState<{ id: string; open: boolean } | null>(null);
  const settingsChannel = settings ? channels.find((channel) => channel.id === settings.id) : undefined;
  const firstGroup = showFirstGroupAction && !searching && !loading && !error && matchingChannels.length === 0;
  const actionLabel = t(firstGroup ? "Create group" : "New group");
  const { pathname, params } = useFeedLocation();
  const route = parseShellPath(pathname, slug);
  const isFeed = route.moduleId === "chat" && route.itemLabel === "feed";
  const view = params.get("view");
  const selected =
    isFeed && !view
      ? (route.feedChannelId ??
        channels.find((c) => c.is_default)?.id)
      : null;
  const visibleChannels =
    searching || showAllGroups
      ? matchingChannels
      : matchingChannels.slice(0, INITIAL_GROUP_LIMIT);
  // Keep a deep-linked or newly created group visible within the ten-row limit.
  const selectedChannel = matchingChannels.find((channel) => channel.id === selected);
  if (selectedChannel && !visibleChannels.includes(selectedChannel)) {
    visibleChannels[INITIAL_GROUP_LIMIT - 1] = selectedChannel;
  }
  const hiddenCount = matchingChannels.length - visibleChannels.length;
  const hiddenUnread = hiddenCount > 0 && matchingChannels.some(
    (channel) => channel.has_unread && channel.notification_mode !== "mute" && !visibleChannels.includes(channel),
  );
  const unread = channels.some(
    (c) => c.has_unread && c.notification_mode !== "mute",
  );
  React.useEffect(() => {
    onUnreadChange?.(unread);
  }, [unread, onUnreadChange]);
  const go = (href: string) => {
    updateShellUrl(href);
    onNavigate?.();
  };
  const row =
    "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <div className={cn("space-y-1", mobile && "p-4")}>
      {mobile && (
        <div className="mb-5">
          <h1 className="text-xl font-semibold">{t("Groups")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              isLocalEdition()
                ? "A place for you and your agents to talk."
                : "A place for your team and agents to talk.",
            )}
          </p>
        </div>
      )}
      <div className={firstGroup ? "flex flex-col items-start gap-2 px-2 py-3" : "flex items-center"}>
        {firstGroup && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("Talk with several agents in one chat.")}
          </p>
        )}
        {variant === "section" && (
          <button
            type="button"
            aria-expanded={showGroups}
            aria-controls={groupListId}
            disabled={searching}
            onClick={() => setExpanded(!expanded)}
            className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-xs font-medium tracking-wide text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <ChevronDown
              className={cn(
                "size-3.5 transition-transform",
                !showGroups && "-rotate-90",
              )}
            />
            {t("Groups")}
            {!showGroups && unread && (
              <span
                className="ml-auto size-2 rounded-full bg-unread"
                aria-label={t("Unread messages")}
              />
            )}
          </button>
        )}
        <button
          type="button"
          aria-label={actionLabel}
          title={firstGroup ? undefined : actionLabel}
          onClick={() => setCreating(true)}
          className={cn(
            firstGroup
              ? "inline-flex min-h-7 items-center gap-1 rounded-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              : "flex items-center gap-2 rounded-md p-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
            variant === "tab" && "text-xs",
            variant === "tab" && !firstGroup && "h-8 w-full px-2",
          )}
        >
          <Plus aria-hidden="true" className={firstGroup ? "order-last size-3.5" : "size-4"} />
          {variant === "tab" && actionLabel}
        </button>
      </div>
      {showGroups && (
        <nav id={groupListId} aria-label={t("Groups")} className="space-y-1">
          {loading && (
            <div className="space-y-2 px-2 py-2">
              <div className="h-6 animate-pulse rounded bg-muted" />
              <div className="h-6 w-2/3 animate-pulse rounded bg-muted" />
            </div>
          )}
          {error && (
            <button className={cn(row, "text-destructive")} onClick={refresh}>
              {t("Could not load groups. Retry")}
            </button>
          )}
          {searching && !loading && !error && visibleChannels.length === 0 && (
            <p role="status" className="px-2 py-2 text-xs text-muted-foreground">
              {t("No matching groups")}
            </p>
          )}
          {visibleChannels.map((channel) => (
            // The row and its settings action are siblings: a button inside
            // the row's <a> is invalid and swallows the click (the agent
            // rows do the same, shell-sidebar.tsx).
            <div key={channel.id} className="group/feed-row relative">
              <a
                href={`${base}/${channel.id}`}
                aria-current={selected === channel.id ? "page" : undefined}
                title={
                  channel.purpose
                    ? `${channel.name} — ${channel.purpose}`
                    : channel.name
                }
                onClick={(event) => {
                  event.preventDefault();
                  go(`${base}/${channel.id}`);
                }}
                className={cn(
                  row,
                  // Room for the settings action: always on a phone, where it
                  // is always shown, and while it is shown on a desktop.
                  "pr-8 md:pr-2 md:group-focus-within/feed-row:pr-8 md:group-hover/feed-row:pr-8",
                  selected === channel.id
                    ? "bg-primary/10 font-semibold text-foreground"
                    : "text-muted-foreground group-hover/feed-row:bg-sidebar-accent",
                  channel.has_unread && "font-semibold text-foreground",
                  channel.notification_mode === "mute" && "opacity-65",
                )}
              >
                {channel.visibility === "members" && !isLocalEdition() ? (
                  <Lock className="size-4 shrink-0" />
                ) : (
                  <GroupChatIcon className="size-4 shrink-0" />
                )}
                {matchesHqSearchOnlyByHandle(searchQuery, channel.name, channel.slug) ? (
                  <span className="flex min-w-0 flex-1 flex-col leading-tight">
                    <span className="truncate">{channel.name}</span>
                    <span className="truncate text-[11px] font-normal text-muted-foreground">
                      #{channel.slug}
                    </span>
                  </span>
                ) : (
                  <span className="min-w-0 flex-1 truncate">{channel.name}</span>
                )}
                {channel.has_unread && (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-unread"
                    aria-label={t("Unread messages")}
                  />
                )}
              </a>
              {/* The low-frequency gesture, as on an agent's row: clicking
                  the row opens the group, so its settings sit behind a hover
                  action instead of a trip to the group's header. */}
              <button
                type="button"
                title={t("Group settings")}
                aria-label={t("Group settings")}
                onClick={() => setSettings({ id: channel.id, open: true })}
                className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-background/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring md:opacity-0 md:group-focus-within/feed-row:opacity-100 md:group-hover/feed-row:opacity-100"
              >
                <Settings2 aria-hidden="true" className="size-4" />
              </button>
            </div>
          ))}
          {!searching && matchingChannels.length > INITIAL_GROUP_LIMIT && (
            <button
              type="button"
              aria-expanded={showAllGroups}
              aria-controls={groupListId}
              onClick={() => setShowAllGroups((value) => !value)}
              className={cn(row, "text-muted-foreground")}
            >
              <ChevronDown
                className={cn("size-4 shrink-0 transition-transform", showAllGroups && "rotate-180")}
              />
              <span className="min-w-0 flex-1 truncate">
                {showAllGroups ? t("Show less") : t("Show more")}
              </span>
              {hiddenCount > 0 && (
                <span className="text-xs tabular-nums">{hiddenCount}</span>
              )}
              {hiddenUnread && (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-unread"
                  aria-label={t("Unread messages")}
                />
              )}
            </button>
          )}
        </nav>
      )}
      <NewChannelDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(id) => go(`${base}/${id}`)}
      />
      {settings && settingsChannel && (
        <ChannelSettingsDialog
          key={settingsChannel.id}
          channel={settingsChannel}
          open={settings.open}
          onOpenChange={(open) => setSettings({ id: settingsChannel.id, open })}
          onGone={() => {
            // Archived, deleted or left. Only the group on screen needs
            // somewhere else to go; another group just leaves the list.
            if (settingsChannel.id !== selected) return;
            const fallback = channels.find(
              (channel) => channel.id !== settingsChannel.id && !channel.archived_at,
            );
            go(fallback ? `${base}/${fallback.id}` : base);
          }}
        />
      )}
    </div>
  );
}
