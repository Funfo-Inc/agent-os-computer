"use client";

import { Loader2, Terminal } from "lucide-react";
import * as React from "react";

import { StatusDot } from "@/components/integrations/integration-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { SPECIALIST_TEMPLATES } from "@/lib/specialists/templates";
import { cn } from "@/lib/utils";

// Optional runtime extensions (LibreOffice, GitHub CLI, etc.) installed
// into the workspace's agent computer on demand. The shape mirrors
// `GET /api/integrations/runtime-tools` and the catalog defined in
// `src/lib/api/runtime-tools.ts`.
export type RuntimeTool = {
  key: string;
  label: string;
  description: string;
  size: string;
  duration: string;
  status: "available" | "comingSoon";
  // Genuine CLI install (a shell binary agents invoke, e.g. lark-cli) vs an
  // activation-style tool (Browser, GBP). The Settings → CLI tools page
  // lists only `cli: true` entries; the specialist gallery drives the rest.
  cli: boolean;
  // `null` means "probe failed" — surfaced in the UI as a retry affordance.
  installed: boolean | null;
  missingPackages: string[];
  // Installed CLI version and the newest published one (null when unknown or
  // not installed; absent from the cheap `?probe=0` fetch). `updateAvailable`
  // drives the Update button, which reinstalls the latest release.
  version?: string | null;
  latestVersion?: string | null;
  updateAvailable?: boolean;
  // Whether the tool can be torn down (drives the Uninstall button). Apt
  // tools and script tools that ship an uninstall script set this true.
  canUninstall: boolean;
  // Server-reported in-flight install (durable across page reloads). When
  // present, the UI treats the tool as "installing…" even if no local SSE
  // is currently attached. Use `installing.stage` to surface progress; we
  // poll the runtime-tools endpoint to keep this fresh.
  installing: {
    id: string;
    stage: InstallStage | null;
    startedAt: string;
    startedBy: string | null;
  } | null;
  // Present only when this tool's install can offer a bigger compute plan
  // (Browser). `null` when there is nothing to offer — already on it, or the
  // plan isn't resolvable — and the install dialog then shows no choice.
  planUpgrade?: {
    current: RuntimeToolPlan | null;
    recommended: RuntimeToolPlan | null;
  } | null;
};

export type RuntimeToolPlan = {
  id: string;
  vcpu: number;
  memoryGb: number;
  monthlyUsd: number;
};

export type RuntimeToolsPayload = {
  tools: RuntimeTool[];
  probe: { ok: boolean; error: string | null; skipped?: boolean };
};

// SSE stages emitted by POST /api/integrations/runtime-tools/[key]/install,
// kept in sync with `INSTALL_STAGES_ORDER` in `runtime-tools.ts`.
export type InstallStage =
  | "detect"
  | "allow-network"
  | "download"
  | "install"
  | "import-skills"
  | "create-agent"
  | "verify"
  | "done";

export const INSTALL_STAGES: readonly InstallStage[] = [
  "detect",
  "allow-network",
  "download",
  "install",
  "import-skills",
  "create-agent",
  "verify",
  "done",
];

export function isInstallStage(value: unknown): value is InstallStage {
  return typeof value === "string" && (INSTALL_STAGES as readonly string[]).includes(value);
}

export type InstallProgress =
  | { state: "idle" }
  | { state: "running"; toolKey: string; stage: InstallStage }
  | { state: "success"; toolKey: string; alreadyInstalled: boolean }
  | { state: "error"; toolKey: string; stage?: string; error: string };

/**
 * Cadence for polling `GET /api/integrations/runtime-tools?probe=0` while
 * an install is in flight. 3s matches the SSE keepalive cadence — anything
 * faster wastes Supabase reads, anything slower makes the stage bar feel
 * stale on a reload-attached install.
 */
export const INSTALL_POLL_INTERVAL_MS = 3000;

/** Marks for CLIs no specialist rides on. */
const RUNTIME_TOOL_LOGOS: Record<string, string> = {
  "github-cli": "/logo/github.svg",
  "supabase-cli": "/logo/supabase.svg",
  "vercel-cli": "/logo/vercel.svg",
  "cloudflare-cli": "/logo/cloudflare.svg",
};

/**
 * The brand mark of the service a runtime tool talks to, resolved through the
 * specialist that rides on it (`provision.toolKey`) so the server-side catalog
 * stays free of presentation, else from the marks above. Null when neither has
 * one.
 */
function runtimeToolLogo(key: string): string | null {
  const template = SPECIALIST_TEMPLATES.find(
    (tpl) => tpl.provision.kind === "cli" && tpl.provision.toolKey === key,
  );
  return template?.logo ?? RUNTIME_TOOL_LOGOS[key] ?? null;
}

const RUNTIME_TOOL_MARK_SIZES = {
  sm: { tile: "size-7 rounded-md", icon: "size-4", logo: "p-1" },
  md: { tile: "size-10 rounded-lg", icon: "size-5", logo: "p-1.5" },
  lg: { tile: "size-14 rounded-2xl", icon: "size-7", logo: "p-2" },
} as const;

