"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, Loader2, Plus, RefreshCw } from "lucide-react";
import { SubagentsIcon } from "@/components/icons/emblems";
import * as React from "react";

import { displayAgentHandle } from "@/lib/agents/handle-display";
import { SectionCard } from "@/components/shell/page-layout";
import type { Agent, RuntimeAgentsResponse } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";
import type { AgentEditorSave } from "../types";
import { AgentEditorError } from "./editor-error";

/**
 * Agent-detail "Subagents" tab. Pick other workspace agents this agent may
 * delegate to — each becomes an `agent-<slug>` tool the model can call with a
 * prompt (Mastra supervisor pattern). Runtime-only: serverless (API-lane) agents
 * can't be delegated to, and an agent can't be its own subagent.
 *
 * Only agents the member can RUN are offered (`can_run` — no admin override for
 * other members' private agents), the same rule the workspace attachment picker
 * uses: config is visible workspace-wide, but handing work to an agent is a run,
 * so delegating to a teammate's private agent would route around its access
 * grants. Slugs already saved stay listed even when restricted, so an
 * inherited pick is visible and removable rather than silently dropped.
 *
 * Saves the full `subagent_slugs` list (the runtime treats it as a replacement);
 * the other list fields are echoed back so a save never wipes them in a
 * transient editor state — same guard the Tools tab uses.
 *
 * The candidate list reads the SHARED `/api/agents` query the shell already
 * holds (`chatKeys.runtimeAgents`) rather than fetching its own copy. That
 * route is the most expensive one we have — six sequential legs (cloud host
 * status probe → runtime editor list → Supabase read → mirror upsert →
 * Supabase re-read → grants), measured at 6.8–10.4 s against a 14-agent
 * tenant, shipping ~280 KB of prompt text to render a ~1 KB list. Since
 * `AgentDetail` is itself rendered out of that same cached list, opening this
 * tab used to re-pay the whole thing for data already in memory. Same query
 * key = React Query dedupes and serves the cache instantly, then revalidates
 * in the background per the default 30 s staleTime.
 */

type Candidate = {
  slug: string;
  name: string;
  kind?: string;
  editorStatus?: string;
  canRun: boolean;
};

