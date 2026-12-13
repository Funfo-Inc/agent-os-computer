"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  GraduationCap,
  Loader2,
  Package,
  Plus,
  Upload,
  Users,
} from "lucide-react";
import * as React from "react";

import {
  CapabilityPageShell,
  CapabilitySearchBox,
  matchesQuery,
} from "@/components/audit/audit-inbox-pages";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import type { RuntimeAgentRow, RuntimeAgentsResponse } from "@/components/shell/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";

/**
 * The Agent Plugins page: the workspace's installed Agent Plugins
 * (https://agent-plugins.org — a plugin bundles skills + MCP servers as one
 * installable directory) framed as expertise the team can learn. Installing
 * lands the plugin in the workspace; the "Who should learn this?" picker then
 * attaches its skill ids / MCP client to the chosen agents through the normal
 * `skill_names` / `mcp_client_ids` lists — the sibling motion to the Talent
 * pool's "Hire" (new team member vs. teaching the team you have).
 */

// Mirrors PLUGIN_BUNDLE_MAX_COMPRESSED_BYTES in the runtime and the proxy's
// pre-check — reject locally before paying for an upload that would 413.
const MAX_PLUGIN_ZIP_BYTES = 10 * 1024 * 1024;

type PluginSummary = {
  name: string;
  version: string | null;
  description: string | null;
  installedAt: string | null;
  skillIds: string[];
  mcpClientId: string | null;
  warnings: string[];
};

type InstallReport = {
  plugin?: { name?: string };
  skills?: Array<{ id?: string }>;
  skippedSkills?: Array<{ dirName?: string; reason?: string }>;
  mcp?:
    | { clientId?: string; servers?: string[]; skippedServers?: Array<{ name?: string; reason?: string }> }
    | { skipped?: string }
    | null;
  warnings?: string[];
  error?: string;
};

function parsePluginList(value: unknown): PluginSummary[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const row = entry as Record<string, unknown>;
    if (typeof row.name !== "string" || !row.name) return [];
    return [
      {
        name: row.name,
        version: typeof row.version === "string" ? row.version : null,
        description: typeof row.description === "string" ? row.description : null,
        installedAt: typeof row.installedAt === "string" ? row.installedAt : null,
        skillIds: Array.isArray(row.skillIds)
          ? row.skillIds.filter((id): id is string => typeof id === "string")
          : [],
        mcpClientId: typeof row.mcpClientId === "string" ? row.mcpClientId : null,
        warnings: Array.isArray(row.warnings)
          ? row.warnings.filter((w): w is string => typeof w === "string")
          : [],
      },
    ];
  });
}

function useInstalledPlugins() {
  const apiFetch = useWorkspaceApi();
  const [plugins, setPlugins] = React.useState<PluginSummary[]>([]);
  const [runtimeOutdated, setRuntimeOutdated] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [nonce, setNonce] = React.useState(0);

  React.useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      // The list is proxied through the tenant runtime, which 502s briefly
      // while waking from scale-to-zero — retry a few times like the other
      // capability pages before surfacing an error.
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        try {
          const res = await apiFetch("/api/agents/plugins", {
            cache: "no-store",
            signal: controller.signal,
          });
          const body = (await res.json().catch(() => ({}))) as {
            plugins?: unknown;
            runtimeOutdated?: boolean;
            error?: string;
          };
          if (!res.ok) throw new Error(body.error ?? `plugins ${res.status}`);
          if (cancelled) return;
          setPlugins(parsePluginList(body.plugins));
          setRuntimeOutdated(body.runtimeOutdated === true);
          setError(null);
          setLoading(false);
          return;
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          if (attempt === 5) {
            setError(err instanceof Error ? err.message : String(err));
            setLoading(false);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, Math.min(1200 * attempt, 4000)));
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [apiFetch, nonce]);

  const reload = React.useCallback(() => setNonce((n) => n + 1), []);
  return { plugins, runtimeOutdated, loading, error, reload };
}

/** An agent "knows" a plugin when every skill id (and the MCP client, if the
 *  plugin ships one) is present on its lists. */
function agentKnowsPlugin(row: RuntimeAgentRow, plugin: PluginSummary): boolean {
  if (plugin.skillIds.length === 0 && !plugin.mcpClientId) return false;
  const skills = new Set(row.skill_names ?? []);
  const mcps = new Set(row.mcp_client_ids ?? []);
  return (
    plugin.skillIds.every((id) => skills.has(id)) &&
    (!plugin.mcpClientId || mcps.has(plugin.mcpClientId))
  );
}

