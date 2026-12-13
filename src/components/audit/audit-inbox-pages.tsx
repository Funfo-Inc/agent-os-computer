"use client";

import { SettingsPage, SettingsRefreshButton } from "@/components/settings/settings-page";

import { usePathname, useSearchParams } from "next/navigation";
import { AlertTriangle, AtSign, Check, ChevronRight, CircleCheck, Download, ExternalLink, FolderOpen, HardDrive, Loader2, MessageSquare, MessageSquareText, MessagesSquare, Moon, Plug, RefreshCw, ScrollText, Search, ShieldAlert, Users, X } from "lucide-react";
import { AgentIcon, ToolsIcon } from "@/components/icons/emblems";
import * as React from "react";
import { createPortal } from "react-dom";

import { mergeAgentRunCounts, totalAgentRuns } from "@/lib/usage/agent-run-usage";
import { useChatConversations } from "@/components/chat/context";
import { formatChatRelative, useAuditArchiveRange, useAuditArchiveTraceDetail, useAuditArchiveTraces, useAuditTraceDetail, useAuditTraces, useInboxNotifications, useInboxObservability, usePendingApprovals, useWorkspaceInvitations } from "@/components/chat/hooks";
import { chatOriginIcon, chatOriginTone, inboxPriorityTone, inboxSubtitle, inboxTitleMap, isSharedWithMeConversation, makeAuditTracePlaceholder, matchesInboxSubview, parseAuditPage, parseAuditTraceParam, parseAuditTraceStatus } from "@/components/audit/audit-formatters";
import { AuditDateRangePicker } from "@/components/audit/audit-date-range-picker";
import { AuditTraceStatusDropdown, InboxMetricsRangeDropdown, InboxMetricsRangeTabs, parseInboxMetricsRange } from "@/components/audit/audit-observability";
import { AuditPagination } from "@/components/audit/audit-pagination";
import { useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import { InboxMentions, useMentionedTickets } from "@/components/audit/inbox-mentions";
import { InboxSharedPage, SharedAgentRow, SharedThreadRow, useMemberDirectory, useSharedAgents, useSharedFolders } from "@/components/audit/inbox-shared";
import { PendingApprovalsInbox } from "@/components/audit/pending-approvals-inbox";
import { AuditUsageTrends } from "@/components/audit/audit-usage-trends";
import { WorkspaceUsageSettings } from "@/components/settings/usage";
import { AuditTraceExportDialog } from "@/components/audit/audit-trace-export";
import { AuditTraceDetailsDialog, AuditTracesTable } from "@/components/audit/audit-trace-tables";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { WorkspacePage } from "@/components/shell/page-layout";
import type { AuditTraceRow, AuditTraceStatusFilter, ChatConversation, InboxMetricsRange, InboxNotification, InboxSubview, PendingWorkspaceInvitation } from "@/components/shell/types";
import type { CatalogTool, RuntimeMcpClient, SharedSkillEntry, ToolSourcesResponse, WorkspaceSkillMetaEntry } from "@/components/agents/types";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const DAY_PARAM_RE = /^\d{4}-\d{2}-\d{2}$/;

/** How far back each Live range option reaches, for the retention comparison. */
const RANGE_DAYS: Record<InboxMetricsRange, number> = { "1h": 1 / 24, "24h": 1, "7d": 7, "30d": 30 };

function parseDayParam(input: string | null): string | null {
  return input && DAY_PARAM_RE.test(input) ? input : null;
}

/** `day` shifted by `delta` days (UTC), clamped to [min, max] when given. */
function shiftDay(day: string, delta: number, min?: string | null, max?: string | null): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  let next = d.toISOString().slice(0, 10);
  if (min && next < min) next = min;
  if (max && next > max) next = max;
  return next;
}