/**
 * A runtime tool's mark: the brand logo of the service its CLI talks to
 * (Google, Salesforce, Lark, …) on a white plate so brand colours read on both
 * themes, or a terminal glyph for a tool without one — it is a CLI, after all.
 * Shared by the Settings card and the install dialog so the confirm and
 * success panels show the same mark as the card. (The old fallback was a plug,
 * which on a success panel read as "something got wired up".)
 */
export function RuntimeToolMark({
  toolKey,
  size,
  className,
}: {
  toolKey: string;
  size: keyof typeof RUNTIME_TOOL_MARK_SIZES;
  className?: string;
}) {
  const sizes = RUNTIME_TOOL_MARK_SIZES[size];
  const logo = runtimeToolLogo(toolKey);
  if (logo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logo}
        alt=""
        aria-hidden="true"
        className={cn(
          "block shrink-0 bg-white object-contain ring-1 ring-border",
          sizes.tile,
          sizes.logo,
          className,
        )}
      />
    );
  }
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center bg-muted text-muted-foreground",
        sizes.tile,
        className,
      )}
    >
      <Terminal className={sizes.icon} />
    </span>
  );
}

export const INSTALL_STAGE_LABEL: Record<InstallStage, string> = {
  detect: "Checking current state…",
  "allow-network": "Opening install network access…",
  download: "Downloading package metadata…",
  install: "Installing packages (may take 1–2 min)…",
  "import-skills": "Importing skills…",
  "create-agent": "Creating agent…",
  verify: "Verifying installation…",
  done: "Done!",
};

export const INSTALL_STAGE_INDEX: Record<InstallStage, number> = {
  detect: 1,
  "allow-network": 2,
  download: 3,
  install: 4,
  "import-skills": 5,
  "create-agent": 6,
  verify: 7,
  done: 8,
};

