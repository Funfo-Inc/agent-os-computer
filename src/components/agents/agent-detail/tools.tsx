"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, FileCode2, Plus, Puzzle } from "lucide-react";
import { McpIcon, ToolsIcon } from "@/components/icons/emblems";
import * as React from "react";
import { SectionCard } from "@/components/shell/page-layout";
import type { Agent } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n";
import { bundleDisplayCopy } from "@/lib/tools/bundle-display-copy";
import { toolDisplayCopy } from "@/lib/tools/display-copy";
import { agentsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";
import { buildWorkspaceToolGroups, firstPartyToolCatalog } from "../tool-data";
import {
  bundleIdsByTool,
  bundlesToOffer,
  groupAttachedTools,
  withBundle,
  withoutBundle,
} from "../tool-bundles";
import type { AgentEditorSave, CatalogTool, RuntimeMcpClient, ToolBundleInfo, ToolSourcesResponse } from "../types";
import { splitConfigList } from "../utils";
import { AgentEditorError } from "./editor-error";
import { AttachedBundleCard, AttachedToolCard } from "./tool-cards";
import { useMcpConnectForm } from "./use-mcp-connect-form";
import { ToolCatalog } from "./tool-catalog";

type ToolDialogId = "builtins" | "attached" | "catalog" | "connect" | "roadmap";

// Agent-admin tools act with the CHATTING user's permissions and are seeded
// onto platform-managed agents (the workspace 管理者); attaching them by hand
// from this screen is disabled. The runtime execution gate (requireActingScope)
// stays the real security boundary — this only keeps them out of the picker.
// The category check covers the loaded catalog; the id set backs add-by-ID
// while the catalog is unloaded (and a runtime older than the entries).
const ADMIN_TOOL_CATEGORY = "Agent admin";
const ADMIN_TOOL_IDS = new Set([
  "agent_list",
  "agent_get",
  "agent_create",
  "agent_update",
  "agent_share",
  "member_list",
  "skill_history",
  "agent_thread_fetch",
  "agent_assessment",
  "agent_eval",
  "agent_chat_list",
  "tool_catalog_list",
  "skill_library_list",
]);

// Tools that graduated out of the admin-only set: skill_upsert is a baseline
// tool every agent carries (DEFAULT_AGENT_BASE_TOOLS) and stays attachable
// from this screen. Newer runtimes categorize it "Skills", but a runtime on an
// older image still reports "Agent admin" — the id exemption keeps it visible
// either way.
const ADMIN_CATEGORY_EXEMPT_TOOL_IDS = new Set(["skill_upsert"]);

function isAdminTool(id: string, category?: string | null): boolean {
  if (ADMIN_CATEGORY_EXEMPT_TOOL_IDS.has(id)) return false;
  return ADMIN_TOOL_IDS.has(id) || category === ADMIN_TOOL_CATEGORY;
}

export function AgentToolsConnected({
  agent,
  onSave,
}: {
  agent: Agent;
  onSave: AgentEditorSave;
}) {
  const { locale, t } = useLocale();
  const apiFetch = useWorkspaceApi();
  const savedToolIds = React.useMemo(() => agent.toolNames ?? [], [agent.toolNames]);
  const savedMcpIds = React.useMemo(
    () => agent.mcpClientIds ?? [],
    [agent.mcpClientIds],
  );
  const [selectedToolIds, setSelectedToolIds] = React.useState<string[]>(savedToolIds);
  const [selectedMcpIds, setSelectedMcpIds] = React.useState<string[]>(savedMcpIds);
  const [advancedInput, setAdvancedInput] = React.useState("");
  const [activeToolPanel, setActiveToolPanel] = React.useState<ToolDialogId | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setSelectedToolIds(savedToolIds);
    setSelectedMcpIds(savedMcpIds);
  }, [savedMcpIds, savedToolIds]);

  // Workspace-level tool/MCP sources on a React Query cache: switching detail
  // tabs remounts this component, and a local-state fetch re-probed (and
  // flashed a loading status on every attached card) each time — cached, a
  // revisit renders the last-known statuses instantly and refreshes silently
  // in the background.
  const workspaceSlug = useWorkspaceSlug();
  const sourcesQuery = useQuery({
    queryKey: agentsKeys.workspaceTools(workspaceSlug ?? "current"),
    queryFn: async ({ signal }): Promise<ToolSourcesResponse> => {
      const res = await apiFetch("/api/agents/tools", { cache: "no-store", signal });
      if (!res.ok) throw new Error(`tools fetch ${res.status}`);
      return (await res.json()) as ToolSourcesResponse;
    },
  });
  const sources = sourcesQuery.data ?? null;
  const toolCatalog = React.useMemo<CatalogTool[]>(
    () =>
      (Array.isArray(sources?.firstPartyTools) ? sources.firstPartyTools : firstPartyToolCatalog)
        .map((tool) => ({ ...tool, ...toolDisplayCopy(tool.id, locale, tool) })),
    [sources, locale],
  );
  // Tools and skills that travel together (docs/tool-bundles.md): offered,
  // shown and removed as one item. Empty on an agent computer older than
  // bundles, and then the screen lists tools one by one as it always did.
  const toolBundles = React.useMemo<ToolBundleInfo[]>(
    () =>
      (Array.isArray(sources?.bundles) ? sources.bundles : []).map((bundle) => ({
        ...bundle,
        ...bundleDisplayCopy(bundle.id, locale, bundle),
      })),
    [sources, locale],
  );
  const bundleOfTool = React.useMemo(() => bundleIdsByTool(toolCatalog), [toolCatalog]);
  const bundleById = React.useMemo(
    () => new Map(toolBundles.map((bundle) => [bundle.id, bundle])),
    [toolBundles],
  );
  const mcpClients = React.useMemo<RuntimeMcpClient[]>(
    () => (Array.isArray(sources?.mcpClients) ? sources.mcpClients : []),
    [sources],
  );
  const sourcesOutdated = Boolean(sources?.runtimeOutdated);
  const httpAuthSupported = Boolean(sources?.capabilities?.mcpHttpAuth);
  // No data yet at all (first visit) — later refetches keep showing the
  // cached sources, so revisits never regress to a loading state.
  const sourcesLoading = sourcesQuery.isPending;
  // In-flight indicator for the manual Refresh control.
  const sourcesFetching = sourcesQuery.isFetching;
  const sourcesError = sourcesQuery.error
    ? sourcesQuery.error instanceof Error
      ? sourcesQuery.error.message
      : String(sourcesQuery.error)
    : null;
  const { refetch: refetchSources } = sourcesQuery;
  const loadSources = React.useCallback(async () => {
    await refetchSources();
  }, [refetchSources]);

  // What the agent computer actually built, when it reports it; the static
  // fallback list otherwise (older runtime image) — see buildWorkspaceToolGroups.
  const builtinGroups = React.useMemo(
    () => buildWorkspaceToolGroups(sources?.builtinTools),
    [sources?.builtinTools],
  );
  // Only the unconditional groups feed the "always available" badge — a group
  // that carries an `availability` note (e.g. the web-chat-only
  // self-management pair) is exactly the thing that isn't always available.
  const workspaceToolCount = builtinGroups.reduce(
    (count, group) => count + (group.availability ? 0 : group.tools.length),
    0,
  );
  const selectedToolSet = React.useMemo(() => new Set(selectedToolIds), [selectedToolIds]);
  const selectedMcpSet = React.useMemo(() => new Set(selectedMcpIds), [selectedMcpIds]);
  const catalogById = React.useMemo(() => {
    const map = new Map<string, CatalogTool>();
    for (const tool of toolCatalog) map.set(tool.id, tool);
    return map;
  }, [toolCatalog]);
  const mcpById = React.useMemo(() => {
    const map = new Map<string, RuntimeMcpClient>();
    for (const client of mcpClients) map.set(client.id, client);
    return map;
  }, [mcpClients]);
  // Only non-admin tools are offered in the picker; `catalogById` above stays
  // unfiltered so already-attached admin tools still render name/description
  // (and can be detached).
  const attachableCatalog = React.useMemo(
    () => toolCatalog.filter((tool) => !isAdminTool(tool.id, tool.category)),
    [toolCatalog],
  );
  // "Missing" is a verdict, so only the LOADED catalog may issue it: while the
  // sources fetch is in flight the status is "loading" (skeleton chip), and
  // after a fetch error it stays unknown (no badge — the error banner already
  // explains why statuses are unavailable).
  const missingStatusFor = React.useCallback(
    (known: boolean): boolean | "loading" => {
      if (sourcesLoading) return "loading";
      if (sourcesError) return false;
      return !known;
    },
    [sourcesLoading, sourcesError],
  );
  const attachedGroups = React.useMemo(
    () => groupAttachedTools(selectedToolIds, toolBundles, bundleOfTool),
    [bundleOfTool, selectedToolIds, toolBundles],
  );
  const bundleNames = React.useCallback(
    (ids: readonly string[]) => ids.map((id) => bundleById.get(id)?.label ?? id),
    [bundleById],
  );
  const attachedBundleItems = React.useMemo(
    () =>
      attachedGroups.bundles.map((group) => ({
        id: group.bundle.id,
        name: group.bundle.label,
        description: group.bundle.description,
        toolNames: group.toolIds.map((id) => toolDisplayCopy(id, locale, catalogById.get(id)).label),
        skillCount: group.bundle.skills.length,
        includes: bundleNames(group.bundle.includes),
        keptBy: bundleNames(group.keptBy),
      })),
    [attachedGroups, bundleNames, catalogById, locale],
  );
  const attachedToolItems = React.useMemo(
    () =>
      attachedGroups.tools.map(({ id, comesWith }) => {
        const display = toolDisplayCopy(id, locale, catalogById.get(id));
        return {
          id,
          name: display.label,
          description: display.description,
          missing: missingStatusFor(catalogById.has(id)),
          lockedReason:
            comesWith.length > 0 ? t("Comes with {bundles}", { bundles: bundleNames(comesWith).join(", ") }) : null,
        };
      }),
    [attachedGroups, bundleNames, catalogById, locale, missingStatusFor, t],
  );
  const attachedMcpItems = React.useMemo(
    () =>
      selectedMcpIds.map((id) => ({
        id,
        name: mcpById.get(id)?.name ?? id,
        description: mcpById.get(id)?.description ?? null,
        missing: missingStatusFor(mcpById.has(id)),
      })),
    [mcpById, missingStatusFor, selectedMcpIds],
  );
  // A bundled tool is offered through its bundle, never on its own.
  const unselectedCatalog = React.useMemo(
    () =>
      attachableCatalog.filter(
        (tool) => !selectedToolSet.has(tool.id) && !(tool.bundle && bundleById.has(tool.bundle)),
      ),
    [attachableCatalog, bundleById, selectedToolSet],
  );
  const offeredBundles = React.useMemo(
    () => bundlesToOffer(selectedToolIds, toolBundles, bundleOfTool),
    [bundleOfTool, selectedToolIds, toolBundles],
  );
  const unselectedMcpClients = React.useMemo(
    () => mcpClients.filter((client) => !selectedMcpSet.has(client.id)),
    [mcpClients, selectedMcpSet],
  );

  const openToolDialog = React.useCallback(
    (panel: Extract<ToolDialogId, "catalog" | "connect"> = "catalog") => {
      setActiveToolPanel(panel);
      setError(null);
      void loadSources();
    },
    [loadSources],
  );

  // Tools and MCP clients only — see the note on `AgentEditorSave`.
  const save = React.useCallback(
    async (nextToolIds = selectedToolIds, nextMcpIds = selectedMcpIds) => {
      setSaving(true);
      setError(null);
      try {
        await onSave({
          tool_names: nextToolIds,
          mcp_client_ids: nextMcpIds,
        });
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [onSave, selectedMcpIds, selectedToolIds],
  );

  const attachCatalogTool = React.useCallback(
    (toolId: string) => {
      const nextToolIds = selectedToolIds.includes(toolId)
        ? selectedToolIds
        : [...selectedToolIds, toolId];
      setSelectedToolIds(nextToolIds);
      setActiveToolPanel(null);
      void save(nextToolIds, selectedMcpIds).then((saved) => {
        if (!saved) setSelectedToolIds(selectedToolIds);
      });
    },
    [save, selectedMcpIds, selectedToolIds],
  );

  const attachCatalogToolBundle = React.useCallback(
    (toolIds: string[]) => {
      const missing = toolIds.filter((id) => !selectedToolIds.includes(id));
      if (missing.length === 0) {
        setActiveToolPanel(null);
        return;
      }
      const nextToolIds = [...selectedToolIds, ...missing];
      setSelectedToolIds(nextToolIds);
      setActiveToolPanel(null);
      void save(nextToolIds, selectedMcpIds).then((saved) => {
        if (!saved) setSelectedToolIds(selectedToolIds);
      });
    },
    [save, selectedMcpIds, selectedToolIds],
  );

  const attachBundle = React.useCallback(
    (bundle: ToolBundleInfo) => {
      const nextToolIds = withBundle(selectedToolIds, bundle, toolBundles, bundleOfTool);
      setSelectedToolIds(nextToolIds);
      setActiveToolPanel(null);
      void save(nextToolIds, selectedMcpIds).then((saved) => {
        if (!saved) setSelectedToolIds(selectedToolIds);
      });
    },
    [bundleOfTool, save, selectedMcpIds, selectedToolIds, toolBundles],
  );

  const removeBundle = React.useCallback(
    (bundleId: string) => {
      const bundle = bundleById.get(bundleId);
      if (!bundle) return;
      const nextToolIds = withoutBundle(selectedToolIds, bundle, toolBundles, bundleOfTool);
      setSelectedToolIds(nextToolIds);
      void save(nextToolIds, selectedMcpIds).then((saved) => {
        if (!saved) setSelectedToolIds(selectedToolIds);
      });
    },
    [bundleById, bundleOfTool, save, selectedMcpIds, selectedToolIds, toolBundles],
  );

  const attachMcpClient = React.useCallback(
    (clientId: string) => {
      const nextMcpIds = selectedMcpIds.includes(clientId)
        ? selectedMcpIds
        : [...selectedMcpIds, clientId];
      setSelectedMcpIds(nextMcpIds);
      setActiveToolPanel(null);
      void save(selectedToolIds, nextMcpIds).then((saved) => {
        if (!saved) setSelectedMcpIds(selectedMcpIds);
      });
    },
    [save, selectedMcpIds, selectedToolIds],
  );

  const addAdvancedToolIds = React.useCallback(() => {
    const ids = splitConfigList(advancedInput);
    if (ids.length === 0) return;
    const blocked = ids.filter((id) => isAdminTool(id, catalogById.get(id)?.category));
    if (blocked.length > 0) {
      setError(
        t("Agent admin tools can't be attached from this screen: {ids}", {
          ids: blocked.join(", "),
        }),
      );
      return;
    }
    const nextToolIds = [...selectedToolIds];
    for (const id of ids) {
      if (!nextToolIds.includes(id)) nextToolIds.push(id);
    }
    setSelectedToolIds(nextToolIds);
    setAdvancedInput("");
    setActiveToolPanel(null);
    void save(nextToolIds, selectedMcpIds).then((saved) => {
      if (!saved) setSelectedToolIds(selectedToolIds);
    });
  }, [advancedInput, catalogById, save, selectedMcpIds, selectedToolIds, t]);

  const {
    connecting,
    connectMcp,
    mcpId,
    setMcpId,
    mcpName,
    setMcpName,
    mcpDescription,
    setMcpDescription,
    mcpTransport,
    setMcpTransport,
    mcpServerName,
    setMcpServerName,
    mcpCommand,
    setMcpCommand,
    mcpArgs,
    setMcpArgs,
    mcpEnv,
    setMcpEnv,
    mcpUrl,
    setMcpUrl,
    mcpAuthMethod,
    setMcpAuthMethod,
    mcpHeaders,
    setMcpHeaders,
    mcpOauthScope,
    setMcpOauthScope,
    mcpOauthClientId,
    setMcpOauthClientId,
    mcpOauthClientSecret,
    setMcpOauthClientSecret,
  } = useMcpConnectForm({
    agentSlug: agent.id,
    selectedMcpIds,
    selectedToolIds,
    save,
    loadSources,
    setSelectedMcpIds,
    setError,
    onConnected: () => setActiveToolPanel(null),
  });

  return (
    <>
      <SectionCard
        title={t("Tools · {count} attached", {
          count: attachedBundleItems.length + attachedToolItems.length + attachedMcpItems.length,
        })}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => openToolDialog("catalog")}>
              <Plus className="mr-1 size-4" />
              {t("Add tool")}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <AgentEditorError error={error} />

          {attachedBundleItems.length + attachedToolItems.length + attachedMcpItems.length > 0 ? (
            <div className="grid gap-2 @md:grid-cols-2">
              {attachedBundleItems.map((bundle) => (
                <AttachedBundleCard
                  key={`bundle:${bundle.id}`}
                  item={bundle}
                  onRemove={() => removeBundle(bundle.id)}
                />
              ))}

              {attachedMcpItems.map((client) => (
                <AttachedToolCard
                  key={`mcp:${client.id}`}
                  item={client}
                  kind="mcp"
                  onRemove={() => {
                    const nextMcpIds = selectedMcpIds.filter((item) => item !== client.id);
                    setSelectedMcpIds(nextMcpIds);
                    void save(selectedToolIds, nextMcpIds).then((saved) => {
                      if (!saved) setSelectedMcpIds(selectedMcpIds);
                    });
                  }}
                />
              ))}

              {attachedToolItems.map((tool) => (
                <AttachedToolCard
                  key={`tool:${tool.id}`}
                  item={tool}
                  kind="tool"
                  onRemove={() => {
                    const nextToolIds = selectedToolIds.filter((item) => item !== tool.id);
                    setSelectedToolIds(nextToolIds);
                    void save(nextToolIds, selectedMcpIds).then((saved) => {
                      if (!saved) setSelectedToolIds(selectedToolIds);
                    });
                  }}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed bg-muted/10 p-8 text-center">
              <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted">
                <ToolsIcon className="size-5 text-muted-foreground" />
              </div>
              <div className="mt-2 text-sm font-medium">
                {t("No optional tools attached")}
              </div>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                {t("This agent already has its built-in agent computer tools. Add optional tools from the catalog or connect an MCP server when it needs extra abilities.")}
              </p>
              <div className="mt-3 flex justify-center gap-2">
                <Button size="sm" onClick={() => openToolDialog("catalog")}>
                  <Puzzle className="mr-1 size-4" />
                  {t("Browse catalog")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => openToolDialog("connect")}>
                  <McpIcon className="mr-1 size-4" />
                  {t("Connect MCP")}
                </Button>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setActiveToolPanel("builtins")}
            className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/10 p-3 text-left transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span className="flex items-center gap-2 text-xs text-muted-foreground">
              <FileCode2 className="size-3.5" />
              {t("Built-in agent computer tools")}
            </span>
            <span className="flex items-center gap-2">
              <Badge variant="outline">
                {t("{count} always available", { count: workspaceToolCount })}
              </Badge>
              <ChevronRight className="size-3.5 text-muted-foreground" />
            </span>
          </button>

          {sourcesError ? (
            <div className="rounded-md border bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
              {t("Tool catalog unavailable ({error}). You can still add tools by ID or connect an MCP server.", {
                error: sourcesError,
              })}
            </div>
          ) : null}
        </div>
      </SectionCard>

      <Dialog
        open={Boolean(activeToolPanel)}
        onOpenChange={(next) => {
          if (!next) setActiveToolPanel(null);
        }}
      >
        <DialogContent className={cn(
          "@container flex max-h-[90svh] w-[min(1000px,94vw)] max-w-none flex-col gap-0 overflow-hidden p-0",
          activeToolPanel === "catalog" && "h-[min(760px,90svh)]",
          activeToolPanel === "connect" && "w-[min(720px,94vw)]",
        )}>
          <DialogHeader className="shrink-0 border-b px-5 py-5 pr-12">
            {activeToolPanel === "connect" ? (
              <Button type="button" variant="ghost" size="sm" className="mb-2 -ml-2 w-fit text-muted-foreground" onClick={() => openToolDialog("catalog")}>
                <ArrowLeft className="size-3.5" />{t("Back to tools")}
              </Button>
            ) : null}
            <DialogTitle className="text-lg font-semibold tracking-tight">
              {activeToolPanel === "builtins" ? t("Built-in tools") : activeToolPanel === "connect" ? t("Connect MCP") : t("Add tools")}
            </DialogTitle>
            <DialogDescription className="mt-1 leading-5">
              {activeToolPanel === "builtins"
                ? t("These tools come with every agent — never attached or detached by hand. None of them pauses for approval; agents are instructed to confirm before deleting anything you did not ask for.")
                : activeToolPanel === "connect"
                  ? t("Connect a server to give this agent access to its tools.")
                  : t("Give {name} new tools and skills.", { name: agent.name })}
            </DialogDescription>
          </DialogHeader>

          {activeToolPanel === "catalog" ? (
            <ToolCatalog
              bundles={offeredBundles}
              catalog={unselectedCatalog}
              catalogById={catalogById}
              clients={unselectedMcpClients}
              hasMcpClients={mcpClients.length > 0}
              loading={sourcesLoading}
              fetching={sourcesFetching}
              sourcesError={sourcesError}
              outdated={sourcesOutdated}
              error={error}
              saving={saving}
              onRefresh={() => void loadSources()}
              onConnect={() => openToolDialog("connect")}
              onAddBundle={attachBundle}
              onAddTool={attachCatalogTool}
              onAddTools={attachCatalogToolBundle}
              onAddClient={attachMcpClient}
              advanced={
                <details className="border-t pt-4">
                  <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                    {t("Advanced: add by tool ID")}
                  </summary>
                  <div className="mt-3 space-y-3">
                    <p className="text-xs leading-5 text-muted-foreground">
                      {t("Agent admin tools are managed through the agent computer's admin agent and can't be attached here.")}
                    </p>
                    <textarea
                      aria-label={t("Advanced: add by tool ID")}
                      value={advancedInput}
                      onChange={(event) => setAdvancedInput(event.target.value)}
                      placeholder={t("one tool id per line")}
                      className="min-h-20 w-full rounded-lg border bg-background px-3 py-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <div className="flex justify-end">
                      <Button type="button" size="sm" variant="secondary" onClick={addAdvancedToolIds} disabled={saving || !advancedInput.trim()}>{t("Add IDs")}</Button>
                    </div>
                  </div>
                </details>
              }
            />
          ) : (
            <div className="@container min-h-0 flex-1 overflow-auto">
              <div className="space-y-4 p-5">
                <AgentEditorError error={error} />

                {activeToolPanel === "connect" ? (
                  <div className="space-y-4">
                    <div className="rounded-md border bg-muted/10 p-3 text-xs leading-5 text-muted-foreground">
                      {t("Connect a server that exposes extra tools to this agent. Use HTTP when the server is hosted, or stdio when it runs as a local command.")}
                    </div>
                    <div className="grid gap-3 @md:grid-cols-2">
                      <label className="space-y-1.5 text-sm">
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("Connection ID")}
                        </span>
                        <Input
                          value={mcpId}
                          onChange={(event) => setMcpId(event.target.value)}
                          placeholder="github-docs"
                        />
                      </label>
                      <label className="space-y-1.5 text-sm">
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("Display name")}
                        </span>
                        <Input
                          value={mcpName}
                          onChange={(event) => setMcpName(event.target.value)}
                          placeholder="GitHub docs"
                        />
                      </label>
                    </div>
                    <label className="space-y-1.5 text-sm">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("Description")}
                      </span>
                      <Input
                        value={mcpDescription}
                        onChange={(event) => setMcpDescription(event.target.value)}
                        placeholder="What tools does this server provide?"
                      />
                    </label>
                    <div className="grid gap-3 @md:grid-cols-2">
                      <label className="space-y-1.5 text-sm">
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("Transport")}
                        </span>
                        <select
                          value={mcpTransport}
                          onChange={(event) =>
                            setMcpTransport(event.target.value as "stdio" | "http")
                          }
                          className="h-9 w-full rounded-md border bg-background px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        >
                          <option value="stdio">stdio command</option>
                          <option value="http">HTTP URL</option>
                        </select>
                      </label>
                      <label className="space-y-1.5 text-sm">
                        <span className="text-xs font-medium text-muted-foreground">
                          {t("Server namespace")}
                        </span>
                        <Input
                          value={mcpServerName}
                          onChange={(event) => setMcpServerName(event.target.value)}
                          placeholder="defaults to connection ID"
                        />
                      </label>
                    </div>
                    {mcpTransport === "stdio" ? (
                      <>
                        <label className="space-y-1.5 text-sm">
                          <span className="text-xs font-medium text-muted-foreground">
                            {t("Command")}
                          </span>
                          <Input
                            value={mcpCommand}
                            onChange={(event) => setMcpCommand(event.target.value)}
                            placeholder="npx"
                          />
                        </label>
                        <label className="space-y-1.5 text-sm">
                          <span className="text-xs font-medium text-muted-foreground">
                            {t("Args")}
                          </span>
                          <Input
                            value={mcpArgs}
                            onChange={(event) => setMcpArgs(event.target.value)}
                            placeholder="-y @modelcontextprotocol/server-filesystem /tmp"
                          />
                        </label>
                        <label className="space-y-1.5 text-sm">
                          <span className="text-xs font-medium text-muted-foreground">
                            {t("Env vars")}
                          </span>
                          <textarea
                            value={mcpEnv}
                            onChange={(event) => setMcpEnv(event.target.value)}
                            placeholder="API_KEY=value"
                            className="min-h-20 w-full rounded-md border bg-background px-3 py-2 font-mono text-xs shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          />
                        </label>
                      </>
                    ) : (
                      <>
                        <label className="space-y-1.5 text-sm">
                          <span className="text-xs font-medium text-muted-foreground">
                            {t("MCP HTTP URL")}
                          </span>
                          <Input
                            value={mcpUrl}
                            onChange={(event) => setMcpUrl(event.target.value)}
                            placeholder="https://example.com/mcp"
                          />
                        </label>
                        {httpAuthSupported ? (
                          <>
                            <div className="space-y-1.5">
                              <span className="text-xs font-medium text-muted-foreground">
                                {t("Authentication")}
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {(
                                  [
                                    ["none", t("None")],
                                    ["headers", t("Secret headers")],
                                    ["oauth", t("OAuth (sign in)")],
                                  ] as Array<["none" | "headers" | "oauth", string]>
                                ).map(([method, label]) => (
                                  <Button
                                    key={method}
                                    type="button"
                                    size="sm"
                                    variant={mcpAuthMethod === method ? "secondary" : "outline"}
                                    onClick={() => setMcpAuthMethod(method)}
                                  >
                                    {label}
                                  </Button>
                                ))}
                              </div>
                            </div>
                            {mcpAuthMethod === "headers" ? (
                              <label className="space-y-1.5 text-sm">
                                <span className="text-xs font-medium text-muted-foreground">
                                  {t("Secret headers (one per line, e.g. Authorization: Bearer …)")}
                                </span>
                                <textarea
                                  value={mcpHeaders}
                                  onChange={(event) => setMcpHeaders(event.target.value)}
                                  placeholder={"Authorization: Bearer sk-…"}
                                  className="min-h-16 w-full rounded-md border bg-background px-3 py-2 font-mono text-xs shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                                />
                              </label>
                            ) : null}
                            {mcpAuthMethod === "oauth" ? (
                              <div className="space-y-2 rounded-md border bg-muted/10 p-3">
                                <p className="text-xs leading-5 text-muted-foreground">
                                  {t("After connecting you'll be sent to the provider to approve access. Tokens are stored by Agent OS and refreshed automatically.")}
                                </p>
                                <details className="text-sm">
                                  <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                                    {t("Advanced (optional): scope, pre-registered client")}
                                  </summary>
                                  <div className="mt-2 grid gap-2 @md:grid-cols-3">
                                    <label className="space-y-1">
                                      <span className="text-xs font-medium text-muted-foreground">{t("Scope")}</span>
                                      <Input
                                        value={mcpOauthScope}
                                        onChange={(event) => setMcpOauthScope(event.target.value)}
                                        placeholder="read write"
                                      />
                                    </label>
                                    <label className="space-y-1">
                                      <span className="text-xs font-medium text-muted-foreground">{t("Client ID")}</span>
                                      <Input
                                        value={mcpOauthClientId}
                                        onChange={(event) => setMcpOauthClientId(event.target.value)}
                                      />
                                    </label>
                                    <label className="space-y-1">
                                      <span className="text-xs font-medium text-muted-foreground">{t("Client secret")}</span>
                                      <Input
                                        type="password"
                                        value={mcpOauthClientSecret}
                                        onChange={(event) => setMcpOauthClientSecret(event.target.value)}
                                      />
                                    </label>
                                  </div>
                                  <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                                    {t("Leave these empty for most servers — the client is registered automatically. Fill them in only if the provider gave you credentials.")}
                                  </p>
                                </details>
                              </div>
                            ) : null}
                          </>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}

                {activeToolPanel === "builtins" ? (
                  <div className="grid gap-3 @md:grid-cols-2">
                    {builtinGroups.map((group) => {
                      const Icon = group.icon;
                      return (
                        <div key={group.title} className="rounded-lg border p-3">
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <Icon className="size-4 text-muted-foreground" />
                            {t(group.title)}
                          </div>
                          {group.availability ? (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {t(group.availability)}
                            </p>
                          ) : null}
                          <ul className="mt-2 space-y-1.5">
                            {group.tools.map((tool) => (
                              <li
                                key={tool.id}
                                className="flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="min-w-0 truncate text-foreground">
                                  {t(tool.label)}
                                </span>
                                {group.availability ? null : (
                                  <Badge variant="outline" className="h-5 shrink-0 text-[10px]">
                                    {tool.approval === "always"
                                      ? t("Approval")
                                      : tool.approval === "sensitive"
                                        ? t("Approval if sensitive")
                                        : t("Allow")}
                                  </Badge>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {activeToolPanel === "connect" ? (
            <DialogFooter className="bg-muted/20 px-4 py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setActiveToolPanel(null)}
              >
                {t("Cancel")}
              </Button>
              <Button type="button" size="sm" onClick={connectMcp} disabled={connecting || saving}>
                {connecting ? t("Connecting...") : t("Connect and attach")}
              </Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
