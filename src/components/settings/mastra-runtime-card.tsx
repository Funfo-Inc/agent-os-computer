"use client";

import { AlertTriangle, Check, ChevronDown, Cloud, FlaskConical, HardDrive, Loader2, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import * as React from "react";

import { BrandMark } from "@/components/agent-art/agent-avatar";
import { CloudStorageMeter } from "@/components/settings/cloud-storage-meter";
import { ReleaseHistoryButton } from "@/components/settings/release-history";
import { RuntimeReleaseNotes } from "@/components/settings/runtime-release-notes";
import type { CloudStorageSummary } from "@/lib/storage/cloud-usage-core";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isRuntimeImageDowngrade, runtimeImageVersion } from "@/lib/api/runtime-images-shared";
import { MacCodingFoldersCard } from "@/components/settings/mac-coding-folders";
import { MacRemoteAccessCard } from "@/components/settings/mac-remote-access";
import { MacSizeCard, useMacSize } from "@/components/settings/mac-size";
import { MacPermissionsCard } from "@/components/settings/mac-permissions";
import { useT } from "@/lib/i18n";
import { LocalUpdateCheckButton, LocalUpdateDetails, LocalUpdateLine } from "@/components/local/local-update-settings";
import { isLocalEdition } from "@/lib/local-edition";
import { activeWorkTotal, type ActiveWork } from "@/lib/runtime/update-guard";
import type { RuntimeReleaseNotes as ReleaseNotes } from "@/lib/runtime/release-notes";
import { cn } from "@/lib/utils";

// Local subset type — the API response includes more health fields
// (resume_latency_ms, last_runtime_heartbeat_at, baseline_checkpoint,
// region, tenant status) that this component used to display before we
// trimmed the metadata grid. They're still on the wire for future use,
// but typing them here would make it look like we still consume them.
export type TenantHealthRow = {
  runtime_state: "cold" | "warm" | "running" | null;
  gateway_health: "ok" | "degraded" | "down" | "unknown" | null;
  last_checked_at: string | null;
  last_awake_at: string | null;
  storage_usage_bytes: number | null;
  last_error?: string | null;
};

export type TenantRow = {
  id: string;
  slug: string;
  name?: string | null;
  runtime_provider?: string | null;
  desired_state: "running" | "suspended" | "killed";
  // "absent" is the API-side signal that the workspace exists but no
  // `workspace_runtimes` row does (post-destroy or pre-first-provision). The
  // Runtime settings page renders an empty-state Create panel for this case.
  status: "provisioning" | "active" | "failed" | "absent";
  region: string | null;
  runtime_image_ref: string | null;
  runtime_image_digest: string | null;
  runtime_image_deployed_at: string | null;
  runtime_update_status: "idle" | "running" | "success" | "failed" | string;
  runtime_update_started_at: string | null;
  runtime_update_finished_at: string | null;
  runtime_update_error: string | null;
  created_at: string;
  updated_at: string;
  tenant_health: TenantHealthRow | TenantHealthRow[] | null;
};

export type LiveStatus = {
  status: string;
  last_active_at: string | null;
  /** Running instance count (0 = scaled to zero); null/absent when unknown. */
  instances?: number | null;
} | null;

// Warn once the volume is this full — i.e. less than 20% free.
const STORAGE_WARN_FRACTION = 0.8;
export type TenantWithLive = {
  tenant: TenantRow;
  live: LiveStatus;
  liveError: string | null;
};

export type RuntimeImage = {
  version: string;
  image_ref: string;
  digest: string | null;
  created_at: string;
};

export type RuntimeVersionState = {
  current: {
    tenant_id: string;
    status: string;
    /** Live image the service is running (provider truth); falls back to the stamped ref. */
    image_ref: string | null;
    runtime_image_ref: string | null;
    runtime_image_digest: string | null;
    runtime_image_deployed_at: string | null;
    runtime_update_status: "idle" | "running" | "success" | "failed" | string;
    runtime_update_started_at: string | null;
    runtime_update_finished_at: string | null;
    runtime_update_error: string | null;
  };
  latest: RuntimeImage | null;
  updateAvailable: boolean;
  releaseNotes?: ReleaseNotes;
  /** What an update would end right now (see `update-guard.ts`); absent on a
   * control plane older than this field. */
  activeWork?: ActiveWork;
};

