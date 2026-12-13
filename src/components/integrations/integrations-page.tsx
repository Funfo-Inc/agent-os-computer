"use client";

import * as React from "react";
import { Toaster } from "@/components/ui/toaster";
import { AlertTriangle, Loader2, RefreshCw, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ConceptMark } from "@/components/agent-art/agent-avatar";
import { type RuntimeTool } from "@/components/integrations/runtime-tool-card";
import {
  RuntimeToolInstallDialog,
  type InstallSpecialist,
} from "@/components/integrations/runtime-tool-install-dialog";
import { useRuntimeToolsInstall } from "@/components/integrations/use-runtime-tools-install";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { SpecialistGallery } from "@/components/integrations/specialist-hub";

export function IntegrationsPage({
  category = null,
  specialist = null,
}: {
  /** When set, only show specialists in this category (driven by the nav). */
  category?: string | null;
  /** When set (`?specialist=<slug>`), that specialist's sheet opens on arrival. */
  specialist?: string | null;
} = {}) {
  const t = useT();
  // Fresh CLI installs mutate the shared runtime, so the API restricts them
  // to owners/admins; the gallery mirrors that so members are asked to get
  // the CLI installed instead of hitting a 403. Null (still resolving) counts
  // as "can't" so the gate never flashes open.
  const { activeRole } = useActiveWorkspace();
  const canInstallCli = activeRole === "owner" || activeRole === "admin";
  const [search, setSearch] = React.useState("");
  const searchRef = React.useRef<HTMLInputElement>(null);
  const clearSearch = () => {
    setSearch("");
    searchRef.current?.focus();
  };
  // The install dialog owns all progress/result/error UI for CLI-backed
  // specialists (Lark, Browser). We track which tool it's acting on so it can
  // render the right label.
  const [installDialogTool, setInstallDialogTool] =
    React.useState<RuntimeTool | null>(null);
  const [installDialogOpen, setInstallDialogOpen] = React.useState(false);
  const [installConfiguring, setInstallConfiguring] = React.useState(false);
  // Opt-in compute-plan upgrade (Browser). Reset on every new confirm so a
  // previous "yes" can never carry silently into the next install.
  const [upgradePlan, setUpgradePlan] = React.useState(false);
  // The specialist the current install is adding — every install on this page
  // comes from the gallery, and the dialog frames the flow as adding that
  // specialist (the CLI is an implementation detail).
  const [installSpecialist, setInstallSpecialist] =
    React.useState<InstallSpecialist | null>(null);

  const {
    toolsData,
    toolsLoading,
    toolsProbeLoading,
    toolsError,
    probeRetrying,
    installProgress,
    loadTools,
    installTool,
  } = useRuntimeToolsInstall(true);

  // Adding a specialist always creates the caller's own instance
  // (`createAgent: true`); the agent-less binary install lives in Settings →
  // CLI tools, not here.
  const startInstall = React.useCallback(
    (tool: RuntimeTool) => {
      setInstallConfiguring(false);
      void installTool(tool, { createAgent: true, upgradePlan });
    },
    [installTool, upgradePlan],
  );

  const handleInstall = React.useCallback(
    (tool: RuntimeTool) => {
      setInstallDialogTool(tool);
      setInstallDialogOpen(true);
      setUpgradePlan(false);
      // Fresh install (or unknown state): ask before touching the shared
      // runtime — the dialog's confirm step waits for an explicit Install
      // click. Already installed: nothing new lands on the runtime, so start
      // right away (the stream just runs the per-member post-install).
      if (tool.installed !== true) {
        setInstallConfiguring(true);
        return;
      }
      startInstall(tool);
    },
    [startInstall],
  );

  // The specialist gallery hands off CLI-provisioned specialists by tool key;
  // resolve it to the runtime tool and drive the existing install flow.
  const handleInstallCli = React.useCallback(
    (toolKey: string, specialist: InstallSpecialist) => {
      const tool = toolsData?.tools.find((x) => x.key === toolKey);
      if (!tool) return;
      setInstallSpecialist(specialist);
      handleInstall(tool);
    },
    [toolsData?.tools, handleInstall],
  );

  // The hire this page started, while it runs: once its dialog is sent to the
  // background, the gallery card is what still shows it ("Adding…").
  const hiringSlug =
    installSpecialist &&
    installDialogTool &&
    installProgress.state === "running" &&
    installProgress.toolKey === installDialogTool.key
      ? installSpecialist.slug
      : null;

  const probeError =
    toolsData?.probe?.ok === false ? toolsData?.probe?.error ?? null : null;
  const probeUpdating = probeError !== null && probeRetrying;
  const isRefreshing = toolsLoading || toolsProbeLoading;
  const handleRefresh = React.useCallback(() => void loadTools(), [loadTools]);

  return (
    <div className="@container/agent flex min-h-0 flex-1 flex-col gap-5 overflow-auto p-4 md:p-6">
      <Toaster toastOptions={{ duration: 5000 }} />

      <RuntimeToolInstallDialog
        open={installDialogOpen}
        onOpenChange={setInstallDialogOpen}
        tool={installDialogTool}
        progress={installProgress}
        specialist={installSpecialist}
        configuring={installConfiguring}
        upgradePlan={upgradePlan}
        onUpgradePlanChange={setUpgradePlan}
        onStart={
          installDialogTool ? () => startInstall(installDialogTool) : undefined
        }
        onRetry={
          installDialogTool ? () => startInstall(installDialogTool) : undefined
        }
      />

      <header className="grid items-center gap-5 @4xl/agent:grid-cols-3 @4xl/agent:gap-3">
        <div className="flex min-w-0 items-start gap-4 @4xl/agent:col-span-2 @4xl/agent:pr-6">
          <div className="size-12 shrink-0">
            <ConceptMark concept="specialists" title={t("Talent pool")} px={48} tight />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold tracking-tight">
              {t("Talent pool")}
            </h1>
            <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">
              {t(
                "Find your next teammate. Ready-made specialists with the tools and skills to get started.",
              )}
            </p>
          </div>
        </div>

        {/* Keep browsing controls together. Refresh stays icon-only so its ja
            label doesn't read as a duplicate of "Update all" in the update
            list below. */}
        <div className="flex min-w-0 items-center">
          <div className="flex h-10 w-full min-w-0 items-center rounded-xl border border-input bg-muted/25 transition-colors hover:border-muted-foreground/30 has-[input:focus-visible]:border-ring has-[input:focus-visible]:bg-background has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/20">
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && search && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault();
                    e.stopPropagation();
                    clearSearch();
                  }
                }}
                placeholder={t("Search specialists")}
                aria-label={t("Search specialists")}
                className="h-9 border-0 bg-transparent pl-9 pr-9 focus-visible:ring-0 dark:bg-transparent [&::-webkit-search-cancel-button]:appearance-none"
              />
              {search && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  onClick={clearSearch}
                  aria-label={t("Clear search")}
                  title={t("Clear search")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </Button>
              )}
            </div>
            <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={handleRefresh}
              disabled={isRefreshing}
              aria-label={isRefreshing ? t("Refreshing…") : t("Refresh")}
              aria-busy={isRefreshing}
              title={isRefreshing ? t("Refreshing…") : t("Refresh")}
              className="mx-1 text-muted-foreground"
            >
              <RefreshCw aria-hidden="true" className={cn("size-3.5", isRefreshing && "animate-spin motion-reduce:animate-none")} />
            </Button>
          </div>
        </div>
      </header>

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

      <SpecialistGallery
        search={search}
        category={category}
        openSlug={specialist}
        onInstallCli={handleInstallCli}
        cliTools={toolsData?.tools ?? null}
        canInstallCli={canInstallCli}
        hiringSlug={hiringSlug}
      />
    </div>
  );
}
