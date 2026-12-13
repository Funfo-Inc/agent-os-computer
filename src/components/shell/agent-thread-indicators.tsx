"use client";

import { Popover } from "@base-ui/react/popover";
import { useQuery } from "@tanstack/react-query";
import { Activity, Mail } from "lucide-react";
import { useMemo, useState } from "react";
import { threadListDateFormatter } from "@/components/chat/chat-relative-time";
import { useChatConversations } from "@/components/chat/context";
import { useLocalToday } from "@/components/chat/use-local-today";
import { WaitingIcon } from "@/components/icons/emblems";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { THREAD_SUMMARY_BATCH, type ThreadSummary } from "@/lib/chat/thread-summary";
import { useLocale, useT } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";
import type { AgentThreadGroups, ThreadCategory } from "./agent-thread-counts";

const indicators = [
  { key: "background", label: "Background work", Icon: WaitingIcon,
    one: "1 chat with background work", many: "{count} chats with background work",
    tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300" },
  { key: "active", label: "In progress", Icon: Activity, one: "1 active chat", many: "{count} active chats",
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  { key: "unread", label: "Unread", Icon: Mail, one: "1 unread chat", many: "{count} unread chats",
    tone: "bg-unread/20 text-amber-800 dark:text-amber-200" },
] as const;

type Props = {
  groups: AgentThreadGroups;
  agentSlug: string;
  desktop: boolean;
  onSelect: (threadId: string, agentSlug: string) => void;
};

export function AgentThreadIndicators({ groups, agentSlug, desktop, onSelect }: Props) {
  const t = useT();
  const [open, setOpen] = useState<{ category: ThreadCategory; trigger: Element } | null>(null);
  return (
    <div className="-mt-1 flex min-w-0 flex-wrap items-center gap-0.5 pb-1 pl-9">
      {indicators.map(({ key, label, Icon, one, many, tone }) => {
        const count = groups[key].size;
        const expanded = open?.category === key;
        if (!count && !expanded) return null;
        const caption = t(count === 1 ? one : many, { count });
        return (
          <Popover.Root key={key} open={expanded} onOpenChange={(next, event) => {
            if (next && event.trigger) setOpen({ category: key, trigger: event.trigger });
            else if (!next) setOpen(current => current?.category === key ? null : current);
          }}>
            <Tooltip disabled={expanded}>
              <TooltipTrigger delay={350} render={
                <Popover.Trigger aria-label={caption} className={cn("inline-flex min-h-6 min-w-7 items-center justify-center rounded-md hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11", !count && "invisible")}>
                  <span className={cn("inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[10px] leading-4 font-medium tabular-nums", tone)}>
                    <Icon aria-hidden="true" className="size-3 shrink-0" />{count > 99 ? "99+" : count}
                  </span>
                </Popover.Trigger>
              } />
              <TooltipContent>{caption}</TooltipContent>
            </Tooltip>
            {expanded && (
              <Popover.Portal container={open.trigger.closest<HTMLElement>('[role="dialog"]') ?? undefined}>
                <Popover.Positioner anchor={desktop ? open.trigger.closest("li") : open.trigger}
                  positionMethod="fixed" side={desktop ? "right" : "bottom"} sideOffset={8} align="start" collisionPadding={8} className="z-50">
                  <Popover.Popup initialFocus={true} className="max-h-[min(22rem,var(--available-height))] w-[min(19rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg outline-none">
                    <div className="border-b px-2.5 pt-1.5 pb-2">
                      <Popover.Title className="text-sm font-semibold">{t(label)} ({count})</Popover.Title>
                    </div>
                    <ThreadList category={key} agentSlug={agentSlug} groups={groups} onSelect={id => {
                      setOpen(null);
                      onSelect(id, agentSlug);
                    }} />
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            )}
          </Popover.Root>
        );
      })}
    </div>
  );
}

function ThreadList({ category, agentSlug, groups, onSelect }: {
  category: ThreadCategory;
  agentSlug: string;
  groups: AgentThreadGroups;
  onSelect: (id: string) => void;
}) {
  const { t, locale } = useLocale();
  const today = useLocalToday();
  const formatDate = useMemo(() => threadListDateFormatter(locale, today, t), [locale, today, t]);
  const { conversations } = useChatConversations();
  const workspace = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const ids = groups[category];
  // A newly started local stream may precede the session insert. Only
  // locally created drafts qualify for this exception to the metadata lookup.
  const drafts = conversations.filter(c => ids.has(c.id) && c.persisted === false && c.isOwner === true &&
    (c.threadAgentSlug ?? c.runtimeAgentSlug) === agentSlug && !c.fromDeepLink && !c.accessDenied && !c.historyReader && !c.channelPlatform);
  const draftIds = new Set(drafts.map(c => c.id));
  const remoteIds = [...ids].filter(id => !draftIds.has(id)).sort();
  const query = useQuery({
    queryKey: chatKeys.threadSummaries(workspace, agentSlug, remoteIds),
    enabled: Boolean(workspace) && remoteIds.length > 0,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 10_000,
    queryFn: async ({ signal }) => {
      const requests = [];
      for (let i = 0; i < remoteIds.length; i += THREAD_SUMMARY_BATCH) {
        const params = new URLSearchParams({ agent: agentSlug, ids: remoteIds.slice(i, i + THREAD_SUMMARY_BATCH).join(",") });
        requests.push(fetchJson<{ threads: ThreadSummary[] }>(`/api/chat/sessions/summaries?${params}`, { signal }));
      }
      return (await Promise.all(requests)).flatMap(batch => batch.threads);
    },
  });
  if (query.isError) return (
    <div className="p-2 text-sm" role="status">{t("Could not load chats.")}{" "}
      <button className="underline" onClick={() => void query.refetch()}>{t("Try again")}</button>
    </div>
  );
  if (query.isLoading) return <p className="p-2 text-sm text-muted-foreground" role="status">{t("Loading…")}</p>;
  const rows = [...(query.data ?? []), ...drafts.map(c => ({ id: c.id, title: c.title, activityAt: c.lastMessageAt ?? c.createdAt ?? null }))];
  rows.sort((a, b) => (Date.parse(b.activityAt ?? "") || 0) - (Date.parse(a.activityAt ?? "") || 0) || a.id.localeCompare(b.id));
  if (!rows.length) return <p className="p-2 text-sm text-muted-foreground" role="status">{t("No matching chats.")}</p>;
  return (
    <ul className="pt-1">
      {rows.map(row => {
        const time = formatDate(row.activityAt);
        return (
          <li key={row.id}>
            <button type="button" onClick={() => onSelect(row.id)} className="flex min-h-11 w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
              <span className="min-w-0 flex-1 wrap-anywhere">{row.title?.trim() || t("New chat")}</span>
              {indicators.filter(s => s.key !== category && groups[s.key].has(row.id)).map(({ key, Icon, label, tone }) => (
                <span key={key} role="img" aria-label={t(label)} title={t(label)} className={cn("shrink-0 rounded p-0.5", tone)}>
                  <Icon aria-hidden="true" className="size-3" />
                </span>
              ))}
              {time && <time dateTime={time.iso} title={time.fullLabel} className="shrink-0 text-xs tabular-nums text-muted-foreground">{time.label}</time>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
