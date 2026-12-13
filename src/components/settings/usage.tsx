"use client";

import * as React from "react";
import { Moon } from "lucide-react";

import { useAgentAccessMembers } from "@/components/agents/use-agent-access-members";
import { useWorkspaceUsage } from "@/components/chat/hooks";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { UsageAgentTable, type AgentUsageRuns } from "./usage-agent-table";

/**
 * Audit → Overview. Token usage for the workspace's runtime agents (Mastra
 * Observability metrics, read live from the runtime — paused while it's scaled
 * to zero). Per-turn token counts come from the model; cost is Mastra's estimate
 * and is absent for codex/* subscription models.
 */

export type UsageRange = "1h" | "24h" | "7d" | "30d";

export function WorkspaceUsageSettings({
  range,
  refreshToken = 0,
  runs = null,
  runsByAgent,
  agentRunsAvailable = true,
}: {
  /** Controlled by the parent so the range picker drives this view. */
  range: UsageRange;
  /** Bump to force a re-fetch (the parent's shared refresh button). */
  refreshToken?: number;
  /** Agent run counts; null while loading. */
  runs?: { total: number; runtime: number } | null;
  agentRunsAvailable?: boolean;
  /** Per-agent run counts keyed by agent slug, merged into the breakdown table.
   *  `errors` counts error traces; `failedRuns` and `failedChats` count failed
   *  background runs and chat turns (control-plane truth), which cover abnormal
   *  deaths the trace lane misses. */
  runsByAgent?: Map<string, AgentUsageRuns>;
}) {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { data, loading, error, refresh } = useWorkspaceUsage(range);
  const { byId: members, loading: membersLoading } = useAgentAccessMembers(Boolean(data?.agents.length));

  // The parent's shared Refresh button bumps the token; the mount value is
  // skipped because the query fetches on its own.
  const lastRefreshToken = React.useRef(refreshToken);
  React.useEffect(() => {
    if (refreshToken === lastRefreshToken.current) return;
    lastRefreshToken.current = refreshToken;
    void refresh();
  }, [refreshToken, refresh]);

  return (
    <div className="@container/agent flex flex-col gap-4">
      {error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
          <span className="font-medium text-rose-700 dark:text-rose-300">{t("Failed to load:")}</span>{" "}
          <span className="text-muted-foreground">{error}</span>
        </div>
      ) : null}

      {data?.runtime.asleep ? (
        <div className="flex items-start gap-2 rounded-lg border bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">
          <Moon className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t("The agent computer is asleep, so its live metrics aren't included right now — they resume once it's awake.")}
          </span>
        </div>
      ) : null}
      {!agentRunsAvailable ? (
        <p className="text-xs text-muted-foreground">
          {t("Update the agent computer to see run counts for each agent.")}
        </p>
      ) : null}
      <UsageAgentTable
        key={`${workspaceSlug}:${range}`}
        agents={data?.agents ?? []}
        grandTotalTokens={data?.grandTotalTokens ?? null}
        totalRuns={runs?.total ?? null}
        members={members}
        membersLoading={membersLoading}
        runsByAgent={runsByAgent}
        agentRunsAvailable={agentRunsAvailable}
        workspaceSlug={workspaceSlug}
        range={range}
        loading={loading && !data}
      />
    </div>
  );
}
