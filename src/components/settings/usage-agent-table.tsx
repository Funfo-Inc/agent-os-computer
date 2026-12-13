"use client";

import * as React from "react";
import { ArrowDown, ChevronRight } from "lucide-react";
import { displayAgentHandle } from "@/lib/agents/handle-display";
import { isLocalEdition } from "@/lib/local-edition";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";
import { agentAccessMemberLabel, type AgentAccessMember } from "@/components/agents/use-agent-access-members";
import { buildAgentDetailUrl, buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import type { WorkspaceUsageAgent } from "@/components/shell/types";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocale, useT } from "@/lib/i18n";
import { KNOWN_MODEL_OPTIONS } from "@/lib/models/model-catalog";
import { formatModelDisplayName } from "@/lib/models/display-name";
import { formatUsageCount } from "@/lib/usage/format";
import { cn } from "@/lib/utils";

export type AgentUsageRuns = {
  total: number;
  errors: number;
  /** Failed background runs: listed on the agent's Run history. */
  failedRuns?: number;
  /** Failed chat turns: Run history leaves chats out, so they open in their chat. */
  failedChats?: number;
  /** The newest failed chat turn's chat, when it is the viewer's own. */
  failedChatSessionId?: string | null;
  slug?: string | null;
};
const DEFAULT_LIMIT = 10;
const ROW_GRID = "grid grid-cols-[minmax(0,1fr)_4.5rem_2rem_1rem] items-center gap-2 @sm/agent:grid-cols-[minmax(0,1fr)_7.5rem_3.5rem_1rem] @sm/agent:gap-4";

export function UsageAgentTable({
  agents, grandTotalTokens, totalRuns, members, membersLoading, runsByAgent,
  agentRunsAvailable, workspaceSlug, range, loading,
}: {
  agents: WorkspaceUsageAgent[];
  grandTotalTokens: number | null;
  totalRuns: number | null;
  members: Map<string, AgentAccessMember>;
  membersLoading: boolean;
  runsByAgent?: Map<string, AgentUsageRuns>;
  agentRunsAvailable: boolean;
  workspaceSlug: string;
  range: string;
  loading: boolean;
}) {
  const t = useT();
  const [sort, setSort] = React.useState<"tokens" | "runs">("tokens");
  const [showAll, setShowAll] = React.useState(false);
  const sorted = React.useMemo(() => [...agents].sort((a, b) => {
    const runsFor = (agent: WorkspaceUsageAgent) => agent.slug ? runsByAgent?.get(agent.slug)?.total ?? -1 : -1;
    const difference = sort === "runs" && agentRunsAvailable
      ? runsFor(b) - runsFor(a)
      : b.totalTokens - a.totalTokens;
    return difference || b.totalTokens - a.totalTokens || a.name.localeCompare(b.name) || (a.slug ?? "").localeCompare(b.slug ?? "");
  }), [agents, sort, runsByAgent, agentRunsAvailable]);
  const visible = showAll ? sorted : sorted.slice(0, DEFAULT_LIMIT);
  return (
    <section className="@container/agent rounded-xl border bg-card p-4 shadow-sm" aria-label={t("By agent")}>
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        {t("By agent")}
        {!loading && <span className="text-xs font-normal tabular-nums text-muted-foreground">{agents.length}</span>}
      </h2>
      <div className={cn(ROW_GRID, "border-b px-[12px] py-2.5 text-[11px] text-muted-foreground")}>
        <span>{t("Agent")}</span>
        {(["tokens", "runs"] as const).map((key) => (
          <button key={key} type="button" onClick={() => setSort(key)}
            disabled={key === "runs" && !agentRunsAvailable}
            aria-pressed={sort === key}
            aria-label={t(key === "tokens" ? "Sort by token usage" : "Sort by run count")}
            className="flex items-center justify-end gap-1 rounded focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50">
            {t(key === "tokens" ? "Tokens" : "Runs")}
            {sort === key && <ArrowDown className="size-3 shrink-0" aria-hidden />}
          </button>
        ))}
        <span />
      </div>
      {loading ? (
        <div className="space-y-3 px-3 py-4"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
      ) : agents.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">{t("No token usage in this range.")}</p>
      ) : (
        <div className="divide-y">
          {visible.map((agent) => <UsageAgentRow key={agent.slug ?? "unattributed"} agent={agent}
            grandTotalTokens={grandTotalTokens} members={members} membersLoading={membersLoading}
            runs={agent.slug ? runsByAgent?.get(agent.slug) : undefined}
            agentRunsAvailable={agentRunsAvailable} workspaceSlug={workspaceSlug} range={range} />)}
        </div>
      )}
      <div className={cn(ROW_GRID, "border-t px-[12px] py-3 text-xs text-muted-foreground")}>
        <span>{t("Total")}</span>
        <span className="text-right tabular-nums">{grandTotalTokens === null ? "—" : formatUsageCount(grandTotalTokens)}</span>
        <span className="text-right tabular-nums">{totalRuns ?? "—"}</span>
        <span />
      </div>
      {agents.length > DEFAULT_LIMIT && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-3 pt-3 text-xs">
          <span className="text-muted-foreground">{t("Showing {shown} of {total} agents", { shown: visible.length, total: agents.length })}</span>
          <button type="button" onClick={() => setShowAll(!showAll)} className="rounded-md border px-3 py-1.5 focus-visible:outline-2 focus-visible:outline-ring">
            {showAll ? t("Show top 10") : t("Show all {count} agents", { count: agents.length })}
          </button>
        </div>
      )}
    </section>
  );
}