export function AgentPluginsPage() {
  const t = useT();
  const { activeRole } = useActiveWorkspace();
  const canManage = activeRole === "owner" || activeRole === "admin";
  const { plugins, runtimeOutdated, loading, error, reload } = useInstalledPlugins();
  const workspaceSlug = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const [search, setSearch] = React.useState("");
  const [installOpen, setInstallOpen] = React.useState(false);
  const [detailName, setDetailName] = React.useState<string | null>(null);

  // Same key the shell's agent hooks use — a second observer of the cached
  // query, not a second request (that route is the most expensive one).
  const agentsQuery = useQuery({
    queryKey: chatKeys.runtimeAgents(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    queryFn: ({ signal }) => fetchJson<RuntimeAgentsResponse>("/api/agents", { signal }),
  });
  const agents = React.useMemo(
    () =>
      (agentsQuery.data?.agents ?? []).filter(
        (row) => row.slug && row.kind !== "serverless",
      ),
    [agentsQuery.data],
  );

  const filtered = React.useMemo(
    () =>
      plugins.filter((plugin) =>
        matchesQuery([plugin.name, plugin.description ?? "", ...plugin.skillIds], search),
      ),
    [plugins, search],
  );

  const detail = detailName
    ? plugins.find((plugin) => plugin.name === detailName) ?? null
    : null;

  return (
    <>
      <div className="mx-auto w-full max-w-5xl px-2 py-2 sm:px-6 sm:py-4">
        <CapabilityPageShell
          title="Installed plugins"
          subtitle=""
          count={plugins.length}
          loading={loading}
          error={error}
          reload={reload}
          action={
            canManage && plugins.length > 0 && !runtimeOutdated ? (
              <Button size="sm" className="gap-1.5" onClick={() => setInstallOpen(true)}>
                <Plus className="size-3.5" />
                {t("Install plugin")}
              </Button>
            ) : null
          }
          toolbar={
            plugins.length > 0 ? (
              <CapabilitySearchBox
                value={search}
                onChange={setSearch}
                placeholder="Search expertise"
                matches={filtered.length}
                total={plugins.length}
              />
            ) : null
          }
          empty={
            <section className="overflow-hidden rounded-2xl border bg-background">
              <div className="px-6 py-10 text-center sm:px-10 sm:py-12">
                <div className="mx-auto flex size-14 items-center justify-center rounded-2xl border bg-muted/30 shadow-xs">
                  <Package className="size-6 text-foreground/75" aria-hidden="true" />
                </div>
                <h2 className="mt-5 text-xl font-semibold tracking-tight">
                  {t("Give your agents new capabilities")}
                </h2>
                <p className="mx-auto mt-2 max-w-md text-balance text-sm leading-relaxed text-muted-foreground">
                  {t("Install a plugin once, then choose which agents learn its skills and tools.")}
                </p>
                {/* The shell replaces its children with this empty state. */}
                {runtimeOutdated ? (
                  <p className="mx-auto mt-6 flex max-w-md items-center justify-center gap-2 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="size-4 shrink-0" />
                    {t("The agent computer is too old for plugins. Update the agent computer to enable Agent Plugins.")}
                  </p>
                ) : canManage ? (
                  <div className="mt-6">
                    <Button className="gap-2" onClick={() => setInstallOpen(true)}>
                      <Plus className="size-4" />
                      {t("Install plugin")}
                    </Button>
                    <p className="mt-2.5 text-xs text-muted-foreground">
                      {t("Plugin .zip file · up to 10 MB")}
                    </p>
                  </div>
                ) : (
                  <p className="mx-auto mt-6 max-w-md text-xs leading-relaxed text-muted-foreground">
                    {t("Only agent computer owners and admins can install or uninstall expertise.")}
                  </p>
                )}
              </div>
              <ol className="grid gap-6 border-t bg-muted/15 p-6 sm:grid-cols-2 sm:gap-8 sm:px-8">
                <li className="flex gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background">
                    <Upload className="size-4 text-muted-foreground" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-sm font-medium">{t("1. Add a plugin")}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {t("Upload a plugin file with the skills and tools you need.")}
                    </p>
                  </div>
                </li>
                <li className="flex gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background">
                    <Users className="size-4 text-muted-foreground" aria-hidden="true" />
                  </span>
                  <div>
                    <h3 className="text-sm font-medium">{t("2. Choose agents")}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {t("Choose who learns it. You can change this anytime.")}
                    </p>
                  </div>
                </li>
              </ol>
            </section>
          }
        >
          {runtimeOutdated ? (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
              <AlertTriangle className="size-4 shrink-0" />
              {t("The agent computer is too old for plugins. Update the agent computer to enable Agent Plugins.")}
            </div>
          ) : null}

          {filtered.map((plugin) => {
            const learnedBy = agents.filter((row) => agentKnowsPlugin(row, plugin)).length;
            return (
              <button
                key={plugin.name}
                type="button"
                onClick={() => setDetailName(plugin.name)}
                className="group flex w-full items-center gap-3 rounded-lg border bg-background p-3 text-left transition-colors hover:bg-muted/40"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                  <Package className="size-4 text-muted-foreground" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{plugin.name}</span>
                    {plugin.version ? (
                      <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
                        v{plugin.version}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    {plugin.skillIds.length > 0 ? (
                      <span>{t("Skills · {count}", { count: String(plugin.skillIds.length) })}</span>
                    ) : null}
                    {plugin.mcpClientId ? <span>{t("MCP server")}</span> : null}
                    <span>
                      {learnedBy > 0
                        ? t("Learned by {count} agents", { count: String(learnedBy) })
                        : t("No agent has learned this yet")}
                    </span>
                  </div>
                  {plugin.description ? (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {plugin.description}
                    </p>
                  ) : null}
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </button>
            );
          })}
        </CapabilityPageShell>
      </div>

      {/* Dialogs must stay mounted when the page shell shows its empty state. */}
      {detail ? (
        <PluginDetailDialog
          plugin={detail}
          agents={agents}
          agentsLoading={agentsQuery.isLoading}
          canManage={canManage}
          onClose={() => setDetailName(null)}
          onUninstalled={() => {
            setDetailName(null);
            reload();
          }}
        />
      ) : null}

      <InstallPluginDialog
        open={installOpen}
        onOpenChange={setInstallOpen}
        onInstalled={(name) => {
          reload();
          setInstallOpen(false);
          if (name) setDetailName(name);
        }}
      />
    </>
  );
}

/** Detail dialog: what the plugin contains, plus the "Who should learn this?"
 *  picker that attaches/detaches its skills + MCP client per agent. */
function PluginDetailDialog({
  plugin,
  agents,
  agentsLoading,
  canManage,
  onClose,
  onUninstalled,
}: {
  plugin: PluginSummary;
  agents: RuntimeAgentRow[];
  agentsLoading: boolean;
  canManage: boolean;
  onClose: () => void;
  onUninstalled: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  // Optimistic per-agent overrides on top of the (30s-stale) shared agent
  // query, so a toggle reads back immediately.
  const [overrides, setOverrides] = React.useState<Record<string, boolean>>({});
  const [pendingSlug, setPendingSlug] = React.useState<string | null>(null);
  const [teachError, setTeachError] = React.useState<string | null>(null);
  const [confirmingUninstall, setConfirmingUninstall] = React.useState(false);
  const [uninstalling, setUninstalling] = React.useState(false);
  const [uninstallError, setUninstallError] = React.useState<string | null>(null);

  const teachable = plugin.skillIds.length > 0 || Boolean(plugin.mcpClientId);
  // Teaching is an agent edit, so each row is gated by that agent's own
  // can_edit — a member may teach their own agents without being an admin.
  const candidates = agents.filter((row) => row.can_edit !== false);

  const knows = React.useCallback(
    (row: RuntimeAgentRow) => overrides[row.slug ?? ""] ?? agentKnowsPlugin(row, plugin),
    [overrides, plugin],
  );

  const toggle = React.useCallback(
    async (row: RuntimeAgentRow) => {
      const slug = row.slug;
      if (!slug || pendingSlug) return;
      const learn = !knows(row);
      const skills = new Set(row.skill_names ?? []);
      const mcps = new Set(row.mcp_client_ids ?? []);
      for (const id of plugin.skillIds) {
        if (learn) skills.add(id);
        else skills.delete(id);
      }
      if (plugin.mcpClientId) {
        if (learn) mcps.add(plugin.mcpClientId);
        else mcps.delete(plugin.mcpClientId);
      }
      setPendingSlug(slug);
      setTeachError(null);
      setOverrides((prev) => ({ ...prev, [slug]: learn }));
      try {
        // Full-list replacement semantics: echo tool_names so a save never
        // wipes it — same guard every agent-detail tab applies.
        const res = await apiFetch(`/api/agents/${encodeURIComponent(slug)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slug,
            skill_names: Array.from(skills),
            mcp_client_ids: Array.from(mcps),
            tool_names: row.tool_names ?? [],
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(body.error ?? `save failed ${res.status}`);
        window.dispatchEvent(new Event("agent-os:agent-saved"));
        void queryClient.invalidateQueries({ queryKey: chatKeys.runtimeAgents(workspaceSlug) });
      } catch (err) {
        setOverrides((prev) => {
          const next = { ...prev };
          delete next[slug];
          return next;
        });
        setTeachError(err instanceof Error ? err.message : String(err));
      } finally {
        setPendingSlug(null);
      }
    },
    [apiFetch, knows, pendingSlug, plugin, queryClient, workspaceSlug],
  );

  const uninstall = React.useCallback(async () => {
    setUninstalling(true);
    setUninstallError(null);
    try {
      const res = await apiFetch(`/api/agents/plugins/${encodeURIComponent(plugin.name)}`, {
        method: "DELETE",
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `uninstall failed ${res.status}`);
      window.dispatchEvent(new Event("agent-os:agent-saved"));
      void queryClient.invalidateQueries({ queryKey: chatKeys.runtimeAgents(workspaceSlug) });
      onUninstalled();
    } catch (err) {
      setUninstallError(err instanceof Error ? err.message : String(err));
      setUninstalling(false);
    }
  }, [apiFetch, onUninstalled, plugin.name, queryClient, workspaceSlug]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] w-[min(640px,92vw)] max-w-none flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Package className="size-4 text-muted-foreground" />
            <span className="truncate">{plugin.name}</span>
            {plugin.version ? (
              <Badge variant="outline" className="font-mono text-[10px]">
                v{plugin.version}
              </Badge>
            ) : null}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {plugin.description ?? plugin.name}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div>
            <div className="text-xs font-medium text-muted-foreground">{t("Contents")}</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {plugin.skillIds.map((id) => (
                <Badge key={id} variant="secondary" className="font-mono text-[10px]">
                  {id}
                </Badge>
              ))}
              {plugin.mcpClientId ? (
                <Badge variant="outline" className="font-mono text-[10px]">
                  {t("MCP server")} · {plugin.mcpClientId}
                </Badge>
              ) : null}
              {!teachable ? (
                <span className="text-xs text-muted-foreground">
                  {t("This plugin installed no usable skills or servers.")}
                </span>
              ) : null}
            </div>
          </div>

          {plugin.warnings.length > 0 ? (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5 text-amber-700 dark:text-amber-300">
              {plugin.warnings.join(" ")}
            </div>
          ) : null}

          {teachable ? (
            <div>
              <div className="text-sm font-medium">{t("Who should learn this?")}</div>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {t(
                  "Toggle an agent to teach it this expertise — its skills and tools attach immediately. Toggle off to remove them.",
                )}
              </p>
              {teachError ? (
                <div className="mt-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {teachError}
                </div>
              ) : null}
              {agentsLoading && candidates.length === 0 ? (
                <div className="mt-2 flex items-center gap-2 p-3 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  {t("Loading agents…")}
                </div>
              ) : (
                <div className="mt-2 divide-y rounded-md border">
                  {candidates.map((row) => {
                    const on = knows(row);
                    const pending = pendingSlug === row.slug;
                    return (
                      <button
                        key={row.slug}
                        type="button"
                        onClick={() => void toggle(row)}
                        disabled={pendingSlug !== null}
                        className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-muted/40 disabled:opacity-60"
                      >
                        <span
                          className={cn(
                            "flex size-5 shrink-0 items-center justify-center rounded border",
                            on
                              ? "border-foreground bg-foreground text-background"
                              : "border-muted-foreground/40",
                          )}
                        >
                          {pending ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : on ? (
                            <Check className="size-3.5" />
                          ) : (
                            <Plus className="size-3.5 text-muted-foreground" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">
                            {row.name || row.slug}
                          </div>
                          <div className="truncate font-mono text-[11px] text-muted-foreground">
                            {row.slug}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 border-t px-5 py-3">
          {canManage ? (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={confirmingUninstall ? "destructive" : "outline"}
                onClick={() => {
                  if (!confirmingUninstall) {
                    setConfirmingUninstall(true);
                    return;
                  }
                  void uninstall();
                }}
                disabled={uninstalling}
                className="gap-1.5"
              >
                {uninstalling ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {uninstalling
                  ? t("Uninstalling…")
                  : confirmingUninstall
                    ? t("Uninstall this expertise?")
                    : t("Uninstall")}
              </Button>
              {confirmingUninstall && !uninstalling ? (
                <span className="text-xs text-muted-foreground">
                  {t(
                    "Removes its skills and tool servers from every agent that learned them, then deletes the plugin.",
                  )}
                </span>
              ) : null}
            </div>
          ) : (
            <span />
          )}
          {uninstallError ? (
            <span className="text-xs text-destructive">{uninstallError}</span>
          ) : null}
          <Button size="sm" variant="outline" onClick={onClose}>
            {t("Close")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Install dialog: drop / choose a plugin zip, upload, then hand off to the
 *  detail dialog for the "Who should learn this?" step. */
function InstallPluginDialog({
  open,
  onOpenChange,
  onInstalled,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInstalled: (pluginName: string | null) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<InstallReport | null>(null);

  const reset = React.useCallback(() => {
    setDragActive(false);
    setUploading(false);
    setError(null);
    setReport(null);
  }, []);

  const install = React.useCallback(
    async (file: File) => {
      setError(null);
      if (!/\.zip$/i.test(file.name)) {
        setError(t("Please choose a plugin .zip file."));
        return;
      }
      if (file.size > MAX_PLUGIN_ZIP_BYTES) {
        setError(t("This file is larger than the 10 MB limit."));
        return;
      }
      setUploading(true);
      try {
        const form = new FormData();
        form.append("file", file);
        // No Content-Type header — the browser sets the multipart boundary.
        const res = await apiFetch("/api/agents/plugins", { method: "POST", body: form });
        const body = (await res.json().catch(() => ({}))) as InstallReport;
        if (!res.ok) throw new Error(body.error ?? `install failed ${res.status}`);
        setReport(body);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setUploading(false);
      }
    },
    [apiFetch, t],
  );

  const skippedLines = React.useMemo(() => {
    if (!report) return [];
    const lines: string[] = [];
    for (const entry of report.skippedSkills ?? []) {
      if (entry.dirName && entry.reason) lines.push(`${entry.dirName}: ${entry.reason}`);
    }
    const mcp = report.mcp;
    if (mcp && "skipped" in mcp && mcp.skipped) lines.push(`mcp.json: ${mcp.skipped}`);
    if (mcp && "skippedServers" in mcp) {
      for (const entry of mcp.skippedServers ?? []) {
        if (entry.name && entry.reason) lines.push(`${entry.name}: ${entry.reason}`);
      }
    }
    lines.push(...(report.warnings ?? []));
    return lines;
  }, [report]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="w-[min(520px,92vw)] max-w-none">
        <DialogHeader>
          <DialogTitle>{t("Install plugin")}</DialogTitle>
          <DialogDescription>
            {t(
              "Upload a plugin file. You'll choose which agents learn it next.",
            )}
          </DialogDescription>
        </DialogHeader>

        {report ? (
          <div className="mx-5 mb-5 mt-3 space-y-3">
            <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
              <Check className="size-4 shrink-0" />
              {t("Plugin installed")}
            </div>
            <div className="text-xs text-muted-foreground">
              {t("Skills installed: {count}", {
                count: String((report.skills ?? []).length),
              })}
              {report.mcp && "clientId" in report.mcp && report.mcp.clientId
                ? ` · ${t("MCP server")}`
                : ""}
            </div>
            {skippedLines.length > 0 ? (
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5 text-amber-700 dark:text-amber-300">
                {skippedLines.map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                onClick={() => {
                  const name = report.plugin?.name ?? null;
                  reset();
                  onInstalled(name);
                }}
                className="gap-1.5"
              >
                <GraduationCap className="size-3.5" />
                {t("Choose who learns it")}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragActive(false);
                const file = event.dataTransfer.files?.[0];
                if (file) void install(file);
              }}
              className={cn(
                "mx-5 mb-5 mt-3 flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center transition-colors",
                dragActive ? "border-primary bg-primary/5" : "bg-muted/10",
              )}
            >
              {uploading ? (
                <>
                  <Loader2 className="size-5 animate-spin text-muted-foreground" />
                  <div className="text-sm text-muted-foreground">{t("Uploading…")}</div>
                </>
              ) : (
                <>
                  <Upload className="size-5 text-muted-foreground" />
                  <div className="text-sm text-muted-foreground">
                    {t("Drop a plugin .zip here, or browse")}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {t("Choose a file")}
                  </Button>
                  <p className="text-xs text-muted-foreground">{t("Plugin .zip file · up to 10 MB")}</p>
                </>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void install(file);
                }}
              />
            </div>
            {error ? (
              <div role="alert" className="mx-5 mb-5 flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertTriangle className="size-4 shrink-0" />
                {error}
              </div>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