export function AuditTracesPage() {
  const t = useT();
  const pathname = usePathname() ?? "/audit";
  const searchParams = useSearchParams();
  const urlRange = parseInboxMetricsRange(searchParams?.get("range"));
  const urlStatus = parseAuditTraceStatus(searchParams?.get("status"));
  const urlPage = parseAuditPage(searchParams?.get("page"));
  const urlTraceId = parseAuditTraceParam(searchParams?.get("trace"));
  const archiveMode = searchParams?.get("source") === "archive";
  const urlFrom = parseDayParam(searchParams?.get("from") ?? null);
  const urlTo = parseDayParam(searchParams?.get("to") ?? null);
  const [range, setRange] = React.useState<InboxMetricsRange>(urlRange);
  const [status, setStatus] = React.useState<AuditTraceStatusFilter>(urlStatus);
  const [page, setPage] = React.useState(urlPage);
  const [exportOpen, setExportOpen] = React.useState(false);

  // The archive's manifest bounds (Supabase-only — cheap in both modes; also
  // decides whether the Archive toggle has anything to offer).
  const archiveRange = useAuditArchiveRange();
  // Default window: the newest archived week. Explicit from/to params win.
  const fromDay =
    urlFrom ??
    (archiveRange.data?.maxDay
      ? shiftDay(archiveRange.data.maxDay, -6, archiveRange.data.minDay, null)
      : null);
  const toDay = urlTo ?? archiveRange.data?.maxDay ?? null;
  // The picker reaches today: days after the newest archived one are served
  // from the live store by the same route, stitched onto the archived ones.
  const latestPickableDay = React.useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }, []);

  const live = useAuditTraces(range, page, status, { enabled: !archiveMode });
  const archived = useAuditArchiveTraces(
    archiveMode ? fromDay : null,
    archiveMode ? toDay : null,
    page,
    status,
  );
  const data = archiveMode ? archived.data : live.data;
  const loading = archiveMode ? archived.loading : live.loading;
  const error = archiveMode ? archived.error : live.error;
  const refresh = archiveMode ? archived.refresh : live.refresh;
  // Traces live on the runtime, so a scaled-to-zero one has nothing to serve.
  // Prefer the fetch's own verdict (immediate, and about this very request) and
  // fall back to the shared sleep poll, which can lag by up to its interval.
  // Archive mode has no asleep state: opening it is an explicit request and
  // the archive query wakes the box on purpose.
  const { sleeping } = useRuntimeSleeping();
  const runtimeAsleep = !archiveMode && (live.asleep || sleeping);
  // The Live lane reads the hot store, which only keeps the workspace's
  // retention window — so "Last 30 days" on a 7-day workspace quietly returns
  // 7. Say so rather than letting the gap read as "the agent was idle".
  // Phrased as "about", and the option stays selectable, because the sweep
  // skips sleeping workspaces: a hot store often holds days beyond its
  // nominal window, and blocking the range would hide them.
  const retentionDays = archiveRange.data?.retentionDays ?? null;
  const rangeExceedsRetention =
    !archiveMode && retentionDays !== null && RANGE_DAYS[range] > retentionDays;
  const selectedTrace = React.useMemo(() => {
    if (!urlTraceId) return null;
    return (
      data?.traces.find((trace) => trace.traceId === urlTraceId) ??
      makeAuditTracePlaceholder(urlTraceId)
    );
  }, [data?.traces, urlTraceId]);
  const liveDetail = useAuditTraceDetail(archiveMode ? null : urlTraceId);
  const archivedDetail = useAuditArchiveTraceDetail(
    archiveMode ? urlTraceId : null,
    fromDay,
    toDay,
  );
  const traceDetail = archiveMode ? archivedDetail : liveDetail;

  React.useEffect(() => {
    setRange(urlRange);
  }, [urlRange]);

  React.useEffect(() => {
    setStatus(urlStatus);
  }, [urlStatus]);

  React.useEffect(() => {
    setPage(urlPage);
  }, [urlPage]);

  const updateUrl = React.useCallback(
    (next: {
      range?: InboxMetricsRange;
      status?: AuditTraceStatusFilter;
      page?: number;
      source?: "live" | "archive";
      from?: string | null;
      to?: string | null;
    }) => {
      const nextRange = next.range ?? range;
      const nextStatus = next.status ?? status;
      const nextPage = next.page ?? page;
      const nextSource = next.source ?? (archiveMode ? "archive" : "live");
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      params.set("range", nextRange);
      if (nextStatus !== "all") params.set("status", nextStatus);
      else params.delete("status");
      if (nextPage > 0) params.set("page", String(nextPage));
      else params.delete("page");
      if (nextSource === "archive") params.set("source", "archive");
      else params.delete("source");
      const nextFrom = next.from === undefined ? urlFrom : next.from;
      const nextTo = next.to === undefined ? urlTo : next.to;
      if (nextSource === "archive" && nextFrom) params.set("from", nextFrom);
      else params.delete("from");
      if (nextSource === "archive" && nextTo) params.set("to", nextTo);
      else params.delete("to");
      const query = params.toString();
      updateShellUrl(query ? `${pathname}?${query}` : pathname);
    },
    [archiveMode, page, pathname, range, searchParams, status, urlFrom, urlTo],
  );

  const onSourceChange = React.useCallback(
    (nextSource: "live" | "archive") => {
      setPage(0);
      updateUrl({ source: nextSource, page: 0, from: null, to: null });
    },
    [updateUrl],
  );

  const onWindowChange = React.useCallback(
    (from: string, to: string) => {
      if (!DAY_PARAM_RE.test(from) || !DAY_PARAM_RE.test(to)) return;
      setPage(0);
      updateUrl({ page: 0, from, to });
    },
    [updateUrl],
  );

  const onRangeChange = React.useCallback(
    (nextRange: InboxMetricsRange) => {
      setRange(nextRange);
      setPage(0);
      updateUrl({ range: nextRange, page: 0 });
    },
    [updateUrl],
  );

  const onStatusChange = React.useCallback(
    (nextStatus: AuditTraceStatusFilter) => {
      setStatus(nextStatus);
      setPage(0);
      updateUrl({ status: nextStatus, page: 0 });
    },
    [updateUrl],
  );

  const onPageChange = React.useCallback(
    (nextPage: number) => {
      const safePage = Math.max(0, nextPage);
      setPage(safePage);
      updateUrl({ page: safePage });
    },
    [updateUrl],
  );

  const onSelectTrace = React.useCallback(
    (trace: AuditTraceRow) => {
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      params.set("trace", trace.traceId);
      const query = params.toString();
      updateShellUrl(query ? `${pathname}?${query}` : pathname);
    },
    [pathname, searchParams],
  );

  const onCloseTrace = React.useCallback(() => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.delete("trace");
    const query = params.toString();
    updateShellUrl(query ? `${pathname}?${query}` : pathname);
  }, [pathname, searchParams]);

  return (
    <>
      <WorkspacePage
        title="Traces"
        subtitle="Agent computer trace history from observability."
        action={
          <>
            {/* The Archive toggle appears only once something has been
                archived — before that it would be a tab with nothing behind
                it. */}
            {archiveRange.data?.maxDay ? (
              <div className="flex items-center rounded-lg border p-0.5">
                <Button
                  size="sm"
                  variant={archiveMode ? "ghost" : "secondary"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => onSourceChange("live")}
                >
                  {t("Live")}
                </Button>
                <Button
                  size="sm"
                  variant={archiveMode ? "secondary" : "ghost"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => onSourceChange("archive")}
                >
                  {t("Archive")}
                </Button>
              </div>
            ) : null}
            <AuditTraceStatusDropdown active={status} onChange={onStatusChange} />
            {/* Export spans both stores, so it sits outside the Live/Archive
                toggle rather than inside either lane. */}
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setExportOpen(true)}
            >
              <Download className="size-3.5" />
              {t("Export")}
            </Button>
            {archiveMode ? (
              <AuditDateRangePicker
                from={fromDay}
                to={toDay}
                minDay={archiveRange.data?.minDay ?? null}
                maxDay={latestPickableDay}
                onChange={onWindowChange}
              />
            ) : (
              <InboxMetricsRangeDropdown active={range} onChange={onRangeChange} />
            )}
          </>
        }
      >
        <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <div className="flex items-center gap-2">
              <ScrollText className="size-4 text-muted-foreground" />
              <p className="text-sm font-semibold">{t("Traces")}</p>
            </div>
            <p className="text-xs text-muted-foreground">
              {runtimeAsleep
                ? t("Agent computer asleep")
                : loading
                  ? t("Loading...")
                  : data
                    ? t("{n} total", { n: data.total })
                    : t("Agent computer traces")}
            </p>
          </div>
          {/* Sits above the table, not in the header line, because it explains
              the rows below it — a short list under a 30-day filter otherwise
              reads as an idle agent rather than a trimmed store. */}
          {rangeExceedsRetention && !runtimeAsleep ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
              <span>
                {t(
                  "Live traces go back about {n} days on this agent computer. Older runs live in the Archive.",
                  { n: retentionDays },
                )}
              </span>
              {archiveRange.data?.maxDay ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => onSourceChange("archive")}
                >
                  {t("Open Archive")}
                </Button>
              ) : null}
            </div>
          ) : null}
          {/* Only when there is nothing to show: a runtime that sleeps mid-session
              (or on the refetch after a window refocus) shouldn't replace traces
              you already loaded with a wake prompt — they stay readable, and the
              header above says the runtime is asleep. */}
          {runtimeAsleep && !data ? (
            <div className="px-4 py-6">
              <RuntimeAsleepNotice
                description={t(
                  "Trace history lives on this agent computer, which auto-sleeps after 30 minutes of inactivity. Wake it to view traces — this takes about a minute.",
                )}
              />
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <AlertTriangle className="size-6 text-amber-500" />
              <div>
                <p className="text-sm font-medium">{t("Couldn't load traces")}</p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">{error}</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => void refresh()}>
                {t("Try again")}
              </Button>
            </div>
          ) : (
            <>
              <AuditTracesTable
                traces={data?.traces ?? []}
                loading={loading}
                onSelectTrace={onSelectTrace}
              />
              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
                <span>{data?.total ? t("{n} traces", { n: data.total }) : null}</span>
                <AuditPagination
                  page={page}
                  pageCount={
                    data?.pageCount ??
                    (data && typeof data.perPage === "number" && data.perPage > 0
                      ? Math.ceil(data.total / data.perPage)
                      : page + (data?.hasMore ? 2 : 1))
                  }
                  disabled={loading}
                  onPageChange={onPageChange}
                />
              </div>
            </>
          )}
        </section>
      </WorkspacePage>
      <AuditTraceDetailsDialog
        trace={selectedTrace}
        detail={traceDetail.data}
        loading={traceDetail.loading}
        error={traceDetail.error}
        onClose={onCloseTrace}
      />
      <AuditTraceExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        defaultStatus={status}
      />
    </>
  );
}

/**
 * Every Inbox page but Notifications. That one is two panes (the list in the
 * left column, the picked notification opened in the wide area) and the shell
 * mounts it itself (`InboxNotificationsPage`): it carries the chat, group and
 * task views, which this file's other importers must not pull in.
 */
export function InboxPage({
  subview,
  onOpenConversation,
}: {
  subview: Exclude<InboxSubview, "notifications">;
  onOpenConversation: (conversationId: string) => void;
}) {
  const t = useT();
  const { conversations } = useChatConversations();
  const filtered = React.useMemo(
    () =>
      conversations.filter((conversation) =>
        matchesInboxSubview(conversation, subview),
      ),
    [subview, conversations],
  );

  if (subview === "overview") {
    return <InboxOverview onOpenConversation={onOpenConversation} />;
  }

  if (subview === "mentions") {
    return <InboxMentions />;
  }

  if (subview === "shared") {
    return <InboxSharedPage onOpenConversation={onOpenConversation} />;
  }

  return (
    <WorkspacePage
      title={inboxTitleMap[subview]}
      subtitle={inboxSubtitle(subview)}
      action={
        subview === "waiting" ? null : (
          <Button size="sm" variant="outline" className="gap-1.5">
            <CircleCheck className="size-3.5" /> {t("Mark all done")}
          </Button>
        )
      }
    >
      <section className="overflow-hidden rounded-lg border bg-card">
        {subview === "waiting" ? (
          <PendingApprovalsInbox onOpenConversation={onOpenConversation} />
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-3 py-16 text-center">
            <CircleCheck className="size-6 text-emerald-500" />
            <p className="text-sm font-medium">{t("You're all caught up")}</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              {t("Nothing in {section} right now.", {
                section: t(inboxTitleMap[subview]).toLowerCase(),
              })}{" "}
              {t("Agents will surface items here the moment they need your attention.")}
            </p>
          </div>
        ) : (
          <ul className="divide-y">
            {filtered.map((conversation) => (
              <InboxActionRow
                key={conversation.id}
                conversation={conversation}
                onOpen={() => onOpenConversation(conversation.id)}
              />
            ))}
          </ul>
        )}
      </section>
    </WorkspacePage>
  );
}