function shellNavClick(href: string) {
  return (event: React.MouseEvent) => {
    event.stopPropagation();
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    updateShellUrl(href);
  };
}

function UsageAgentRow({ agent, grandTotalTokens, members, membersLoading, runs, agentRunsAvailable, workspaceSlug, range }: {
  agent: WorkspaceUsageAgent;
  grandTotalTokens: number | null;
  members: Map<string, AgentAccessMember>;
  membersLoading: boolean;
  runs?: AgentUsageRuns;
  agentRunsAvailable: boolean;
  workspaceSlug: string;
  range: string;
}) {
  const t = useT();
  const { locale } = useLocale();
  const name = agent.slug ? agent.name : t("Unattributed usage");
  const member = agent.ownerUserId ? members.get(agent.ownerUserId) : undefined;
  const owner = !agent.ownerResolved ? t("Owner unavailable") : member ? agentAccessMemberLabel(member) : agent.ownerUserId?.slice(0, 8) ?? t("No owner");
  const option = KNOWN_MODEL_OPTIONS.find((model) => model.id === agent.model);
  const modelName = option?.label.replace(/ \(Codex\)$/, "") || formatModelDisplayName(agent.model?.replace(/^codex\//i, ""));
  const modelTitle = `${t("Current model")}: ${agent.model ?? ""}`;
  const share = grandTotalTokens && grandTotalTokens > 0 ? agent.totalTokens / grandTotalTokens : null;
  const shareLabel = share === null ? "—" : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(share);
  const href = agent.slug && agent.ownerResolved ? buildAgentDetailUrl(workspaceSlug, agent.slug) : null;
  const errorHref = `${buildModuleUrl(workspaceSlug, "audit", "Traces")}?range=${range}&status=error`;
  const logsSlug = runs?.slug ?? agent.slug;
  const logsHref = logsSlug ? `${buildAgentDetailUrl(workspaceSlug, logsSlug)}?tab=logs` : null;
  const failedChatHref = logsSlug && runs?.failedChatSessionId
    ? `${buildModuleUrl(workspaceSlug, "chat", "Direct messages")}?${new URLSearchParams({ agent: logsSlug, thread: runs.failedChatSessionId })}`
    : null;
  const connection = agent.isCodex ? t("ChatGPT subscription") : agent.model ? option?.provider ?? agent.model.split("/")[0] : t("Unavailable");
  return (
    <div>
      <details className="group/usage">
        <summary className={cn(ROW_GRID, "cursor-pointer list-none rounded-lg px-[12px] py-4 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden")}>
          <div className="flex min-w-0 items-center gap-2 @sm/agent:gap-3">
            <span className="size-7 shrink-0 @sm/agent:size-9" aria-hidden>
              <AgentAvatar slug={agent.slug} name={name} px={34} />
            </span>
            <div className="min-w-0">
              {href ? <a href={href} onClick={shellNavClick(href)} title={t("Open agent")} className="block truncate text-sm font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring">{name}</a>
                : <span className="block truncate text-sm font-medium">{name}</span>}
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                {/* Whose agent it is: always the same person in a local edition, so it isn't said. */}
                {isLocalEdition() ? null : agent.ownerResolved && agent.ownerUserId && !member && membersLoading ? <Skeleton className="h-4 w-16" />
                  : <span className="max-w-full truncate" title={`${t("Owner")}: ${owner}`}>{owner}</span>}
                {modelName && <span className="max-w-full truncate rounded bg-muted px-1.5 py-0.5" title={modelTitle} aria-label={modelTitle}>{modelName}</span>}
              </div>
            </div>
          </div>
          <div className="text-right tabular-nums">
            <span className="text-sm font-medium" title={agent.totalTokens.toLocaleString(locale)}>{formatUsageCount(agent.totalTokens)}</span>
            <div className="mt-1 flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground" title={t("{percent} of total token usage", { percent: shareLabel })}>
              <span className="hidden h-[3px] w-16 overflow-hidden rounded-full bg-muted @sm/agent:block" aria-hidden>
                <span className="block h-full bg-blue-500/80" style={{ width: `${Math.min(100, Math.max(0, (share ?? 0) * 100))}%` }} />
              </span>
              <span>{shareLabel}</span>
            </div>
          </div>
          <span className="text-right text-sm tabular-nums">{agentRunsAvailable && runs ? runs.total : "—"}</span>
          <ChevronRight className="size-3.5 text-muted-foreground group-open/usage:rotate-90" aria-hidden />
        </summary>
        <div className="mx-3 mb-4 rounded-lg bg-muted/35 p-4 @sm/agent:ml-[60px]">
          <dl className="grid grid-cols-2 gap-4 @sm/agent:grid-cols-[1fr_1fr_1.7fr]">
            <div><dt className="text-xs text-muted-foreground">{t("Input tokens")}</dt><dd className="mt-1 text-sm font-medium tabular-nums" title={agent.inputTokens.toLocaleString(locale)}>{formatUsageCount(agent.inputTokens)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{t("Output tokens")}</dt><dd className="mt-1 text-sm font-medium tabular-nums" title={agent.outputTokens.toLocaleString(locale)}>{formatUsageCount(agent.outputTokens)}</dd></div>
            <div className="col-span-2 min-w-0 @sm/agent:col-span-1"><dt className="text-xs text-muted-foreground">{t("Connection")}</dt><dd className="mt-1 break-words text-xs">{connection}</dd></div>
          </dl>
          {agent.slug && <div className="mt-3 flex flex-wrap gap-x-2 gap-y-1 border-t pt-2.5 text-[11px] text-muted-foreground"><span>{t("Agent ID")}</span><span className="break-all font-mono">@{displayAgentHandle(agent.slug)}</span></div>}
        </div>
      </details>
      {/* Keep failures visible even while the details are collapsed. */}
      {Boolean(runs?.errors || runs?.failedRuns || runs?.failedChats) && <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 pb-3 text-xs @sm/agent:pl-[60px]">
        {runs && runs.errors > 0 && <a href={errorHref} onClick={shellNavClick(errorHref)} title={t("View error traces")} className="text-rose-600 hover:underline focus-visible:outline-2 focus-visible:outline-ring dark:text-rose-400">{t("{n} err", { n: runs.errors })}</a>}
        {Boolean(runs?.failedRuns) && (logsHref
          ? <a href={logsHref} onClick={shellNavClick(logsHref)} title={t("View run history")} className="text-rose-600 hover:underline focus-visible:outline-2 focus-visible:outline-ring dark:text-rose-400">{t("{n} failed runs", { n: runs!.failedRuns! })}</a>
          : <span className="text-rose-600 dark:text-rose-400">{t("{n} failed runs", { n: runs!.failedRuns! })}</span>)}
        {/* A failed chat turn is only in its chat; another person's chat gets the count, no link. */}
        {Boolean(runs?.failedChats) && (failedChatHref
          ? <a href={failedChatHref} onClick={shellNavClick(failedChatHref)} title={t("Open the chat")} className="text-rose-600 hover:underline focus-visible:outline-2 focus-visible:outline-ring dark:text-rose-400">{t("{n} failed in chat", { n: runs!.failedChats! })}</a>
          : <span className="text-rose-600 dark:text-rose-400">{t("{n} failed in chat", { n: runs!.failedChats! })}</span>)}
      </div>}
    </div>
  );
}
