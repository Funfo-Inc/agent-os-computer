"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import toast from "react-hot-toast";

import { readToolInstallResult, requestToolInstall } from "@/lib/api/runtime-tool-install-client";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { integrationsKeys } from "@/lib/query/keys";
import { INSTALL_POLL_INTERVAL_MS, isInstallStage, type InstallProgress, type InstallStage, type RuntimeTool, type RuntimeToolsPayload } from "@/components/integrations/runtime-tool-card";

// Mirror the agent editor's save signal so the chat sidebar + runtime agent
// hooks refetch /api/agents. Used after installs/uninstalls that create or
// delete an auto-managed agent (e.g. the Lark agent for lark-cli).
function notifyAgentsChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("agent-os:agent-saved"));
}

export function useRuntimeToolsInstall(enabled: boolean) {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const t = useT();
  const runtimeToolsKey = React.useMemo(
    () => integrationsKeys.runtimeTools(workspaceSlug),
    [workspaceSlug],
  );
// Seed "true" so the initial probe reads as loading from the very first
// render. The cheap `probe=0` catalog fetch lands with every tool at
// `installed: null`; without this seed those cards would flash "Status
// unknown" in the gap before the real `dpkg-query` probe kicks in. Cleared
// in `loadTools`' `finally` once the first probe settles.
const [toolsProbeLoading, setToolsProbeLoading] = React.useState(enabled);
const [installProgress, setInstallProgress] = React.useState<InstallProgress>({
  state: "idle",
});
// Key of the tool currently being uninstalled, or `null`. Uninstall is a
// plain JSON request (no SSE stages) so a single "which tool" flag is
// enough to drive the per-card spinner + disable the rest.
const [uninstallingKey, setUninstallingKey] = React.useState<string | null>(null);

const fetchTools = React.useCallback(
  async (shouldProbe: boolean, signal?: AbortSignal) => {
    const endpoint = shouldProbe
      ? "/api/integrations/runtime-tools"
      : "/api/integrations/runtime-tools?probe=0";
    const res = await apiFetch(endpoint, {
      cache: "no-store",
      signal,
    });
    const body = (await res.json().catch(() => ({}))) as RuntimeToolsPayload & {
      error?: string;
    };
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
    return body;
  },
  [apiFetch],
);

const loadTools = React.useCallback(
  async (signal?: AbortSignal, options: { probe?: boolean } = {}) => {
    const shouldProbe = options.probe ?? true;
    if (shouldProbe) setToolsProbeLoading(true);
    try {
      const body = await fetchTools(shouldProbe, signal);
      if (!signal?.aborted) {
        if (shouldProbe) {
          queryClient.setQueryData(runtimeToolsKey, body);
        } else {
          // A `probe=0` refresh only knows about install rows — every tool
          // arrives with `installed: null`. Merge it over the cached payload
          // so the fresh `installing` state lands without clobbering the
          // last real probe's `installed`/`missingPackages` (otherwise every
          // OTHER card flips to "Status unknown" while one tool installs).
          queryClient.setQueryData(
            runtimeToolsKey,
            (prev: RuntimeToolsPayload | undefined): RuntimeToolsPayload => {
              if (!prev) return body;
              const prevByKey = new Map(prev.tools.map((tool) => [tool.key, tool]));
              return {
                ...body,
                probe: prev.probe ?? body.probe,
                tools: body.tools.map((tool) => {
                  const prevTool = prevByKey.get(tool.key);
                  return prevTool
                    ? {
                        ...tool,
                        installed: prevTool.installed,
                        missingPackages: prevTool.missingPackages,
                      }
                    : tool;
                }),
              };
            },
          );
        }
      }
      return body;
    } catch (err) {
      if ((err as { name?: string }).name !== "AbortError") {
        console.error("[integrations] runtime tools load failed", err);
      }
    } finally {
      // Skip for an aborted request: cleanup (StrictMode remount, nav away)
      // aborts the old probe after a replacement set loading=true — clearing
      // here would flip every card to "Status unknown" mid-probe.
      if (shouldProbe && !signal?.aborted) setToolsProbeLoading(false);
    }
  },
  [fetchTools, queryClient, runtimeToolsKey],
);

const toolsQuery = useQuery({
  queryKey: runtimeToolsKey,
  enabled,
  refetchOnWindowFocus: false,
  // This `queryFn` is only the cheap `probe=0` catalog fetch; the real
  // `dpkg-query` status arrives via `loadTools`' `setQueryData` write
  // below. Pin the catalog as fresh and skip the on-mount refetch so a
  // background re-run of this `queryFn` can never land *after* the probe
  // and clobber real install state back to `installed: null`.
  staleTime: Infinity,
  refetchOnMount: false,
  queryFn: ({ signal }) => fetchTools(false, signal),
});
const toolsData = toolsQuery.data ?? null;
const toolsLoading = toolsQuery.isLoading || toolsQuery.isFetching;
const toolsError = toolsQuery.error instanceof Error ? toolsQuery.error.message : null;

// A full probe exec the detect command on the runtime; it fails (probe.ok ===
// false) whenever the runtime is briefly unreachable — most commonly mid
// redeploy from a plan change (the Browser install bumps the compute plan, which
// forces a Recreate) or a cold wake. That state is transient and self-heals, so
// rather than stranding the user on an error until they refresh, auto-retry the
// probe a few times. `probeRetrying` lets the UI show a calm "updating" hint
// instead of the raw error while we wait it out.
const [probeRetrying, setProbeRetrying] = React.useState(false);
const probeAttemptsRef = React.useRef(0);
const MAX_PROBE_RETRIES = 5;
React.useEffect(() => {
  if (!enabled) return;
  const probe = toolsData?.probe;
  const failed = Boolean(probe && probe.ok === false && !probe.skipped);
  if (!failed) {
    probeAttemptsRef.current = 0;
    setProbeRetrying(false);
    return;
  }
  if (probeAttemptsRef.current >= MAX_PROBE_RETRIES) {
    // Gave the runtime enough time; treat as a genuine failure so the UI
    // surfaces the error + manual retry instead of spinning forever.
    setProbeRetrying(false);
    return;
  }
  setProbeRetrying(true);
  const handle = window.setTimeout(() => {
    probeAttemptsRef.current += 1;
    void loadTools(undefined, { probe: true });
  }, 6000);
  return () => window.clearTimeout(handle);
}, [enabled, toolsData?.probe, loadTools]);

// Two-phase load: render the catalog instantly from the cheap `probe=0`
// query above, then enrich with the real `dpkg-query` probe. Wait for the
// catalog query to settle before firing the probe so its `setQueryData`
// write always lands last — firing both in parallel lets a slow catalog
// response overwrite real status with `installed: null`, stranding cards on
// "Status unknown".
React.useEffect(() => {
  if (!enabled || !toolsQuery.isSuccess) return;
  const ac = new AbortController();
  void loadTools(ac.signal, { probe: true });
  return () => ac.abort();
}, [enabled, toolsQuery.isSuccess, loadTools]);

// Re-attach `installProgress` to whatever the server reports as in
// flight. Without this, a page reload during an install would leave the
// local "running" state cleared (we just mounted) but the Install button
// *also* re-enabled — that's the duplicate-click trap we're closing.
//
// We only seed from the server when:
//   - We aren't already driving a local SSE for this tool (`running`
//     state owns the stage feed, server polling is a fallback).
//   - The local terminal state (`success`/`error`) hasn't been displayed
//     yet for the just-finished install; the next `loadTools` clears it.
React.useEffect(() => {
  if (!enabled) return;
  const tools = toolsData?.tools;
  if (!tools) return;
  const activeServerInstall = tools.find((tool) => tool.installing);
  if (activeServerInstall && activeServerInstall.installing) {
    const stage = isInstallStage(activeServerInstall.installing.stage)
      ? (activeServerInstall.installing.stage as InstallStage)
      : "detect";
    setInstallProgress((prev) => {
      // Local SSE wins — its stage is more accurate than the snapshot
      // taken at the last DB heartbeat. We only seed when there's no
      // running install in this session, or when the server reports a
      // different tool than the one we think is running.
      if (
        prev.state === "running" &&
        prev.toolKey === activeServerInstall.key
      ) {
        return prev;
      }
      return {
        state: "running",
        toolKey: activeServerInstall.key,
        stage,
      };
    });
    return;
  }
  // No server-side install in flight. If our local progress is still
  // "running" but the server has no row for it, the install must have
  // finished out-of-band (other tab, network blip). Drop back to idle so
  // the button re-enables.
  setInstallProgress((prev) => {
    if (prev.state !== "running") return prev;
    const stillRunningLocally = tools.some(
      (tool) => tool.key === prev.toolKey && tool.installing,
    );
    return stillRunningLocally ? prev : { state: "idle" };
  });
}, [enabled, toolsData]);

// While any tool is installing — either driven by our local SSE or
// reported by the server — keep polling the runtime-tools endpoint so
// the stage label tracks reality. `probe=0` skips the dpkg-query exec
// and just refreshes the install rows; the cheap fast path.
React.useEffect(() => {
  if (!enabled) return;
  const anyInstalling =
    installProgress.state === "running" ||
    (toolsData?.tools?.some((tool) => tool.installing) ?? false);
  if (!anyInstalling) return;
  const handle = window.setInterval(() => {
    void loadTools(undefined, { probe: false });
  }, INSTALL_POLL_INTERVAL_MS);
  return () => window.clearInterval(handle);
}, [enabled, installProgress.state, loadTools, toolsData]);

// Kicks off an install for a single tool. The
// happy-path flow is: stage events → result event → re-fetch tool list to
// pick up the new `installed: true`. On error we leave the UI in
// `installProgress.state === "error"` so the user can see what went wrong
// before the next click resets it.
const installTool = React.useCallback(
  async (
    tool: RuntimeTool,
    options?: { createAgent?: boolean; upgradePlan?: boolean; update?: boolean },
  ) => {
    const failedMessage = options?.update
      ? 'Failed to update "{tool}": {error}'
      : 'Failed to install "{tool}": {error}';
    if (installProgress.state === "running") return;
    setInstallProgress({ state: "running", toolKey: tool.key, stage: "detect" });
    try {
      const res = await requestToolInstall(apiFetch, tool.key, options);
      // 409 means another install is already running for this (tenant,
      // tool) — most commonly a second tab or a stale click after reload.
      // Don't kick off a duplicate; attach to the existing install by
      // mirroring its server-reported stage. The poll effect below keeps
      // the stage label fresh until the install completes.
      if (res.status === 409) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string;
          installing?: {
            id: string;
            stage: string | null;
            startedAt: string;
            startedBy: string | null;
          };
        };
        const stage = isInstallStage(body.installing?.stage)
          ? (body.installing!.stage as InstallStage)
          : "detect";
        setInstallProgress({ state: "running", toolKey: tool.key, stage });
        void loadTools(undefined, { probe: false });
        toast(
          t('"{tool}" is already installing in another tab.', {
            tool: tool.label,
          }),
        );
        return;
      }
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}) as { error?: string });
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const result = await readToolInstallResult(res.body, (stage) => {
        if (isInstallStage(stage)) setInstallProgress({ state: "running", toolKey: tool.key, stage });
      });
      if (result.ok) {
        setInstallProgress({
          state: "success",
          toolKey: tool.key,
          alreadyInstalled: result.alreadyInstalled,
        });
        // Refresh with the real package probe so `installed` flips to true
        // instead of being overwritten by the cheap catalog-only fetch.
        void loadTools(undefined, { probe: true });
        // lark-cli (and any future agent-creating tool) publishes a new agent
        // on install; refresh the sidebar agent list without a page reload.
        notifyAgentsChanged();
        // Success is surfaced by the install dialog (and the card status dot);
        // no toast here to avoid double feedback. The error path below keeps
        // its toast as a safety net for installs the user backgrounded.
      } else {
        setInstallProgress({
          state: "error",
          toolKey: tool.key,
          stage: result.stage,
          error: result.error,
        });
        toast.error(
          t(failedMessage, {
            tool: tool.label,
            error: result.error,
          }),
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setInstallProgress({ state: "error", toolKey: tool.key, error: message });
      toast.error(
        t(failedMessage, {
          tool: tool.label,
          error: message,
        }),
      );
    }
  },
  [apiFetch, installProgress.state, loadTools, t],
);