export function AuditOverviewPage() {
  const t = useT();
  const pathname = usePathname() ?? "/audit/overview";
  const searchParams = useSearchParams();
  const urlRange = parseInboxMetricsRange(searchParams?.get("range"));
  const [metricsRange, setMetricsRange] = React.useState<InboxMetricsRange>(urlRange);
  const observability = useInboxObservability(metricsRange);

  React.useEffect(() => {
    setMetricsRange(urlRange);
  }, [urlRange]);

  // One refresh button drives both sections: refetch observability and bump the
  // token so the Usage section re-fetches too.
  const [usageRefreshToken, setUsageRefreshToken] = React.useState(0);
  const refreshAll = React.useCallback(() => {
    setUsageRefreshToken((n) => n + 1);
    void observability.refresh();
  }, [observability]);

  const setRangeAndUrl = React.useCallback(
    (nextRange: InboxMetricsRange) => {
      setMetricsRange(nextRange);
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      params.set("range", nextRange);
      const query = params.toString();
      updateShellUrl(query ? `${pathname}?${query}` : pathname);
    },
    [pathname, searchParams],
  );

  const runsByAgent = React.useMemo(() => mergeAgentRunCounts(
    observability.data?.traceVolume.agents ?? [],
    observability.data?.backgroundRuns.agents ?? [],
  ), [observability.data]);

  return (
    <WorkspacePage
      title="Overview"
      subtitle="Token usage and agent activity"
      action={
        <>
          <InboxMetricsRangeTabs active={metricsRange} onChange={setRangeAndUrl} />
          <Button
            size="sm"
            variant="outline"
            onClick={refreshAll}
            disabled={observability.loading}
            className="gap-1.5"
          >
            <RefreshCw className={cn("size-3.5", observability.loading && "animate-spin")} />
            {t("Refresh")}
          </Button>
        </>
      }
    >
      {/* A dead observability lane must say so — silently rendering the Usage
          table with an empty Runs column read as "no runs, no errors" during
          the 2026-08-03 traces-crash incident. */}
      {observability.error ? (
        <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
          <span className="font-medium text-rose-700 dark:text-rose-300">
            {t("Couldn't load run metrics:")}
          </span>{" "}
          <span className="text-muted-foreground">{observability.error}</span>
        </div>
      ) : null}
      <AuditUsageTrends range={metricsRange} refreshToken={usageRefreshToken} observability={observability.error ? null : observability.data}>
        <WorkspaceUsageSettings
          range={metricsRange}
          refreshToken={usageRefreshToken}
          runs={
            observability.data
              ? {
                  // Summed the way the rows are, so the total never reads lower
                  // than an agent below it. Images without per-agent trace counts
                  // fall back to the larger of the two lane totals.
                  total: observability.data.traceVolume.byAgentAvailable
                    ? totalAgentRuns(
                        observability.data.traceVolume.agents,
                        observability.data.backgroundRuns.agents,
                      )
                    : Math.max(
                        observability.data.summary.totalAgentRuns.value,
                        observability.data.backgroundRuns.total,
                      ),
                  runtime: observability.data.summary.runtimeRuns,
                }
              : null
          }
          runsByAgent={runsByAgent}
          agentRunsAvailable={observability.data?.traceVolume.byAgentAvailable ?? true}
        />
      </AuditUsageTrends>
    </WorkspacePage>
  );
}