export function AgentSubagents({ agent, onSave }: { agent: Agent; onSave: AgentEditorSave }) {
  const t = useT();
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const saved = React.useMemo(() => agent.subagentSlugs ?? [], [agent.subagentSlugs]);
  const [selected, setSelected] = React.useState<string[]>(saved);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => setSelected(saved), [saved]);

  // Same key the shell's useRuntimeAgents uses — this mounts as a second
  // observer of one query, not a second request.
  const agentsQuery = useQuery({
    queryKey: chatKeys.runtimeAgents(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<RuntimeAgentsResponse>("/api/agents", { signal }),
  });

  const agents = React.useMemo<Candidate[]>(
    () =>
      (agentsQuery.data?.agents ?? [])
        .map((a) => ({
          slug: a.slug ?? "",
          name: a.name || a.slug || "",
          kind: a.kind ?? undefined,
          editorStatus: a.editor_status ?? undefined,
          // Absent on older payloads → treat as runnable, as elsewhere.
          canRun: a.can_run !== false,
        }))
        // Exclude self and serverless/API copies (runtime-only feature).
        .filter((a) => a.slug && a.slug !== agent.id && a.kind !== "serverless"),
    [agentsQuery.data, agent.id],
  );
  // `isLoading` is the no-cached-data case only, so arriving with a warm cache
  // renders the list on the first paint instead of flashing the spinner.
  const loading = agentsQuery.isLoading;
  const loadError =
    agentsQuery.error instanceof Error ? agentsQuery.error.message : null;

  // Subagents only — see the note on `AgentEditorSave`.
  const persist = React.useCallback(
    async (next: string[]) => {
      setSaving(true);
      setError(null);
      try {
        await onSave({ subagent_slugs: next });
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [onSave],
  );

  const toggle = React.useCallback(
    (slug: string) => {
      const next = selected.includes(slug)
        ? selected.filter((s) => s !== slug)
        : [...selected, slug];
      const prev = selected;
      setSelected(next);
      void persist(next).then((ok) => {
        if (!ok) setSelected(prev);
      });
    },
    [persist, selected],
  );

  const selectedSet = React.useMemo(() => new Set(selected), [selected]);
  // Offer only what this member may run; a restricted agent still shows while
  // it's saved so the pick can be reviewed and removed (unchecking drops it
  // from the list for good — it was never this member's to hand work to).
  const candidates = React.useMemo(
    () => agents.filter((a) => a.canRun || selectedSet.has(a.slug)),
    [agents, selectedSet],
  );
  // Surface selected slugs that no longer resolve to a live agent (deleted /
  // renamed) so they can be cleared rather than silently lingering. Checked
  // against every agent, not the offered subset — a restricted pick exists.
  //
  // Only meaningful once the list has actually loaded: an absent/failed fetch
  // leaves `agents` empty, which would otherwise indict EVERY saved pick as
  // dangling and offer a "Remove them" button that wipes valid ones.
  const danglingSelected = React.useMemo(
    () =>
      agentsQuery.data
        ? selected.filter((slug) => !agents.some((c) => c.slug === slug))
        : [],
    [agents, agentsQuery.data, selected],
  );

  return (
    <SectionCard
      title={
        selected.length > 0 ? t("Subagents · {count}", { count: selected.length }) : t("Subagents")
      }
      action={
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void agentsQuery.refetch()}
          disabled={agentsQuery.isFetching}
          aria-label={t("Refresh")}
        >
          <RefreshCw className={cn("size-3.5", agentsQuery.isFetching && "animate-spin")} />
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-xs leading-5 text-muted-foreground">
          {t("Let this agent delegate to other agents on this agent computer. Each selected agent becomes a tool it can hand a sub-task to and get a result back. Only agents on the agent computer that you can run are listed.")}
        </p>

        <AgentEditorError error={error} />

        {danglingSelected.length > 0 ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5 text-amber-700 dark:text-amber-300">
            {t("These selected subagents no longer exist:")}{" "}
            <span className="font-mono">{danglingSelected.join(", ")}</span>.{" "}
            <button
              type="button"
              className="underline underline-offset-2"
              onClick={() => {
                const next = selected.filter((s) => !danglingSelected.includes(s));
                const prev = selected;
                setSelected(next);
                void persist(next).then((ok) => !ok && setSelected(prev));
              }}
            >
              {t("Remove them")}
            </button>
          </div>
        ) : null}

        {loading && candidates.length === 0 ? (
          <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading agents…")}
          </div>
        ) : loadError ? (
          <div className="rounded-md border bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
            {t("Couldn't load the agent list ({error}).", { error: loadError })}
          </div>
        ) : candidates.length === 0 ? (
          <div className="rounded-lg border border-dashed bg-muted/10 p-8 text-center">
            <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted">
              <SubagentsIcon className="size-5 text-muted-foreground" />
            </div>
            <div className="mt-2 text-sm font-medium">{t("No other agents to delegate to")}</div>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
              {t("Create another agent on this agent computer first, then come back to let this one delegate to it.")}
            </p>
          </div>
        ) : (
          <div className="divide-y rounded-md border">
            {candidates.map((c) => {
              const on = selectedSet.has(c.slug);
              return (
                <button
                  key={c.slug}
                  type="button"
                  onClick={() => toggle(c.slug)}
                  disabled={saving}
                  className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-muted/40 disabled:opacity-60"
                >
                  <span
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded border",
                      on ? "border-foreground bg-foreground text-background" : "border-muted-foreground/40",
                    )}
                  >
                    {on ? <Check className="size-3.5" /> : <Plus className="size-3.5 text-muted-foreground" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{c.name}</div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">@{displayAgentHandle(c.slug)}</div>
                  </div>
                  {c.editorStatus && c.editorStatus !== "published" ? (
                    <Badge variant="outline" className="text-[10px]">{t(c.editorStatus)}</Badge>
                  ) : null}
                  {!c.canRun ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] text-muted-foreground"
                      title={t("You don't have access to run this agent")}
                    >
                      {t("No access")}
                    </Badge>
                  ) : null}
                  {on ? (
                    <Badge variant="outline" className="border-emerald-500/40 text-[10px] text-emerald-700 dark:text-emerald-400">
                      {t("Delegates")}
                    </Badge>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </SectionCard>
  );
}