/** Show just the `:tag` of a full image ref (keeping a `host:port` prefix intact). */
export function imageTag(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const lastSlash = ref.lastIndexOf("/");
  const lastColon = ref.lastIndexOf(":");
  return lastColon > lastSlash ? ref.slice(lastColon + 1) : ref;
}

export function runsOnComputerLabel(count: number, t: ReturnType<typeof useT>): string {
  return count === 1
    ? t("1 run in progress on this computer")
    : t("{count} runs in progress on this computer", { count });
}

export function pickHealth(t: TenantRow): TenantHealthRow | null {
  const h = t.tenant_health;
  if (!h) return null;
  return Array.isArray(h) ? (h[0] ?? null) : h;
}

export function formatBytes(b: number | null | undefined): string {
  if (b == null) return "—";
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

function storagePercent(used: number | null | undefined, limitBytes: number): number {
  if (used == null || used <= 0) return 0;
  return Math.min(100, Math.round((used / limitBytes) * 100));
}

function formatRelative(
  iso: string | null | undefined,
  t: (key: string, values?: Record<string, string | number>) => string,
): string {
  if (!iso) return "—";
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return iso;
  const diff = Date.now() - time;
  if (diff < 0) return new Date(iso).toLocaleString();
  const s = Math.floor(diff / 1000);
  if (s < 60) return t("just now");
  if (s < 3600) return t("{n}m ago", { n: Math.floor(s / 60) });
  if (s < 86_400) return t("{n}h ago", { n: Math.floor(s / 3600) });
  return t("{n}d ago", { n: Math.floor(s / 86_400) });
}

// Provider deployment statuses that mean "mid-rollout" rather than a steady
// state. The cloud host reports the rollout status ("completed" = last deploy
// finished), so run-state must come from `instances`, not from this string.
const STARTING_STATUSES = new Set(["deploying", "starting", "pending", "provisioning", "in_progress"]);
const ATTENTION_STATUSES = new Set(["not_found", "failed", "crashing", "unhealthy"]);

/**
 * True while the provider reports a mid-rollout state — the pill shows
 * "Starting" and will settle into Running/Asleep on its own. The settings
 * page polls the live detail only while this holds (status reads go to the
 * provider's management API, which never wakes a sleeping runtime), so the
 * pill doesn't sit on a stale "Starting" until someone hits Refresh.
 */
export function isTransitionalRuntimeStatus(liveStatus: string | null): boolean {
  return liveStatus !== null && STARTING_STATUSES.has(liveStatus);
}

/**
 * Collapse the provider/health signals into one plain-language run state for
 * the header pill: what a user actually wants to know is "is my runtime
 * running, asleep, starting, or broken" — not the provider's deployment
 * vocabulary. The raw signals stay available in the pill's tooltip.
 */
function runtimeRunState({
  tenantStatus,
  gatewayHealth,
  liveStatus,
  instances,
  runtimeState,
}: {
  tenantStatus: TenantRow["status"];
  gatewayHealth: TenantHealthRow["gateway_health"] | undefined;
  liveStatus: string | null;
  instances: number | null;
  runtimeState: TenantHealthRow["runtime_state"] | undefined;
}): { labelKey: string; dot: string; pill: string } {
  if (tenantStatus === "absent") {
    return { labelKey: "Not set up", dot: "bg-muted-foreground/50", pill: "bg-muted text-muted-foreground" };
  }
  if (
    tenantStatus === "failed" ||
    gatewayHealth === "down" ||
    (liveStatus !== null && ATTENTION_STATUSES.has(liveStatus))
  ) {
    return {
      labelKey: "Attention needed",
      dot: "bg-rose-500",
      pill: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
    };
  }
  if (liveStatus === "paused") {
    return {
      labelKey: "paused",
      dot: "bg-slate-400",
      pill: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
    };
  }
  if (tenantStatus === "provisioning" || (liveStatus !== null && STARTING_STATUSES.has(liveStatus))) {
    return {
      labelKey: "Starting",
      dot: "bg-amber-500",
      pill: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    };
  }
  const awake = instances != null ? instances > 0 : runtimeState === "running" || runtimeState === "warm";
  const known = instances != null || runtimeState != null;
  if (!known) {
    return { labelKey: "unknown", dot: "bg-muted-foreground/50", pill: "bg-muted text-muted-foreground" };
  }
  return awake
    ? {
        labelKey: "Running",
        dot: "bg-emerald-500",
        pill: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      }
    : {
        labelKey: "Asleep",
        dot: "bg-slate-400",
        pill: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
      };
}

export function RuntimeStatusBadge({ tenant, health, detail, liveStatus }: {
  tenant: TenantRow;
  health: TenantHealthRow | null;
  detail?: TenantWithLive;
  liveStatus: string | null;
}) {
  const t = useT();
  const state = runtimeRunState({ tenantStatus: tenant.status, gatewayHealth: health?.gateway_health,
    liveStatus, instances: detail?.live?.instances ?? null, runtimeState: health?.runtime_state });
  return <Tooltip>
    <TooltipTrigger render={<span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium", state.pill)} />}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", state.dot)} />{t(state.labelKey)}
    </TooltipTrigger>
    <TooltipContent>{health?.last_checked_at ? t("Last checked {time}", { time: formatRelative(health.last_checked_at, t) }) : t("Never checked")}</TooltipContent>
  </Tooltip>;
}