function InboxOverview({
  onOpenConversation,
}: {
  onOpenConversation: (conversationId: string) => void;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { conversations } = useChatConversations();
  const {
    notifications,
    loading: notificationsLoading,
    error: notificationsError,
  } = useInboxNotifications();
  const { invitations } = useWorkspaceInvitations();
  // Share the same query key the Approvals inbox uses ("pending" tab, page
  // 0, default page size). Navigating to `inbox:Waiting on you` is then a
  // cache hit and the count stays in sync with the inbox list.
  const {
    counts: approvalCounts,
    loading: approvalsLoading,
    error: approvalsError,
  } = usePendingApprovals("pending", 0, 50);
  const pendingApprovalsCount = approvalCounts?.pending ?? 0;
  const {
    tickets: mentionedTickets,
    loading: mentionsLoading,
    error: mentionsError,
  } = useMentionedTickets();
  const mentionedTaskCount = mentionedTickets.length;
  const inboxItems = React.useMemo(
    () =>
      conversations.filter(
        (conversation) =>
          conversation.needsApproval || conversation.unread || conversation.mention,
      ),
    [conversations],
  );
  const sharedThreads = React.useMemo(
    () => conversations.filter(isSharedWithMeConversation),
    [conversations],
  );
  const {
    agents: sharedAgents,
    introduced,
    allAgents,
    refresh: refreshAgents,
  } = useSharedAgents();
  const { folders: sharedFolders } = useSharedFolders();
  const { members } = useMemberDirectory();
  const sharedCount =
    introduced.length + sharedThreads.length + sharedAgents.length + sharedFolders.length;
  const unreadNotificationCount = React.useMemo(
    () => notifications.filter((notification) => !notification.readAt).length,
    [notifications],
  );
  const openNotifications = React.useCallback(() => {
    updateShellUrl(buildModuleUrl(workspaceSlug, "inbox", "Notifications"));
  }, [workspaceSlug]);
  const openApprovals = React.useCallback(() => {
    updateShellUrl(buildModuleUrl(workspaceSlug, "inbox", "Waiting on you"));
  }, [workspaceSlug]);
  const openMentions = React.useCallback(() => {
    updateShellUrl(buildModuleUrl(workspaceSlug, "inbox", "Mentions"));
  }, [workspaceSlug]);
  const openShared = React.useCallback(() => {
    updateShellUrl(buildModuleUrl(workspaceSlug, "inbox", "Shared with you"));
  }, [workspaceSlug]);

  // Shared feed preview: introductions first — they're actionable invitations
  // ("clone me"), not just records — then threads, then public shared agents.
  const previewIntroduced = introduced.slice(0, 4);
  const previewThreads = sharedThreads.slice(0, 3);
  const previewAgents = sharedAgents.slice(0, 3);
  const sharedOverflow =
    sharedCount - previewIntroduced.length - previewThreads.length - previewAgents.length;

  return (
    <WorkspacePage
      title="Overview"
      subtitle="Everything teammates shared with you, plus approvals, mentions, and notifications"
    >
      {/* Slim triage strip: approvals / mentions / unread counts as chips.
          Each has its own inbox page; the shared feed below is the hero. */}
      <div className="flex flex-wrap items-center gap-2">
        <InboxCountChip
          icon={ShieldAlert}
          label={t("Waiting on you")}
          count={pendingApprovalsCount}
          loading={approvalsLoading}
          error={Boolean(approvalsError)}
          hot={pendingApprovalsCount > 0}
          onClick={openApprovals}
        />
        <InboxCountChip
          icon={AtSign}
          label={t("Mentions")}
          count={mentionedTaskCount}
          loading={mentionsLoading}
          error={Boolean(mentionsError)}
          onClick={openMentions}
        />
        <InboxCountChip
          icon={HardDrive}
          label={t("Unread notifications")}
          count={unreadNotificationCount}
          loading={notificationsLoading}
          error={Boolean(notificationsError)}
          onClick={openNotifications}
        />
      </div>

      {inboxItems.length > 0 ? (
        <section className="mt-3 overflow-hidden rounded-lg border bg-card">
          <header className="flex items-center justify-between border-b px-4 py-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="size-4 text-muted-foreground" />
              <h2 className="text-sm font-medium">{t("Needs your attention")}</h2>
            </div>
            <span className="text-xs text-muted-foreground">{inboxItems.length}</span>
          </header>
          <ul className="divide-y">
            {inboxItems.map((conversation) => (
              <InboxActionRow
                key={conversation.id}
                conversation={conversation}
                onOpen={() => onOpenConversation(conversation.id)}
              />
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-3 overflow-hidden rounded-lg border bg-card">
        <header className="flex items-center justify-between border-b px-4 py-3">
          <div className="flex items-center gap-2">
            <Users className="size-4 text-muted-foreground" />
            <h2 className="text-sm font-medium">{t("Shared with you")}</h2>
          </div>
          <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={openShared}>
            {t("View all")}
            <ChevronRight className="size-3.5" />
          </Button>
        </header>
        {sharedCount === 0 ? (
          <div className="flex flex-col items-center gap-2 px-3 py-10 text-center">
            <MessageSquare className="size-6 text-muted-foreground" />
            <p className="text-sm font-medium">{t("Nothing shared yet")}</p>
            <p className="max-w-sm text-xs text-muted-foreground">
              {t(
                "Agent introductions, conversations, shared agents, and Drive folders from teammates will appear here.",
              )}
            </p>
          </div>
        ) : (
          <>
            <ul className="divide-y">
              {previewIntroduced.map((agent) => (
                <SharedAgentRow
                  key={agent.id}
                  agent={agent}
                  allAgents={allAgents}
                  members={members}
                  compact
                  onCloned={refreshAgents}
                />
              ))}
              {previewThreads.map((conversation) => (
                <SharedThreadRow
                  key={conversation.id}
                  conversation={conversation}
                  onOpen={() => onOpenConversation(conversation.id)}
                />
              ))}
              {previewAgents.map((agent) => (
                <SharedAgentRow
                  key={agent.id}
                  agent={agent}
                  allAgents={allAgents}
                  members={members}
                  compact
                  onCloned={refreshAgents}
                />
              ))}
            </ul>
            {sharedOverflow > 0 ? (
              <button
                type="button"
                onClick={openShared}
                className="flex w-full items-center justify-center gap-1 border-t px-4 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
              >
                {t("Show {count} more", { count: sharedOverflow })}
                <ChevronRight className="size-3" />
              </button>
            ) : null}
          </>
        )}
      </section>

      <InboxLatestNotifications
        notifications={notifications}
        invitations={invitations}
        loading={notificationsLoading}
        onViewAll={openNotifications}
      />
    </WorkspacePage>
  );
}

// ============ Overview: latest-notifications digest ============
//
// A compact, read-only preview of the newest notifications + invitations so
// the Overview works as a triage surface without a hop to the Notifications
// page. Clicking a row navigates to the item's home surface (and marks the
// notification read, fire-and-forget); all management actions stay on the
// Notifications page.

type NotificationDigestItem = {
  key: string;
  createdAt: string;
  unread: boolean;
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
  text: string;
  href: string | null;
  notificationId: string | null;
};

function digestFromNotification(
  notification: InboxNotification,
  t: ReturnType<typeof useT>,
): NotificationDigestItem {
  const base = {
    key: `notification:${notification.id}`,
    createdAt: notification.createdAt,
    unread: !notification.readAt,
    href: notification.href,
    notificationId: notification.id,
  };
  if (notification.kind === "chat_session_shared") {
    const sharedBy =
      notification.payload.sharedByName?.trim() ||
      notification.payload.sharedByEmail?.trim() ||
      null;
    const title = notification.payload.title || t("Shared thread");
    return {
      ...base,
      icon: MessageSquareText,
      tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
      text: sharedBy
        ? t("{sharedBy} shared {title} with you", { sharedBy, title })
        : t("A thread was shared with you"),
    };
  }
  if (notification.kind === "drive_folder_shared") {
    const sharedBy =
      notification.payload.sharedByName?.trim() ||
      notification.payload.sharedByEmail?.trim() ||
      null;
    const folderName = notification.payload.folderName || t("Shared folder");
    return {
      ...base,
      icon: FolderOpen,
      tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
      text: sharedBy
        ? t("{sharedBy} shared the folder {folderName}", { sharedBy, folderName })
        : t("A Drive folder was shared with you"),
    };
  }
  if (notification.kind === "task_mentioned") {
    const mentionedBy =
      notification.payload.mentionedByName?.trim() ||
      notification.payload.mentionedByEmail?.trim() ||
      null;
    const title = notification.payload.ticketTitle || t("Task");
    return {
      ...base,
      icon: AtSign,
      tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
      text: mentionedBy
        ? t("{name} gave you the task {title}", { name: mentionedBy, title })
        : t("You were given the task {title}", { title }),
    };
  }
  if (notification.kind === "task_completed") {
    const completedBy =
      notification.payload.completedByName?.trim() ||
      notification.payload.completedByEmail?.trim() ||
      null;
    const title = notification.payload.ticketTitle || t("Task");
    return {
      ...base,
      icon: CircleCheck,
      tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      text: completedBy
        ? t("{name} finished {title}", { name: completedBy, title })
        : t("{title} is done", { title }),
    };
  }
  if (notification.kind === "task_comment_created") {
    const commenter =
      notification.payload.agentName?.trim() ||
      notification.payload.authorUserName?.trim() ||
      notification.payload.authorUserEmail?.trim() ||
      t("Someone");
    const title = notification.payload.ticketTitle || t("Task");
    return {
      ...base,
      icon: MessageSquareText,
      tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
      text: t("{commenter} commented on {title}", { commenter, title }),
    };
  }
  if (notification.kind === "project_comment_created") {
    const commenter =
      notification.payload.agentName?.trim() ||
      notification.payload.authorUserName?.trim() ||
      notification.payload.authorUserEmail?.trim() ||
      t("Someone");
    const projectName = notification.payload.projectName || t("Project");
    return {
      ...base,
      icon: MessagesSquare,
      tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
      text: notification.payload.answered
        ? t("{commenter} replied to you in {projectName}", { commenter, projectName })
        : notification.payload.parentId
          ? t("{commenter} replied in {projectName}", { commenter, projectName })
          : t("{commenter} commented in {projectName}", { commenter, projectName }),
    };
  }
  if (notification.kind === "feed_message_created") {
    const commenter =
      notification.payload.agentName?.trim() ||
      notification.payload.authorUserName?.trim() ||
      notification.payload.authorUserEmail?.trim() ||
      t("Someone");
    // The group's name, never its slug (ASCII-only: 「群组2 仅成员」 is `2`).
    const place = `#${notification.payload.channelName || t("Feed")}`;
    return {
      ...base,
      icon: MessagesSquare,
      tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
      text: notification.payload.answered
        ? t("{commenter} replied to you in {projectName}", { commenter, projectName: place })
        : notification.payload.parentId
          ? t("{commenter} replied in {projectName}", { commenter, projectName: place })
          : t("{commenter} commented in {projectName}", { commenter, projectName: place }),
    };
  }
  if (
    notification.kind === "agent_shared_workspace" ||
    notification.kind === "agent_introduced" ||
    notification.kind === "agent_member_granted" ||
    notification.kind === "agent_cloned"
  ) {
    const actor =
      notification.payload.actorName?.trim() ||
      notification.payload.actorEmail?.trim() ||
      t("Someone");
    const sharedAgentName = notification.payload.agentName || t("An agent");
    return {
      ...base,
      icon: Users,
      tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
      text:
        notification.kind === "agent_cloned"
          ? t("{actor} cloned {agentName}", { actor, agentName: sharedAgentName })
          : notification.kind === "agent_introduced"
            ? t("{actor} introduced {agentName}", { actor, agentName: sharedAgentName })
            : notification.kind === "agent_member_granted"
              ? t("{actor} gave you access to {agentName}", {
                  actor,
                  agentName: sharedAgentName,
                })
              : t("{actor} shared {agentName}", { actor, agentName: sharedAgentName }),
    };
  }
  if (notification.kind === "drive_object_created") {
    const agentName = notification.payload.agentName ?? t("An agent");
    const filename = notification.payload.filename || t("a file");
    return {
      ...base,
      icon: HardDrive,
      tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
      text: t("{agentName} added {filename} to your Drive", { agentName, filename }),
    };
  }
  // Unreachable — every kind is handled above; keeps the return non-optional.
  return {
    ...base,
    icon: HardDrive,
    tone: "bg-muted text-muted-foreground",
    text: "",
  };
}

function digestFromInvitation(
  invitation: PendingWorkspaceInvitation,
  t: ReturnType<typeof useT>,
): NotificationDigestItem {
  const workspaceName =
    invitation.tenant?.name ?? invitation.tenant?.slug ?? t("this agent computer");
  return {
    key: `invitation:${invitation.id}`,
    createdAt: invitation.createdAt,
    unread: invitation.status === "pending",
    icon: Users,
    tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
    text: t("You've been invited to join {name}", { name: workspaceName }),
    href: invitation.href ?? null,
    notificationId: null,
  };
}

function InboxLatestNotifications({
  notifications,
  invitations,
  loading,
  onViewAll,
}: {
  notifications: InboxNotification[];
  invitations: PendingWorkspaceInvitation[];
  loading: boolean;
  onViewAll: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const items = React.useMemo(() => {
    const merged = [
      ...invitations.map((invitation) => digestFromInvitation(invitation, t)),
      ...notifications.map((notification) => digestFromNotification(notification, t)),
    ];
    return merged
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 6);
  }, [invitations, notifications, t]);

  // Navigation happens via the row's href; the read receipt is best-effort.
  const markRead = React.useCallback(
    (notificationId: string | null) => {
      if (!notificationId) return;
      void apiFetch(`/api/inbox/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: "POST",
        cache: "no-store",
      })
        .then((res) => {
          if (res.ok) window.dispatchEvent(new Event("agent-os:inbox-changed"));
        })
        .catch(() => {
          /* best-effort */
        });
    },
    [apiFetch],
  );

  return (
    <section className="mt-3 overflow-hidden rounded-lg border bg-card">
      <header className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <HardDrive className="size-4 text-muted-foreground" />
          <h2 className="text-sm font-medium">{t("Latest notifications")}</h2>
        </div>
        <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={onViewAll}>
          {t("View all")}
          <ChevronRight className="size-3.5" />
        </Button>
      </header>
      {loading && items.length === 0 ? (
        <div className="divide-y">
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="size-8 shrink-0 rounded-md" />
              <Skeleton className="h-4 w-full max-w-md" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-3 py-10 text-center">
          <CircleCheck className="size-6 text-emerald-500" />
          <p className="text-sm font-medium">{t("No notifications yet")}</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            {t("New agent computer invitations, shared threads, and Drive updates will appear here.")}
          </p>
        </div>
      ) : (
        <ul className="divide-y">
          {items.map((item) => {
            const Icon = item.icon;
            const body = (
              <>
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-md",
                    item.unread ? item.tone : "bg-muted text-muted-foreground",
                  )}
                >
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {item.text}
                  {item.unread ? (
                    <span className="ml-2 inline-block size-1.5 -translate-y-0.5 rounded-full bg-sky-500" aria-hidden />
                  ) : null}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatChatRelative(item.createdAt)}
                </span>
              </>
            );
            return (
              <li key={item.key}>
                {item.href ? (
                  <a
                    href={item.href}
                    onClick={() => markRead(item.notificationId)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
                  >
                    {body}
                  </a>
                ) : (
                  <div className="flex w-full items-center gap-3 px-4 py-3">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * Slim triage chip for the Overview's top strip — icon + label + count,
 * clicking through to the dedicated inbox page. Replaces the old four big
 * stat cards so the shared-with-you feed can be the page's hero.
 */
function InboxCountChip({
  icon: Icon,
  label,
  count,
  loading,
  error,
  hot,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  count: number;
  loading: boolean;
  error?: boolean;
  /** Urgent accent (amber) — approvals blocking agents. */
  hot?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={error ? undefined : label}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-xs outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50",
        hot && "border-amber-500/40 bg-amber-500/5",
      )}
    >
      <Icon
        className={cn(
          "size-3.5 text-muted-foreground",
          hot && "text-amber-600 dark:text-amber-400",
        )}
      />
      <span className="text-muted-foreground">{label}</span>
      <span
        className={cn(
          "font-semibold tabular-nums",
          hot ? "text-amber-700 dark:text-amber-300" : "text-foreground",
        )}
      >
        {error ? "—" : loading ? "…" : count}
      </span>
    </button>
  );
}

function InboxActionRow({
  conversation,
  onOpen,
}: {
  conversation: ChatConversation;
  onOpen: () => void;
}) {
  const t = useT();
  const originIcon = chatOriginIcon(conversation.origin);
  const primaryAgent = conversation.agents[0];
  const actionKind = conversation.needsApproval
    ? "approval"
    : conversation.mention
      ? "mention"
      : "unread";

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen();
          }
        }}
        className="group flex w-full cursor-pointer items-start gap-3 px-4 py-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/60"
      >
        <div
          className={cn(
            "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md",
            chatOriginTone(conversation.origin),
          )}
        >
          {React.createElement(originIcon, { className: "size-4" })}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold">
              {conversation.title}
            </span>
            {conversation.priority !== "normal" && (
              <span
                className={cn(
                  "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium tracking-wide",
                  inboxPriorityTone(conversation.priority),
                )}
              >
                {t(conversation.priority)}
              </span>
            )}
            {primaryAgent && (
              <Badge
                variant="secondary"
                className="h-4 shrink-0 gap-1 border-sidebar-primary/30 bg-sidebar-primary/10 px-1.5 text-[10px] text-sidebar-primary"
              >
                <AgentIcon className="size-2.5" /> {primaryAgent}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
            {conversation.preview}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span>{conversation.updatedAt}</span>
            <span aria-hidden>·</span>
            <span className="truncate">
              {conversation.kind === "dm"
                ? t("with {participants}", {
                    participants: conversation.participants.join(", "),
                  })
                : t("{count} people", { count: conversation.participants.length })}
            </span>
            {conversation.origin !== "native" && (
              <>
                <span aria-hidden>·</span>
                <span>{t("from {origin}", { origin: conversation.origin })}</span>
              </>
            )}
          </div>
        </div>
        <div
          className="flex shrink-0 items-center gap-1.5"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {actionKind === "approval" && (
            <>
              <Button
                size="sm"
                className="h-8 gap-1.5"
              >
                <Check className="size-3.5" /> {t("Approve")}
              </Button>
              <Button size="sm" variant="outline" className="h-8 gap-1.5">
                <X className="size-3.5" /> {t("Deny")}
              </Button>
            </>
          )}
          {actionKind === "mention" && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5"
              onClick={onOpen}
            >
              <MessageSquare className="size-3.5" /> {t("Reply")}
            </Button>
          )}
          {actionKind === "unread" && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5 text-muted-foreground"
            >
              <CircleCheck className="size-3.5" /> {t("Mark read")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="size-8 p-0 text-muted-foreground"
            aria-label={t("Open in Chat")}
            title={t("Open in Chat")}
            onClick={onOpen}
          >
            <ExternalLink className="size-4" />
          </Button>
        </div>
      </div>
    </li>
  );
}

// ============ Capabilities inventory (read-only) ============
//
// Three separate audit pages — Skills, Tools, MCP connections — each a
// workspace-wide list of what exists and which agents use it. Split into their
// own pages (rather than one combined view) so each can grow its own
// filters/features. Attaching/managing still lives per-agent on the agent page
// (the Specialists model); these are read-only. Restores the visibility the old
// Agents → Library section gave before it was removed.

export type CapabilityAgentRef = { id: string; slug: string; name: string };

export type AgentRefsRow = {
  id: string;
  slug: string;
  name: string;
  skill_names?: string[] | null;
  tool_names?: string[] | null;
  mcp_client_ids?: string[] | null;
};

export function CapabilityRow({
  icon: Icon,
  title,
  subtitle,
  meta,
  users,
  provenance,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  meta?: React.ReactNode;
  users: CapabilityAgentRef[];
  /** Origin line ("Created by … · in chat"), rendered after the Used-by row. */
  provenance?: React.ReactNode;
  /** When set, the row becomes a button that opens a detail view. */
  onClick?: () => void;
}) {
  const t = useT();
  const body = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium">{title}</span>
          {meta}
        </div>
        {subtitle ? (
          <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">
            {subtitle}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted-foreground">{t("Used by")}:</span>
          {users.length === 0 ? (
            <span className="text-[11px] text-muted-foreground">{t("No agents")}</span>
          ) : (
            users.map((u) => (
              <Badge
                key={u.id}
                variant="outline"
                className="h-5 gap-1 px-1.5 text-[10px] font-normal"
              >
                <AgentIcon className="size-3" />
                {u.name}
              </Badge>
            ))
          )}
        </div>
        {provenance ? (
          <div className="mt-1 text-[11px] text-muted-foreground">{provenance}</div>
        ) : null}
      </div>
      {onClick ? (
        <ChevronRight className="size-4 shrink-0 self-center text-muted-foreground transition-transform group-hover:translate-x-0.5" />
      ) : null}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group flex w-full items-start gap-3 rounded-lg border bg-background p-3 text-left transition-colors hover:border-foreground/20 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {body}
      </button>
    );
  }
  return (
    <div className="flex items-start gap-3 rounded-lg border bg-background p-3">{body}</div>
  );
}

// Shared loader for the three capability pages: pulls the skill/tool/MCP lists
// plus the agent roster, and builds a reverse index (capability id → the agents
// that reference it) so each row just looks up its own id. Every page fetches
// the same small payloads; keeping it in one hook means one place for the
// fetch/abort/error logic and a consistent "Used by" mapping across pages.

// Tools carry a category from the runtime catalog, falling back to "Other".
const toolCategoryOf = (tool: CatalogTool) => tool.category.trim() || "Other";

// Case-insensitive substring match across a row's searchable fields (name, id,
// description). Empty query matches everything, so callers can filter
// unconditionally.
export function matchesQuery(fields: Array<string | undefined | null>, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => f?.toLowerCase().includes(q));
}

export function CapabilitySearchBox({
  value,
  onChange,
  placeholder,
  matches,
  total,
  className,
  size = "default",
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  /** With `total`, shows a live "matches/total" tally while filtering. */
  matches?: number;
  total?: number;
  className?: string;
  /** `sm` sits in a page header, beside its `h-8` buttons. */
  size?: "default" | "sm";
}) {
  const t = useT();
  const inputRef = React.useRef<HTMLInputElement>(null);
  // "/" focuses the filter from anywhere on the page (unless already typing
  // somewhere); Esc inside it clears first, then blurs — the keyboard path
  // for a filter-as-you-type list.
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const filtering = value.length > 0;
  const small = size === "sm";
  return (
    <div className={cn("relative w-full max-w-sm", className)}>
      <Search
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground",
          small ? "left-2.5 size-3.5" : "left-3 size-4",
        )}
      />
      <Input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          if (value) {
            e.preventDefault();
            onChange("");
          } else {
            e.currentTarget.blur();
          }
        }}
        placeholder={t(placeholder)}
        className={cn(
          "rounded-lg [&::-webkit-search-cancel-button]:hidden",
          small ? "h-8 pl-8" : "h-9 pl-9",
          filtering ? "pr-20" : "pr-8",
        )}
      />
      <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
        {filtering ? (
          <>
            {typeof matches === "number" && typeof total === "number" ? (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {matches}/{total}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => {
                onChange("");
                inputRef.current?.focus();
              }}
              aria-label={t("Clear")}
              className="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </>
        ) : (
          <kbd className="pointer-events-none hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:block">
            /
          </kbd>
        )}
      </div>
    </div>
  );
}

// Shared detail dialog for capability rows. Skills render their lazy
// markdown body; tools and MCP render structured fields already in the list
// payload — all in the same chrome (header = name + mono id, scrollable body).
export function CapabilityDetailDialog({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string | undefined;
  subtitle: string | undefined;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] w-[min(720px,94vw)] max-w-none flex-col gap-0 overflow-hidden">
        <DialogHeader className="border-b px-4 py-3 pr-12 text-left">
          <DialogTitle className="text-sm font-medium">{title}</DialogTitle>
          <DialogDescription className="font-mono text-[11px]">{subtitle}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

// A labelled section inside a detail sheet (e.g. "Description", "Used by").
export function DetailSection({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {t(label)}
      </p>
      {children}
    </div>
  );
}

export function DetailUsedBy({ users }: { users: CapabilityAgentRef[] }) {
  const t = useT();
  return (
    <DetailSection label="Used by">
      {users.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("No agents")}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {users.map((u) => (
            <Badge
              key={u.id}
              variant="outline"
              className="h-5 gap-1 px-1.5 text-[10px] font-normal"
            >
              <AgentIcon className="size-3" />
              {u.name}
            </Badge>
          ))}
        </div>
      )}
    </DetailSection>
  );
}

// A cancellable sleep — resolves after `ms`, or immediately when the signal
// aborts (so a superseded/unmounted load doesn't keep a timer alive).
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const id = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(id); resolve(); }, { once: true });
  });
}

export function useWorkspaceCapabilities({
  active = true,
  refreshOnReturn = false,
}: { active?: boolean; refreshOnReturn?: boolean } = {}) {
  const apiFetch = useWorkspaceApi();
  const [skills, setSkills] = React.useState<SharedSkillEntry[]>([]);
  const [skillMeta, setSkillMeta] = React.useState<
    Record<string, WorkspaceSkillMetaEntry>
  >({});
  const [tools, setTools] = React.useState<CatalogTool[]>([]);
  const [mcps, setMcps] = React.useState<RuntimeMcpClient[]>([]);
  const [agents, setAgents] = React.useState<AgentRefsRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const request = React.useRef<AbortController | null>(null);

  const load = React.useCallback(
    async (signal: AbortSignal) => {
      setLoading(true);
      setError(null);
      // The skills/tools routes proxy the runtime, so during a wake they 502
      // for a few seconds — the container is up but its HTTP server isn't
      // serving yet (the agents route is Supabase, so it 200s throughout,
      // giving the telltale `502/502/200`). That's transient, not a real
      // failure: retry with backoff while keeping the skeleton up, and only
      // surface the error if the runtime never comes back. ~28s of total wait
      // covers a normal cold boot.
      const MAX_ATTEMPTS = 8;
      for (let attempt = 1; ; attempt++) {
        try {
          const [sRes, tRes, aRes] = await Promise.all([
            apiFetch("/api/agents/skills", { cache: "no-store", signal }),
            apiFetch("/api/agents/tools", { cache: "no-store", signal }),
            apiFetch("/api/agents", { cache: "no-store", signal }),
          ]);
          if (signal?.aborted) return;
          if (!sRes.ok || !tRes.ok || !aRes.ok) {
            // A 502 on a runtime-proxied route means the runtime is still
            // booting — wait and retry rather than flashing the red banner.
            const booting = sRes.status === 502 || tRes.status === 502;
            if (booting && attempt < MAX_ATTEMPTS) {
              await delay(Math.min(1500 * attempt, 4000), signal);
              if (signal?.aborted) return;
              continue;
            }
            throw new Error(`fetch failed (${sRes.status}/${tRes.status}/${aRes.status})`);
          }
          const sBody = (await sRes.json()) as {
            skills?: SharedSkillEntry[];
            meta?: Record<string, WorkspaceSkillMetaEntry>;
          };
          const tBody = (await tRes.json()) as ToolSourcesResponse;
          const aBody = (await aRes.json()) as { agents?: AgentRefsRow[] };
          if (signal?.aborted) return;
          setSkills(Array.isArray(sBody.skills) ? sBody.skills : []);
          setSkillMeta(
            sBody.meta && typeof sBody.meta === "object" ? sBody.meta : {},
          );
          setTools(Array.isArray(tBody.firstPartyTools) ? tBody.firstPartyTools : []);
          setMcps(Array.isArray(tBody.mcpClients) ? tBody.mcpClients : []);
          setAgents(Array.isArray(aBody.agents) ? aBody.agents : []);
          break;
        } catch (err) {
          if ((err as { name?: string }).name === "AbortError" || signal?.aborted) return;
          setError(err instanceof Error ? err.message : String(err));
          break;
        }
      }
      // A superseded/unmounted request (its signal aborted) must NOT flip
      // loading off — doing so drops the skeleton and flashes the empty state
      // while the live request is still in flight. Only the winning request
      // clears loading, including when Retry or an upload starts a new one.
      if (!signal?.aborted) setLoading(false);
    },
    [apiFetch],
  );

  const reload = React.useCallback(() => {
    request.current?.abort();
    const ac = new AbortController();
    request.current = ac;
    void load(ac.signal).finally(() => {
      if (request.current === ac) request.current = null;
    });
  }, [load]);

  React.useEffect(() => {
    if (!active) return;
    // The Organization keeps both tabs mounted to preserve their view state.
    // Reload on entry, and cancel pending work when this tab is hidden.
    reload();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [active, reload]);

  React.useEffect(() => {
    if (!active || !refreshOnReturn) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onReturn = () => {
      // A browser tab switch can emit both events. Coalesce them, and keep
      // an existing request (including cold-boot retries) running.
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      timer = setTimeout(() => {
        if (document.visibilityState === "visible" && !request.current) reload();
      }, 100);
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [active, refreshOnReturn, reload]);

  const { skillUsers, toolUsers, mcpUsers } = React.useMemo(() => {
    const skillMap = new Map<string, CapabilityAgentRef[]>();
    const toolMap = new Map<string, CapabilityAgentRef[]>();
    const mcpMap = new Map<string, CapabilityAgentRef[]>();
    const push = (map: Map<string, CapabilityAgentRef[]>, key: string, ref: CapabilityAgentRef) => {
      const list = map.get(key);
      if (list) list.push(ref);
      else map.set(key, [ref]);
    };
    for (const a of agents) {
      const ref: CapabilityAgentRef = { id: a.id, slug: a.slug, name: a.name };
      for (const id of a.skill_names ?? []) push(skillMap, id, ref);
      for (const id of a.tool_names ?? []) push(toolMap, id, ref);
      for (const id of a.mcp_client_ids ?? []) push(mcpMap, id, ref);
    }
    return { skillUsers: skillMap, toolUsers: toolMap, mcpUsers: mcpMap };
  }, [agents]);

  return {
    skills,
    skillMeta,
    tools,
    mcps,
    agents,
    skillUsers,
    toolUsers,
    mcpUsers,
    loading,
    error,
    reload,
  };
}

// When the runtime is scaled to zero, the routes proxying it 502 (the data
// lives on the runtime). Rather than the raw fetch-failed error, show a calm wake
// prompt — same wake → reload flow as the global RuntimeSleepGate banner, so the
// page re-initializes (and re-fetches) against the awake runtime. `description`
// names the data the caller was after; it defaults to the capabilities copy.
function RuntimeAsleepNotice({ description }: { description?: string }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [waking, setWaking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const wake = React.useCallback(async () => {
    setWaking(true);
    setError(null);
    try {
      const res = await apiFetch("/api/runtime/wake", { method: "POST", cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { ready?: boolean; error?: string };
      if (res.ok && data.ready) {
        window.location.reload();
        return;
      }
      setError(data.error ?? t("Could not wake the agent computer. Please try again."));
      setWaking(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setWaking(false);
    }
  }, [apiFetch, t]);

  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border bg-muted/30 px-4 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Moon className="size-5" />
      </span>
      <div className="max-w-md space-y-1">
        <p className="text-sm font-medium">{t("The agent computer is asleep")}</p>
        <p className="text-xs leading-5 text-muted-foreground">
          {description ??
            t(
              "Skills, tools, and MCP connections live on this agent computer, which auto-sleeps after 30 minutes of inactivity. Wake it to view them — this takes about a minute.",
            )}
        </p>
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
      </div>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void wake()}
        disabled={waking}
        className="gap-1.5"
      >
        {waking ? <Loader2 className="size-3.5 animate-spin" /> : <Moon className="size-3.5" />}
        {waking ? t("Waking…") : t("Wake agent computer")}
      </Button>
    </div>
  );
}

// Shared page chrome for the three capability pages: title + refresh, error/
// retry banner, loading skeletons, empty state, and the rows grid.
export function CapabilityPageShell({
  title,
  subtitle,
  count,
  loading,
  error,
  reload,
  empty,
  action,
  toolbar,
  filters,
  children,
  settingsLayout = false,
  compact = false,
  showRefresh = true,
  controlsSlot,
}: {
  title: string;
  subtitle: string;
  count: number;
  loading: boolean;
  error: string | null;
  reload: () => void;
  /** Plain string (translated) or a rich empty-state panel. */
  empty: string | React.ReactNode;
  /** Extra header action(s) rendered before the Refresh button. */
  action?: React.ReactNode;
  toolbar?: React.ReactNode;
  /** Persistent category controls, including when the selected category is empty. */
  filters?: React.ReactNode;
  children: React.ReactNode;
  settingsLayout?: boolean;
  /** A library whose search and actions share one row, above a row of filters. */
  compact?: boolean;
  /** Libraries that refresh automatically can omit the manual header action. */
  showRefresh?: boolean;
  /**
   * With `compact`: an element in the surrounding page's header that takes the
   * search and actions, for a library shown as one tab of that page. `null`
   * while that header isn't on screen (they are then left out); leave it
   * undefined for a library that is the whole page, which keeps its own row.
   */
  controlsSlot?: HTMLElement | null;
}) {
  const t = useT();
  // The skills/tools/MCP data lives on the runtime, so a scaled-to-zero runtime
  // makes the proxied fetches 502. Show the wake prompt instead of that error.
  const { sleeping } = useRuntimeSleeping();
  const content = (
    <>
      {sleeping ? (
        <RuntimeAsleepNotice />
      ) : (
        <>
          {error ? (
            <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">{error}</span>
              <Button size="sm" variant="outline" onClick={reload} className="h-7">
                {t("Retry")}
              </Button>
            </div>
          ) : null}

          {!compact ? toolbar : null}

          {loading && count === 0 ? (
            <div className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16 w-full rounded-lg" />
              ))}
            </div>
          ) : count === 0 ? (
            typeof empty === "string" ? (
              <p className="py-2 text-xs text-muted-foreground">{t(empty)}</p>
            ) : (
              empty
            )
          ) : (
            <div className="flex flex-col gap-2">{children}</div>
          )}
        </>
      )}
    </>
  );
  if (compact) {
    const controls = (
      <>
        {toolbar}
        {showRefresh ? <Button
          size="icon"
          variant="ghost"
          onClick={reload}
          disabled={loading || sleeping}
          aria-label={t("Refresh")}
          title={t("Refresh")}
          className="size-8 shrink-0 text-muted-foreground"
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
        </Button> : null}
        {action}
      </>
    );
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {controlsSlot === undefined ? (
          <>
            <h1 className="sr-only">{t(title)}</h1>
            <div className="flex shrink-0 items-center justify-end gap-2 border-b px-6 py-2 max-md:px-4">
              {controls}
            </div>
          </>
        ) : controlsSlot ? (
          createPortal(controls, controlsSlot)
        ) : null}
        {filters ? (
          <div className="flex shrink-0 items-center overflow-x-auto border-b px-6 py-2 [scrollbar-width:none] max-md:px-4 [&::-webkit-scrollbar]:hidden">
            {filters}
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto p-6 max-md:p-4">
          <div className="flex w-full flex-col gap-5">{content}</div>
        </div>
      </div>
    );
  }
  if (settingsLayout) {
    return (
      <SettingsPage title={t(title)} description={t(subtitle)} width="content"
        actions={<>
          {showRefresh ? <SettingsRefreshButton onClick={reload} loading={loading} disabled={sleeping} /> : null}
          {action}
        </>}>
        {content}
      </SettingsPage>
    );
  }
  return (
    <WorkspacePage title={title} subtitle={subtitle}
      action={<div className="flex items-center gap-2">
        {action}
        {showRefresh ? <Button size="sm" variant="outline" onClick={reload} disabled={loading || sleeping} className="gap-1.5">
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />{t("Refresh")}
        </Button> : null}
      </div>}>
      {content}
    </WorkspacePage>
  );
}

export function AuditToolsPage() {
  const t = useT();
  const caps = useWorkspaceCapabilities();
  const [query, setQuery] = React.useState("");
  // One flat list ranked by adoption (most agents first, ties alphabetical) —
  // the search box is the only filter, so it also matches the category text.
  const ranked = React.useMemo(() => {
    const usage = (tool: CatalogTool) => caps.toolUsers.get(tool.id)?.length ?? 0;
    return caps.tools
      .filter((tool) =>
        matchesQuery([tool.label, tool.id, tool.description, tool.category], query),
      )
      .sort(
        (a, b) =>
          usage(b) - usage(a) || (a.label || a.id).localeCompare(b.label || b.id),
      );
  }, [caps.tools, caps.toolUsers, query]);
  // All tool detail is already in the list payload, so click-to-view is local —
  // no lazy fetch (unlike skills, whose markdown body is fetched on open).
  const [viewing, setViewing] = React.useState<CatalogTool | null>(null);
  return (
    <>
      <CapabilityPageShell
        title="Tools"
        subtitle="Built-in tools available to agents, ranked by how many agents use each"
        count={ranked.length}
        loading={caps.loading}
        error={caps.error}
        reload={caps.reload}
        empty={query ? "No tools match your search." : "No tools available."}
        toolbar={
          <CapabilitySearchBox
            value={query}
            onChange={setQuery}
            placeholder="Search tools by name, description, or category…"
            matches={ranked.length}
            total={caps.tools.length}
          />
        }
      >
        {ranked.map((tool) => (
          <CapabilityRow
            key={tool.id}
            icon={ToolsIcon}
            title={tool.label || tool.id}
            subtitle={tool.description}
            meta={
              <>
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {tool.id}
                </code>
                <Badge variant="secondary" className="h-5 px-1.5 text-[10px] font-normal">
                  {t(toolCategoryOf(tool))}
                </Badge>
              </>
            }
            users={caps.toolUsers.get(tool.id) ?? []}
            onClick={() => setViewing(tool)}
          />
        ))}
      </CapabilityPageShell>

      <CapabilityDetailDialog
        open={viewing !== null}
        title={viewing?.label || viewing?.id}
        subtitle={viewing?.id}
        onClose={() => setViewing(null)}
      >
        {viewing ? (
          <div className="space-y-4 p-4">
            <Badge variant="secondary" className="text-[10px]">
              {t(toolCategoryOf(viewing))}
            </Badge>
            <DetailSection label="Description">
              {viewing.description ? (
                <p className="text-sm leading-6 text-foreground">{viewing.description}</p>
              ) : (
                <p className="text-xs text-muted-foreground">{t("No description.")}</p>
              )}
            </DetailSection>
            <DetailUsedBy users={caps.toolUsers.get(viewing.id) ?? []} />
          </div>
        ) : null}
      </CapabilityDetailDialog>
    </>
  );
}

/** One holder row from `GET /api/agents/mcp-connections?view=holders`. */
type McpConnectionHolder = {
  clientId: string;
  serverKey: string | null;
  status: string | null;
  error: string | null;
  agent: { slug: string; name: string } | null;
  /** Provider-side identity when the OAuth state carries one (JWT claims). */
  account: string | null;
  connectedByUserId: string | null;
  ownerUserId: string | null;
  updatedAt: string | null;
};

/**
 * Every connection the workspace's MCP servers hold, fetched once for the
 * page. Per-agent auth means one server can carry several connections — one
 * per agent, each potentially a different provider account — and the audit
 * view's job is to show all of them, not a single merged "active".
 */
function useMcpConnectionHolders() {
  const apiFetch = useWorkspaceApi();
  const [holders, setHolders] = React.useState<McpConnectionHolder[]>([]);
  React.useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      try {
        const res = await apiFetch("/api/agents/mcp-connections?view=holders", {
          cache: "no-store",
          signal: ctrl.signal,
        });
        if (!res.ok) return;
        const body = (await res.json()) as { holders?: McpConnectionHolder[] };
        if (!ctrl.signal.aborted) setHolders(body.holders ?? []);
      } catch {
        /* section renders empty — non-fatal */
      }
    })();
    return () => ctrl.abort();
  }, [apiFetch]);
  return holders;
}

function holderStatusClass(status: string | null): string {
  if (status === "active") return "text-emerald-600 dark:text-emerald-400";
  if (status === "error") return "text-destructive";
  return "text-muted-foreground";
}

/**
 * Who is signed in to this MCP server. The provider-side identity is not
 * stored for MCP OAuth (tokens are opaque), so a "connection" reads as the
 * agent that owns it plus the member who ran the OAuth dance — which is also
 * the right mental model: per-agent auth means each agent signs in on its
 * own, possibly to different provider accounts.
 */
function McpHoldersSection({
  holders,
  memberName,
}: {
  holders: McpConnectionHolder[];
  memberName: (userId: string) => string | null;
}) {
  const t = useT();
  return (
    <DetailSection label="Connections">
      {holders.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("No accounts connected yet — each agent signs in with its own account.")}
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {holders.map((holder, i) => {
            const connector = holder.connectedByUserId
              ? memberName(holder.connectedByUserId)
              : null;
            const legacyOwner =
              !holder.agent && holder.ownerUserId ? memberName(holder.ownerUserId) : null;
            return (
              <div
                key={`${holder.clientId}:${holder.serverKey ?? ""}:${i}`}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-muted/30 px-3 py-2 text-xs"
              >
                {holder.agent ? (
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <AgentIcon className="size-3.5 text-muted-foreground" />
                    {holder.agent.name}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Users className="size-3.5 text-muted-foreground" />
                    {legacyOwner ?? t("No owner")}
                    <span className="font-normal text-muted-foreground">
                      {t("Member-scoped (legacy)")}
                    </span>
                  </span>
                )}
                {holder.serverKey ? (
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {holder.serverKey}
                  </code>
                ) : null}
                <span className={holderStatusClass(holder.status)}>
                  {holder.status ?? t("pending")}
                </span>
                {holder.account ? (
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    {t("Account")}:
                    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-foreground">
                      {holder.account}
                    </code>
                  </span>
                ) : null}
                {connector ? (
                  <span className="text-muted-foreground">
                    {t("Connected by {name}", { name: connector })}
                  </span>
                ) : null}
                {holder.updatedAt ? (
                  <span className="ml-auto text-muted-foreground">
                    {new Date(holder.updatedAt).toLocaleDateString()}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </DetailSection>
  );
}

export function AuditMcpPage() {
  const t = useT();
  const caps = useWorkspaceCapabilities();
  const holders = useMcpConnectionHolders();
  const { members } = useMemberDirectory();
  const memberName = React.useCallback(
    (userId: string) => {
      const entry = members.get(userId);
      return entry?.name ?? entry?.email ?? null;
    },
    [members],
  );
  const [viewing, setViewing] = React.useState<RuntimeMcpClient | null>(null);
  const viewingStatus = viewing ? viewing.oauth?.status ?? viewing.status : null;
  return (
    <>
      <CapabilityPageShell
        title="MCP connections"
        subtitle="Every MCP server in this agent computer — including per-agent OAuth integrations — and who is signed in to each"
        count={caps.mcps.length}
        loading={caps.loading}
        error={caps.error}
        reload={caps.reload}
        empty="No MCP connections configured."
      >
        {caps.mcps.map((mcp) => {
          const status = mcp.oauth?.status ?? mcp.status;
          return (
            <CapabilityRow
              key={mcp.id}
              icon={Plug}
              title={mcp.name || mcp.id}
              subtitle={mcp.description}
              meta={
                status ? (
                  <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                    {status}
                  </Badge>
                ) : undefined
              }
              users={caps.mcpUsers.get(mcp.id) ?? []}
              onClick={() => setViewing(mcp)}
            />
          );
        })}
      </CapabilityPageShell>

      {/* Dialog, not a side sheet: a server's connection story (who is signed
          in, with which account) is the thing being inspected — give it a
          centered reading surface like the skill detail got. */}
      <Dialog
        open={viewing !== null}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
      >
        <DialogContent className="flex max-h-[85vh] w-[min(768px,92vw)] max-w-none flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="border-b px-5 py-4 text-left">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Plug className="size-4 shrink-0 text-muted-foreground" />
              {viewing?.name || viewing?.id}
            </DialogTitle>
            <DialogDescription className="font-mono text-[11px]">
              {viewing?.id}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
        {viewing ? (
          <div className="space-y-4 p-4">
            {viewingStatus ? (
              <Badge variant="outline" className="text-[10px]">
                {viewingStatus}
              </Badge>
            ) : null}
            {viewing.description ? (
              <DetailSection label="Description">
                <p className="text-sm leading-6 text-foreground">{viewing.description}</p>
              </DetailSection>
            ) : null}
            <McpHoldersSection
              holders={holders.filter((holder) => holder.clientId === viewing.id)}
              memberName={memberName}
            />
            <DetailSection label="Servers">
              <div className="flex flex-col gap-2">
                {Object.entries(viewing.servers).map(([key, server]) => (
                  <div key={key} className="rounded-lg border bg-muted/30 p-3 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{key}</span>
                      <Badge variant="secondary" className="h-4 px-1.5 text-[10px] uppercase">
                        {server.type}
                      </Badge>
                      {server.auth?.kind === "oauth" ? (
                        <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                          OAuth
                        </Badge>
                      ) : null}
                    </div>
                    {server.url ? (
                      <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                        {server.url}
                      </p>
                    ) : null}
                    {server.command ? (
                      <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                        {[server.command, ...(server.args ?? [])].join(" ")}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </DetailSection>
            {viewing.oauth ? (
              <DetailSection label="Authorization">
                <div className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
                  <p>
                    {t("Status")}: <span className="text-foreground">{viewing.oauth.status ?? "—"}</span>
                  </p>
                  {typeof viewing.oauth.toolCount === "number" ? (
                    <p className="mt-0.5">
                      {t("Tools")}: <span className="text-foreground">{viewing.oauth.toolCount}</span>
                    </p>
                  ) : null}
                  {viewing.oauth.error ? (
                    <p className="mt-0.5 text-destructive">{viewing.oauth.error}</p>
                  ) : null}
                </div>
              </DetailSection>
            ) : null}
            {viewing.oauth?.tools && viewing.oauth.tools.length > 0 ? (
              <DetailSection label="Tools">
                <ul className="flex flex-col divide-y rounded-lg border bg-background">
                  {viewing.oauth.tools.map((tool) => (
                    <li key={tool.name} className="px-3 py-2">
                      <code className="font-mono text-[11px] text-foreground">{tool.name}</code>
                      {tool.description ? (
                        <p className="mt-0.5 line-clamp-3 text-[11px] leading-5 text-muted-foreground">
                          {tool.description}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </DetailSection>
            ) : null}
            <DetailUsedBy users={caps.mcpUsers.get(viewing.id) ?? []} />
          </div>
        ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