export function RuntimeToolCard({
  tool,
  statusLoading,
  progress,
  busy,
  uninstalling = false,
  canManage = true,
  onInstall,
  onUninstall,
  onUpdate,
  updating = false,
}: {
  tool: RuntimeTool;
  statusLoading: boolean;
  // `null` when no install for this tool is in flight. Otherwise it carries
  // the latest stage / result; the card uses it to render a progress strip
  // and disable the install button.
  progress: InstallProgress | null;
  // `busy` covers the case where a *different* tool is installing. We
  // disable other Install buttons to keep one install in flight at a time,
  // mirroring the runtime-create dialog's "one provisioning at a time"
  // constraint and keeping the network-policy mutations sequential.
  busy: boolean;
  // True while *this* tool is being uninstalled (drives the button spinner).
  uninstalling?: boolean;
  // False for plain members: install/uninstall stay visible but disabled
  // (the API enforces owner/admin regardless).
  canManage?: boolean;
  onInstall: () => void;
  onUninstall?: () => void;
  // Reinstall the latest release. Shown only when the server reports an
  // update; the Settings → CLI page wires it, the specialist gallery doesn't.
  onUpdate?: () => void;
  // True while this card's in-flight install is an update (label only).
  updating?: boolean;
}) {
  const t = useT();
  // Two-step confirm so a single mis-click can't tear down an installed tool
  // (and, for Lark, archive its agent). Reset whenever the tool leaves the
  // idle installed state.
  const [confirmingUninstall, setConfirmingUninstall] = React.useState(false);

  const installed = tool.installed === true;
  const comingSoon = tool.status === "comingSoon";
  const canUninstall = installed && tool.canUninstall && Boolean(onUninstall);
  const canUpdate = installed && tool.updateAvailable === true && Boolean(onUpdate);
  const version = installed ? tool.version ?? null : null;

  // Drop the confirm prompt if the tool stops being uninstallable (e.g. the
  // uninstall finished and the card flipped to "Not installed").
  React.useEffect(() => {
    if (!canUninstall || uninstalling) setConfirmingUninstall(false);
  }, [canUninstall, uninstalling]);
  // "Installing" can come from two sources:
  //   1. In-session SSE driving `progress.state === "running"` (most
  //      accurate; updates per stage event).
  //   2. Server-reported `tool.installing` (durable across reload + works
  //      across tabs / sessions).
  // Either is enough to lock the button and show the stage badge.
  const localInstalling = progress?.state === "running";
  const serverInstalling = tool.installing != null;
  const installing = localInstalling || serverInstalling;

  const statusLabel = comingSoon
    ? t("Coming soon")
    : installing
      ? updating
        ? t("Updating…")
        : t("Installing…")
      : installed
        ? t("Installed")
        : tool.installed === null
          ? t("Status unknown")
          : t("Not installed");
  const statusTone: "success" | "info" | "warning" | "muted" | "default" = comingSoon
    ? "muted"
    : installing
      ? "info"
      : installed
        ? "success"
        : tool.installed === null
          ? "warning"
          : "default";

  const buttonLabel = installing
    ? t("Installing…")
    : installed
      ? t("Installed")
      : comingSoon
        ? t("Coming soon")
        : t("Install");

  return (
    <div
      className={cn(
        "relative flex h-full flex-col rounded-xl border bg-card p-4 transition-colors",
        installed
          ? "border-emerald-500/40"
          : "hover:border-foreground/20 hover:shadow-sm",
      )}
    >
      <div className="flex items-start gap-3">
        <RuntimeToolMark toolKey={tool.key} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold tracking-tight">
              {t(tool.label)}
            </h3>
            <Badge
              variant="outline"
              className="shrink-0 text-[9px] font-medium uppercase tracking-wide text-muted-foreground"
            >
              {t("CLI")}
            </Badge>
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
            <span className="font-mono">{tool.size}</span>
            <span aria-hidden>•</span>
            <span className="font-mono">{tool.duration}</span>
          </div>
        </div>
      </div>

      <p className="mt-3 line-clamp-2 flex-1 text-xs leading-5 text-muted-foreground">
        {t(tool.description)}
      </p>

      {/* On a narrow card the buttons wrap onto their own line, right-aligned,
          instead of squeezing the status into a vertical column. */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {statusLoading ? (
          <Skeleton className="h-4 w-24" />
        ) : (
          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
            <StatusDot
              tone={statusTone}
              label={uninstalling ? t("Uninstalling…") : statusLabel}
            />
            {version && !installing && !uninstalling ? (
              <span
                className="font-mono text-[11px] text-muted-foreground"
                title={
                  tool.latestVersion
                    ? t("Installed version {version}. Latest: {latest}.", {
                        version,
                        latest: tool.latestVersion,
                      })
                    : t("Installed version {version}.", { version })
                }
              >
                v{version}
              </span>
            ) : null}
          </div>
        )}
        {statusLoading || installing ? (
          <Skeleton className="ml-auto h-9 w-28 rounded-md" />
        ) : uninstalling ? (
          <Button size="sm" variant="outline" disabled className="ml-auto">
            <Loader2 className="size-3.5 animate-spin" />
            {t("Uninstalling…")}
          </Button>
        ) : canUninstall ? (
          confirmingUninstall ? (
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmingUninstall(false)}
                disabled={busy}
              >
                {t("Cancel")}
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => {
                  setConfirmingUninstall(false);
                  onUninstall?.();
                }}
                disabled={busy}
              >
                {t("Confirm")}
              </Button>
            </div>
          ) : (
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              {canUpdate && tool.latestVersion ? (
                <Button
                  size="sm"
                  onClick={onUpdate}
                  disabled={busy || !canManage}
                  title={
                    canManage
                      ? undefined
                      : t("Only an agent computer owner or admin can update CLI tools.")
                  }
                >
                  {t("Update to {version}", { version: tool.latestVersion })}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setConfirmingUninstall(true)}
                disabled={busy || !canManage}
                title={
                  canManage
                    ? undefined
                    : t("Only an agent computer owner or admin can install or uninstall CLI tools.")
                }
                className="text-destructive hover:text-destructive"
              >
                {t("Uninstall")}
              </Button>
            </div>
          )
        ) : (
          <Button
            size="sm"
            variant={installed ? "outline" : "default"}
            className="ml-auto"
            onClick={onInstall}
            disabled={installed || comingSoon || (busy && !installing) || !canManage}
            title={
              canManage
                ? undefined
                : t("Only an agent computer owner or admin can install or uninstall CLI tools.")
            }
          >
            {buttonLabel}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Backwards-compatibility shim. The page no longer uses sectioned groups —
 * channels and CLI tools render together in a single filtered grid — but
 * we keep this export so any in-flight callers still compile. Prefer the
 * filter pills in `IntegrationsPage` for new code.
 */
export function IntegrationSection({
  title,
  description,
  count,
  total,
  error,
  probeError,
  loading,
  empty,
  emptyMessage,
  children,
}: {
  title: string;
  description: string;
  count: number;
  total: number;
  error?: string | null;
  probeError?: string | null;
  loading: boolean;
  empty: boolean;
  emptyMessage: string;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3 border-t pt-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight">{title}</h2>
            <Badge variant="outline" className="font-mono text-[10px]">
              {count === total ? total : `${count}/${total}`}
            </Badge>
          </div>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground">{description}</p>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-700 dark:text-amber-300">
          {error}
        </div>
      ) : null}

      {probeError ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-700 dark:text-amber-300">
          {t(
            "Could not detect installed tools right now. Install actions are still available but progress may be inaccurate. ({error})",
            { error: probeError },
          )}
        </div>
      ) : null}

      {loading ? (
        <Skeleton className="h-40 w-full" />
      ) : empty ? (
        <div className="rounded-lg border bg-card p-8 text-center text-sm text-muted-foreground">
          {emptyMessage}
        </div>
      ) : (
        <div className="grid gap-4 @2xl/agent:grid-cols-2 @4xl/agent:grid-cols-3">
          {children}
        </div>
      )}
    </section>
  );
}