export function RuntimeCard({
  tenant, health, detail, measuringStorage, runtimeVersion, versionError,
  updateActionError = null, versionLoading, updatingRuntime, volumeGb,
  storageLoading = false, driveCapGb, cloudStorage, canCleanupStorage = false,
  onMeasureStorage, onCleanupStorage, onUpdateRuntime, canRestartRuntime = false,
  restartingRuntime = false, restartError = null, onRestartRuntime,
  compute, power, automaticUpdates, audioInput, canResize = false, onResize, canUpdateRuntime = false,
}: {
  tenant: TenantRow;
  health: TenantHealthRow | null;
  detail: TenantWithLive | undefined;
  measuringStorage: boolean;
  runtimeVersion: RuntimeVersionState | null;
  versionError: string | null;
  updateActionError?: string | null;
  versionLoading: boolean;
  updatingRuntime: boolean;
  volumeGb?: number | null;
  storageLoading?: boolean;
  driveCapGb?: number | null;
  cloudStorage?: CloudStorageSummary | null;
  canCleanupStorage?: boolean;
  onMeasureStorage: () => void;
  onCleanupStorage: () => void;
  onUpdateRuntime: () => void;
  canRestartRuntime?: boolean;
  restartingRuntime?: boolean;
  restartError?: string | null;
  onRestartRuntime?: () => void;
  compute: React.ReactNode;
  power: React.ReactNode;
  automaticUpdates: React.ReactNode;
  audioInput: React.ReactNode;
  canResize?: boolean;
  onResize: (section: "local" | "cloud") => void;
  canUpdateRuntime?: boolean;
}) {
  const t = useT();
  // A local edition is a process on the person's own machine: nothing sleeps
  // or restarts it from here, so those controls are left out. The Mac app has
  // a size of its own (`mac-size.tsx`) in place of the cloud's compute plans,
  // and updates as a whole (web app, agent computer and database together),
  // which is its own section (`local-update-settings.tsx`), not the cloud's.
  const local = isLocalEdition();
  // The Mac app's VM size, where there is one to change (`mac-size.tsx`).
  const macSize = useMacSize();
  const showMacSize = local && macSize.size !== null;
  const [storagePanel, setStoragePanel] = React.useState<"local" | "cloud" | null>(null);
  // The meter shows a cap only when the volume's real size is known (passed in
  // as `volumeGb` from the sizing API): the volume is a fixed block, grown
  // from the size card, so the meter follows it, not a constant. A local
  // edition's volume is the person's own disk: it has no allowance.
  const storageLimitGb = local ? null : volumeGb ?? null;
  const storageLimitBytes = storageLimitGb == null ? null : storageLimitGb * 1024 ** 3;
  const storageBytes = health?.storage_usage_bytes;
  const storagePct = storageLimitBytes == null ? null : storagePercent(storageBytes, storageLimitBytes);
  const storageLow = storageBytes != null && storageLimitBytes != null && storageBytes >= storageLimitBytes * STORAGE_WARN_FRACTION;
  const storageFreePct = storageBytes == null || storageLimitBytes == null ? null : Math.max(0, Math.round((1 - storageBytes / storageLimitBytes) * 100));
  const cloudBytes = cloudStorage?.usedBytes;
  const cloudPct = cloudBytes == null || driveCapGb == null || driveCapGb <= 0 ? null : Math.min(100, Math.round(cloudBytes / (driveCapGb * 1024 ** 3) * 100));
  const showVersionSkeleton = versionLoading && !runtimeVersion;
  const current = runtimeVersion?.current;
  const latest = runtimeVersion?.latest;
  const currentImageRef = current?.image_ref ?? tenant.runtime_image_ref;
  const currentTag = imageTag(currentImageRef);
  // A cloud tag ends in the commit, a local edition's in "-local" (`/api/local/sync`).
  const version = currentTag?.replace(local ? /-local$/ : /-[a-f0-9]{7,40}$/i, "");
  const currentDigest = current?.runtime_image_digest ?? tenant.runtime_image_digest;
  const deployedAt = current?.runtime_image_deployed_at ?? tenant.runtime_image_deployed_at;
  const updateStatus = current?.runtime_update_status ?? tenant.runtime_update_status ?? "idle";
  const updateError = current?.runtime_update_error ?? tenant.runtime_update_error;
  const testVersion = isRuntimeImageDowngrade(currentImageRef, latest?.image_ref);
  const updateAvailable = !testVersion && Boolean(runtimeVersion?.updateAvailable);
  const updateActionable = !testVersion && (updateAvailable || updateStatus === "failed");
  const updateRunning = updatingRuntime || updateStatus === "running";
  const canUpdate = canUpdateRuntime && tenant.status === "active" && Boolean(latest) && updateActionable && !updateRunning;
  const activeRuns = runtimeVersion?.activeWork ? activeWorkTotal(runtimeVersion.activeWork) : 0;
  const localWarning = storageLow && !storageLoading ? <p className="flex items-start gap-1.5 text-xs text-rose-700 dark:text-rose-300">
    <AlertTriangle className="mt-px size-3.5 shrink-0" />
    {t("Low local storage: only {free}% of {total} GB free. Click Clean up to free space.", { free: storageFreePct ?? 0, total: storageLimitGb ?? 0 })}
  </p> : null;

  return <>
    <div className={cn("grid gap-4", (!local || showMacSize) && "@md/agent:grid-cols-2")}>
      {local ? <MacSizeCard state={macSize} /> : compute}
      {local ? null : power}
      <section className="min-w-0 space-y-4 rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-medium"><HardDrive className="size-4 text-muted-foreground" />{t("Local storage")}</h2>
          <Button size="xs" variant="ghost" aria-label={t("Manage local storage")} onClick={() => setStoragePanel("local")}>{t("Manage")}</Button>
        </div>
        <StorageUsage label={t("Local storage")} used={storageBytes} capacity={storageLimitGb} percent={storagePct} loading={storageLoading} />
        <p className="text-xs text-muted-foreground">{t("Files on this computer.")}</p>
        {localWarning}
      </section>
      {/* Cloud storage comes with an account. In a local edition Drive files
          sit on this machine, and the cloud allowance means nothing. */}
      {!local && <section className="min-w-0 space-y-4 rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-medium"><Cloud className="size-4 shrink-0 text-muted-foreground" />{t("Cloud storage (Drive)")}</h2>
          <Button size="xs" variant="ghost" aria-label={t("Manage cloud storage")} onClick={() => setStoragePanel("cloud")}>{t("Manage")}</Button>
        </div>
        <StorageUsage label={t("Cloud storage (Drive)")} used={cloudBytes} capacity={driveCapGb} percent={cloudPct} loading={storageLoading} />
        <p className="text-xs text-muted-foreground">{t("Drive files, backups, and archives.")}</p>
      </section>}
    </div>

    <section className="space-y-4 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <span className="inline-flex items-center gap-2"><BrandMark title="" px={24} className="size-6 shrink-0" />Agent OS</span>
            {showVersionSkeleton ? <Skeleton className="h-4 w-24" /> : <span className="font-normal text-muted-foreground">{version ?? t("Unknown")}</span>}
          </h2>
          {local ? <LocalUpdateLine /> : !showVersionSkeleton && !versionError && testVersion && !updateRunning
            ? <div className="space-y-1">
              <p className="flex items-center gap-1 text-xs font-medium text-sky-700 dark:text-sky-300"><FlaskConical className="size-3.5" />{t("Test version")}</p>
              <p className="text-xs text-muted-foreground">{t("Newer than the current release ({version}).", { version: runtimeImageVersion(latest?.image_ref) ?? "" })}</p>
            </div>
            : !showVersionSkeleton && !versionError && latest && currentImageRef && !updateActionable && !updateRunning
            ? <p className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300"><Check className="size-3.5" />{t("Up to date")}</p>
            : updateAvailable && !updateRunning ? <p className="text-xs text-muted-foreground">{t("Update available")}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {local && <LocalUpdateCheckButton />}
          {!local && (updateRunning || updateActionable) && (
            <Button type="button" size="sm" disabled={!canUpdate} onClick={onUpdateRuntime}>
              {updateRunning ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              {t(updateRunning ? "Updating…" : updateAvailable ? "Update" : "Retry update")}
            </Button>
          )}
        </div>
      </div>
      {!local && updateActionable && !updateRunning && !versionError && activeRuns > 0 && (
        <p className="flex items-center gap-2 border-t pt-3 text-xs font-medium text-amber-700 dark:text-amber-300">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-current" />
          {runsOnComputerLabel(activeRuns, t)}
        </p>
      )}
      {local ? <LocalUpdateDetails /> : automaticUpdates}
      <RuntimeReleaseNotes notes={runtimeVersion?.releaseNotes} />
      <details className="group">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />{t("Version details")}
        </summary>
        <div className="mt-4 space-y-4 border-t pt-4">
          <dl className={cn("grid gap-4 text-xs", local ? "@md/agent:grid-cols-2" : "@md/agent:grid-cols-3")}>
            <Field label={t("Current")} value={<span className="break-all font-mono">{currentTag ?? t("Unknown")}</span>} />
            {!local && <Field label={t("Latest")} value={<span className="break-all font-mono">{latest ? imageTag(latest.image_ref) ?? latest.version : t("Not registered")}</span>} />}
            <Field label={t("Deployed")} value={deployedAt ? formatRelative(deployedAt, t) : t("Unknown")} />
          </dl>
          {currentDigest && <p className="break-all font-mono text-xs text-muted-foreground">{currentDigest}</p>}
          {!local && <p className="text-xs leading-relaxed text-muted-foreground">{t("Updates preserve memory, files, agents, and secrets.")}</p>}
        </div>
      </details>
      <ReleaseHistoryButton />
      {versionError && <p role="alert" className="break-words text-xs text-amber-700 dark:text-amber-400">{t("Agent OS version check failed:")} {t(versionError)}</p>}
      {updateActionError && <p role="alert" className="break-words text-xs text-destructive">{t("Update failed:")} {t(updateActionError)}</p>}
      {updateError && <p className="break-words text-xs text-destructive">{t("Last update error:")} {t(updateError)}</p>}
    </section>

    {audioInput}
    <MacPermissionsCard />
    <MacCodingFoldersCard />
    <MacRemoteAccessCard />

    {!local && <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">{t("Refreshing does not wake a sleeping agent computer.")}</p>
      <Button type="button" size="sm" variant="ghost" onClick={onRestartRuntime}
        disabled={!canRestartRuntime || restartingRuntime || tenant.status !== "active"}
        title={canRestartRuntime ? undefined : t("Only an owner or admin can restart the agent computer.")}>
        {restartingRuntime ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
        {t(restartingRuntime ? "Restarting…" : "Restart")}
      </Button>
    </div>}
    {restartError && <p role="alert" className="break-words text-xs text-destructive">{t("Restart failed:")} {t(restartError)}</p>}
    {detail?.liveError && <p role="alert" className="break-words text-xs text-amber-700 dark:text-amber-400">{t("Live probe failed:")} {t(detail.liveError)}</p>}
    {health?.last_error && <p role="alert" className="break-words text-xs text-destructive">{t("Last provisioning error:")} {health.last_error}</p>}

    <Dialog open={storagePanel !== null} onOpenChange={(open) => { if (!open) setStoragePanel(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(storagePanel === "cloud" ? "Cloud storage (Drive)" : "Local storage")}</DialogTitle>
          <DialogDescription>{t(storagePanel === "cloud" ? "Drive files, backups, and archives." : "Files on this computer.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 px-5 pt-2 pb-5">
          {storagePanel === "local" ? <>
            <StorageUsage label={t("Local storage")} used={storageBytes} capacity={storageLimitGb} percent={storagePct} loading={storageLoading} />
            {localWarning}
            <p className="text-xs text-muted-foreground">{t(local ? "Click Measure to update local storage usage." : "Click Measure to update local storage usage. This may wake a sleeping agent computer.")}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={measuringStorage} onClick={onMeasureStorage}>
                <RefreshCw className={cn("size-3.5", measuringStorage && "animate-spin")} />{t(measuringStorage ? "Measuring..." : "Measure")}
              </Button>
              <Button size="sm" variant="outline" disabled={!canCleanupStorage} onClick={() => { setStoragePanel(null); onCleanupStorage(); }}>
                <Trash2 className="size-3.5" />{t("Clean up")}
              </Button>
            </div>
            {!canCleanupStorage && <p className="text-xs text-muted-foreground">{t("Only an agent computer owner or admin can clean up storage.")}</p>}
          </> : driveCapGb != null ? <CloudStorageMeter capGb={driveCapGb} usage={cloudStorage ?? null} loading={storageLoading} />
            : <p className="text-sm text-muted-foreground">{t(storageLoading ? "Loading…" : "Usage unavailable")}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setStoragePanel(null)}>{t("Close")}</Button>
          {!local && <Button disabled={!canResize || storageLoading} onClick={() => {
            if (!storagePanel) return;
            onResize(storagePanel); setStoragePanel(null);
          }}>{t("Change capacity")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

function StorageUsage({ label, used, capacity, percent, loading }: {
  label: string; used: number | null | undefined; capacity: number | null | undefined; percent: number | null; loading: boolean;
}) {
  const t = useT();
  if (loading) return <div className="space-y-4"><Skeleton className="h-7 w-40 max-w-full" /><Skeleton className="h-1.5 w-full" /></div>;
  return <div className="space-y-4">
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
      <span className={cn("font-medium", used == null ? "text-sm text-muted-foreground" : "text-xl tracking-tight")}>{used == null ? t("Usage unavailable") : formatBytes(used)}</span>
      {capacity != null && <span className="text-xs text-muted-foreground">/ {capacity} GB</span>}
    </p>
    {percent != null && used != null && <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
      aria-valuetext={`${formatBytes(used)} / ${capacity} GB`} className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={cn("h-full rounded-full", percent >= 80 ? "bg-rose-500" : percent >= 60 ? "bg-amber-500" : "agent-os-progress-fill")} style={{ width: `${percent}%` }} />
    </div>}
  </div>;
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="min-w-0 space-y-1"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>;
}