// Tears down a single installed tool. Plain JSON round-trip (no SSE) since
// uninstall is quick; on success we re-probe so the card flips back to
// "Not installed". One uninstall at a time, mirroring `installTool`.
const uninstallTool = React.useCallback(
  async (tool: RuntimeTool) => {
    if (uninstallingKey) return;
    setUninstallingKey(tool.key);
    try {
      const res = await apiFetch(
        `/api/integrations/runtime-tools/${encodeURIComponent(tool.key)}/uninstall`,
        { method: "POST" },
      );
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        alreadyUninstalled?: boolean;
      };
      if (!res.ok || body.ok === false) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      // Re-probe so `installed` flips to false instead of being overwritten
      // by the cheap catalog-only fetch.
      await loadTools(undefined, { probe: true });
      // Some tools (e.g. lark-cli) delete their auto-created agent on
      // uninstall. The chat sidebar's agent list is a separate query
      // (`chatKeys.runtimeAgents`) that won't know about it, so nudge the
      // runtime/chat agent hooks to refetch /api/agents — same event the
      // agent editor dispatches after a save.
      notifyAgentsChanged();
      toast.success(t('"{tool}" uninstalled.', { tool: tool.label }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      toast.error(
        t('Failed to uninstall "{tool}": {error}', {
          tool: tool.label,
          error: message,
        }),
      );
    } finally {
      setUninstallingKey(null);
    }
  },
  [apiFetch, loadTools, t, uninstallingKey],
);

  return {
    toolsData,
    toolsLoading,
    toolsProbeLoading,
    toolsError,
    probeRetrying,
    installProgress,
    uninstallingKey,
    loadTools,
    installTool,
    uninstallTool,
  };
}
