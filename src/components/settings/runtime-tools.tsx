"use client";

import { SettingsPage, SettingsRefreshButton } from "@/components/settings/settings-page";

import * as React from "react";
import { Toaster } from "@/components/ui/toaster";
import { AlertTriangle, Loader2 } from "lucide-react";

import { ToolsIcon } from "@/components/icons/emblems";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import {
  RuntimeToolCard,
  type RuntimeTool,
} from "@/components/integrations/runtime-tool-card";
import { RuntimeToolInstallDialog } from "@/components/integrations/runtime-tool-install-dialog";
import { useRuntimeToolsInstall } from "@/components/integrations/use-runtime-tools-install";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";

/**
 * Settings → CLI tools: the workspace-admin surface for genuine CLI installs
 * from the runtime tool catalog (`cli: true`, e.g. lark-cli — install /
 * uninstall, live install progress). Activation-style tools (Browser, GBP)
 * are excluded; their specialist cards in the gallery drive the same flow.
 * This page is the durable home that tool-gated cards (e.g. the Lark
 * connect card) deep-link to at `/settings/cli-tools`.
 *
 * Installs here are binary + skills only — never the managed specialist
 * agent. Adding the specialist is the Specialists hub's job ("Add to team"),
 * which drives the same install stream with `createAgent: true`.
 */
export function RuntimeToolsSettings() {
  const t = useT();
  // Install/uninstall mutate the shared runtime, so the API restricts them to
  // owners/admins; mirror that here. While the role is still resolving (null)
  // the actions stay disabled so members never see them flash enabled.
  const { activeRole } = useActiveWorkspace();
  const canManageTools = activeRole === "owner" || activeRole === "admin";
  // The install dialog owns all progress/result/error UI for CLI-backed
  // tools. We track which tool it's acting on so it can render the right
  // label.
  const [installDialogTool, setInstallDialogTool] =
    React.useState<RuntimeTool | null>(null);
  const [installDialogOpen, setInstallDialogOpen] = React.useState(false);
  // Whether the dialog's run is an Update (reinstall at the latest release)
  // rather than a first install; the same stream, different copy.
  const [installDialogUpdate, setInstallDialogUpdate] = React.useState(false);

  const {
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
  } = useRuntimeToolsInstall(true);

  const startInstall = React.useCallback(
    (tool: RuntimeTool, update: boolean) => {
      void installTool(tool, { createAgent: false, update });
    },
    [installTool],
  );

  const handleInstall = React.useCallback(
    (tool: RuntimeTool, update = false) => {
      setInstallDialogTool(tool);
      setInstallDialogUpdate(update);
      setInstallDialogOpen(true);
      startInstall(tool, update);
    },
    [startInstall],
  );

  // Genuine CLI installs only — activation-style tools (Browser, GBP) are
  // driven from their specialist cards in the gallery, not listed here.
  const tools = (toolsData?.tools ?? []).filter((tool) => tool.cli);
  const probeError =
    toolsData?.probe?.ok === false ? toolsData?.probe?.error ?? null : null;
  const probeUpdating = probeError !== null && probeRetrying;
  const statusLoading = toolsProbeLoading;
  const busy = installProgress.state === "running" || uninstallingKey !== null;
  const isRefreshing = toolsLoading || toolsProbeLoading;
  const handleRefresh = React.useCallback(() => void loadTools(), [loadTools]);

  return (
    <SettingsPage
      title={t("CLI")}
      description={
        // A local edition also has Settings → Providers, which lists the
        // Codex and Claude Code on the person's own computer. This page is
        // about the copies inside the agent computer, so it says which is which.
        isLocalEdition()
          ? t(
              "Optional command-line tools installed inside the agent computer, for every agent to use. They are separate from the Codex and Claude Code on this computer itself, which are under Providers.",
            )
          : t("Optional command-line tools installed on this agent computer. Installing one makes it available to every agent in this agent computer.")
      }
      width="catalog"
      actions={<SettingsRefreshButton onClick={handleRefresh} loading={isRefreshing} />}
    >
      <Toaster toastOptions={{ duration: 5000 }} />

      <RuntimeToolInstallDialog
        open={installDialogOpen}
        onOpenChange={setInstallDialogOpen}
        tool={installDialogTool}
        progress={installProgress}
        update={installDialogUpdate}
        onRetry={
          installDialogTool
            ? () => startInstall(installDialogTool, installDialogUpdate)
            : undefined
        }
      />

      {activeRole === "member" ? (
        <p className="rounded-xl border bg-muted/20 px-5 py-4 text-sm text-muted-foreground">
          {t("Only an agent computer owner or admin can install or uninstall CLI tools.")}
        </p>
      ) : null}

      {toolsError ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" />
          <span>{toolsError}</span>
        </div>
      ) : null}

      {probeUpdating ? (
        <div className="flex items-start gap-2 rounded-lg border border-muted-foreground/20 bg-muted/40 p-3 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
          <span>
            {t(
              "Agent computer is updating — install status will refresh automatically in a moment.",
            )}
          </span>
        </div>
      ) : null}

      {!probeUpdating && probeError && !probeRetrying ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-4 shrink-0" />
          <span>
            {t(
              "Could not detect installed tools right now. Install actions are still available but progress may be inaccurate. ({error})",
              { error: probeError },
            )}
          </span>
        </div>
      ) : null}

      {toolsLoading && tools.length === 0 ? (
        <div className="grid gap-4 @xl/agent:grid-cols-2">
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
          <Skeleton className="h-44 w-full rounded-xl" />
        </div>
      ) : tools.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border bg-card p-8 text-center text-sm text-muted-foreground">
          <ToolsIcon className="size-5" />
          {t("No tools available yet.")}
        </div>
      ) : (
        <div className="grid gap-4 @xl/agent:grid-cols-2">
          {tools.map((tool) => (
            <RuntimeToolCard
              key={tool.key}
              tool={tool}
              statusLoading={statusLoading}
              progress={
                installProgress.state !== "idle" &&
                installProgress.toolKey === tool.key
                  ? installProgress
                  : null
              }
              busy={busy}
              uninstalling={uninstallingKey === tool.key}
              canManage={canManageTools}
              onInstall={() => handleInstall(tool)}
              onUninstall={() => void uninstallTool(tool)}
              onUpdate={() => handleInstall(tool, true)}
              updating={
                installDialogUpdate &&
                installDialogTool?.key === tool.key &&
                installProgress.state === "running"
              }
            />
          ))}
        </div>
      )}
    </SettingsPage>
  );
}
