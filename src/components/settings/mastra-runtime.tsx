"use client";

import { SettingsPage, SettingsRefreshButton } from "@/components/settings/settings-page";
import { AudioInputSettings } from "@/components/settings/audio-input";

import * as React from "react";
import { AlertTriangle, ArrowRight, Check, Clock, HardDrive, Loader2, Plus, RefreshCw, RotateCcw, Server, Trash2 } from "lucide-react";

import {
  ProvisionLoader,
  RuntimeCreateForm,
} from "@/components/runtime/runtime-create-form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import type { ProvisioningStage } from "@/lib/api/runtime-provisioning";
import { consumeProvisionStream } from "@/lib/api/provision-stream";
import { cn } from "@/lib/utils";
import {
  formatBytes,
  isTransitionalRuntimeStatus,
  RuntimeCard,
  RuntimeStatusBadge,
  pickHealth,
  imageTag,
  runsOnComputerLabel,
  type RuntimeVersionState,
  type TenantRow,
  type TenantWithLive,
} from "@/components/settings/mastra-runtime-card";
import { activeWorkTotal, type ActiveWork } from "@/lib/runtime/update-guard";
import { RuntimeSleepCard } from "@/components/settings/runtime-sleep";
import { RuntimeAutoUpdateSetting } from "@/components/settings/runtime-auto-update";
import { RuntimeReleaseNotes } from "@/components/settings/runtime-release-notes";
import { RuntimeSizeCard, RuntimeResizeDialog, useRuntimeSize, type ResizeSection } from "@/components/settings/runtime-size";
import { AgentComputerIdentity, AgentComputerManagement } from "@/components/settings/workspace-general";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useSyncRuntimeUpdateAvailable } from "@/components/settings/use-runtime-update-available";
import type {
  CleanupKind,
  StorageCleanupItem,
  StorageInspectResult,
} from "@/app/api/admin/tenants/[tenantId]/storage/inspect/route";

/**
 * How often to re-read live status while the pill shows a transitional state
 * ("Starting"). A cold wake takes ~10–30s, so a few ticks cover it; the poll
 * stops entirely once the state settles.
 */
const TRANSITIONAL_STATUS_POLL_MS = 6_000;

export function MastraRuntimeSettings() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  // Storage cleanup and the always-on toggle are owner/admin-only (the APIs
  // enforce it); mirror that here. While the role is still resolving (null)
  // the controls stay disabled so members never see them flash enabled.
  const { activeRole, activeId, refresh: refreshSwitcher } = useActiveWorkspace();
  const canManageRuntime = activeRole === "owner" || activeRole === "admin";
  const [tenants, setTenants] = React.useState<TenantRow[] | null>(null);
  const [liveByTenant, setLiveByTenant] = React.useState<Record<string, TenantWithLive>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [provisioning, setProvisioning] = React.useState(false);
  const [provisionStage, setProvisionStage] =
    React.useState<ProvisioningStage | null>(null);
  const [provisionStartedAt, setProvisionStartedAt] = React.useState<
    number | null
  >(null);
  const [measuringStorage, setMeasuringStorage] = React.useState(false);
  const [runtimeVersion, setRuntimeVersion] = React.useState<RuntimeVersionState | null>(null);
  const [versionError, setVersionError] = React.useState<string | null>(null);
  const [updateActionError, setUpdateActionError] = React.useState<string | null>(null);
  const [versionLoading, setVersionLoading] = React.useState(false);
  const [updatingRuntime, setUpdatingRuntime] = React.useState(false);
  const [updateTarget, setUpdateTarget] = React.useState<TenantRow | null>(null);
  const [cleanupTarget, setCleanupTarget] = React.useState<TenantRow | null>(null);
  const [restartingRuntime, setRestartingRuntime] = React.useState(false);
  const [restartError, setRestartError] = React.useState<string | null>(null);
  const [restartTarget, setRestartTarget] = React.useState<TenantRow | null>(null);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/tenants", { cache: "no-store" });
      if (!res.ok) throw new Error(`Failed to load tenants: ${res.status}`);
      const json = (await res.json()) as { tenants: TenantRow[] };
      const visibleTenants = workspaceSlug
        ? json.tenants.filter((tenant) => tenant.slug === workspaceSlug)
        : json.tenants;
      setTenants(visibleTenants);
      const next: Record<string, TenantWithLive> = {};
      await Promise.all(
        visibleTenants.map(async (t) => {
          try {
            const r = await apiFetch(`/api/admin/tenants/${t.id}`, { cache: "no-store" });
            if (!r.ok) {
              next[t.id] = { tenant: t, live: null, liveError: `${r.status}` };
              return;
            }
            const detail = (await r.json()) as TenantWithLive;
            next[t.id] = detail;
          } catch (err) {
            next[t.id] = {
              tenant: t,
              live: null,
              liveError: err instanceof Error ? err.message : String(err),
            };
          }
        }),
      );
      setLiveByTenant(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [apiFetch, workspaceSlug]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // Quiet single-tenant live refetch for the transitional-state poll below.
  // Unlike `refresh()` it doesn't touch `loading` (no header-button spinner
  // flash every tick) and doesn't re-list tenants.
  const refreshLiveDetail = React.useCallback(
    async (target: TenantRow) => {
      try {
        const r = await apiFetch(`/api/admin/tenants/${target.id}`, { cache: "no-store" });
        if (!r.ok) return;
        const detail = (await r.json()) as TenantWithLive;
        setLiveByTenant((prev) => ({ ...prev, [target.id]: detail }));
      } catch {
        // Best-effort poll; the next tick (or a manual Refresh) retries.
      }
    },
    [apiFetch],
  );

  const tenant =
    tenants?.find((entry) => workspaceSlug ? entry.slug === workspaceSlug : entry.id === activeId) ??
    (!workspaceSlug && tenants && tenants.length > 0 ? tenants[0]! : null);

  const refreshRuntimeVersion = React.useCallback(
    async (target: TenantRow | null) => {
      if (!target) {
        setRuntimeVersion(null);
        setVersionLoading(false);
        return;
      }
      setVersionError(null);
      setVersionLoading(true);
      try {
        const res = await apiFetch(`/api/admin/tenants/${target.id}/runtime/version`, {
          cache: "no-store",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        setRuntimeVersion((await res.json()) as RuntimeVersionState);
      } catch (err) {
        setVersionError(err instanceof Error ? err.message : String(err));
      } finally {
        setVersionLoading(false);
      }
    },
    [apiFetch],
  );

  React.useEffect(() => {
    void refreshRuntimeVersion(tenant);
  }, [refreshRuntimeVersion, tenant]);

  // Keep the Settings rail dot in step with what this card says.
  useSyncRuntimeUpdateAvailable(
    runtimeVersion && !versionError
      ? runtimeVersion.updateAvailable && runtimeVersion.current.runtime_update_status !== "running"
      : null,
  );

  const onProvision = React.useCallback(
    async (tenant: TenantRow) => {
      setProvisioning(true);
      setProvisionStage("create-runtime");
      setProvisionStartedAt(Date.now());
      setError(null);
      try {
        const res = await apiFetch(`/api/admin/tenants/${tenant.id}/runtime`, {
          method: "POST",
        });
        if (!res.ok) {
          // Pre-stream errors (4xx from guard checks, 409 if already active) —
          // these come back as plain JSON, not SSE.
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
          };
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        if (!res.body) {
          throw new Error("provision response was empty");
        }

        const result = await consumeProvisionStream(res.body, (stage) =>
          setProvisionStage(stage),
        );
        if (!result) {
          throw new Error(
            "provision stream ended without a result — refresh to see current state",
          );
        }
        if (!result.ok) {
          const stage = result.stage ? ` [${result.stage}]` : "";
          throw new Error(`${result.error ?? "provision failed"}${stage}`);
        }
        if (result.warning) {
          setError(
            t("Created with warning: {warning}", { warning: result.warning }),
          );
        }
        // Same fire-and-forget event the create form dispatches so any
        // workspace-aware consumer wakes up and re-fetches.
        window.dispatchEvent(new Event("agent-os:runtime-created"));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setProvisioning(false);
        setProvisionStage(null);
        setProvisionStartedAt(null);
        await refresh();
      }
    },
    [apiFetch, refresh, t],
  );

  const onMeasureStorage = React.useCallback(
    async (tenant: TenantRow, opts: { onlyIfAwake?: boolean; quiet?: boolean } = {}) => {
      // `quiet` (the auto-measure on load) doesn't drive the button spinner or
      // surface errors — it's best-effort background refresh.
      if (!opts.quiet) {
        setMeasuringStorage(true);
        setError(null);
      }
      try {
        const res = await apiFetch(`/api/admin/tenants/${tenant.id}/storage/measure`, {
          method: "POST",
          headers: opts.onlyIfAwake ? { "Content-Type": "application/json" } : undefined,
          body: opts.onlyIfAwake ? JSON.stringify({ onlyIfAwake: true }) : undefined,
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        await refresh();
      } catch (err) {
        if (!opts.quiet) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!opts.quiet) setMeasuringStorage(false);
      }
    },
    [apiFetch, refresh],
  );

  // Show the used volume automatically on load: measure once per workspace, but
  // ONLY if the runtime is already serving (the server returns the cached value
  // without waking a scaled-to-zero runtime). The manual "Measure" button stays
  // for a forced fresh read.
  const autoMeasuredRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!tenant || autoMeasuredRef.current === tenant.id) return;
    autoMeasuredRef.current = tenant.id;
    void onMeasureStorage(tenant, { onlyIfAwake: true, quiet: true });
  }, [tenant, onMeasureStorage]);

  // Runs the server found in flight when it refused the update — the dialog
  // then shows the number and offers to go ahead anyway. Set from the 409,
  // not from the panel's count: the server's answer is the fresh one.
  const [updateBlockedBy, setUpdateBlockedBy] = React.useState<ActiveWork | null>(null);
  const onUpdateRuntime = React.useCallback(
    async (target: TenantRow, opts: { force?: boolean } = {}): Promise<boolean> => {
      setUpdatingRuntime(true);
      setUpdateActionError(null);
      try {
        const res = await apiFetch(`/api/admin/tenants/${target.id}/runtime/update`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force: opts.force === true }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
            blocked?: boolean;
            activeWork?: ActiveWork;
          };
          if (res.status === 409 && body.blocked && body.activeWork) {
            const activeWork = body.activeWork;
            setUpdateBlockedBy(activeWork);
            setRuntimeVersion((version) => version?.current.tenant_id === target.id
              ? { ...version, activeWork }
              : version);
            return false; // not an error — a question back to the person
          }
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        await refresh();
        await refreshRuntimeVersion(target);
        return true;
      } catch (err) {
        // A refused update deliberately leaves the saved update status alone.
        // Keep its action error separate: refreshing the version clears only
        // version-check errors, and must not make this click silently fail.
        setUpdateActionError(err instanceof Error ? err.message : String(err));
        await refreshRuntimeVersion(target);
        return true;
      } finally {
        setUpdatingRuntime(false);
      }
    },
    [apiFetch, refresh, refreshRuntimeVersion],
  );

  // The blunt recovery for a run the agent computer can't end on its own (a
  // tool call wedged behind a native dialog held a thread's lock for 40 min).
  // The route restarts the box and closes the run rows the restart ended.
  const onRestartRuntime = React.useCallback(
    async (target: TenantRow) => {
      setRestartingRuntime(true);
      setRestartError(null);
      try {
        const res = await apiFetch(`/api/admin/tenants/${target.id}/runtime/restart`, {
          method: "POST",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        await refresh();
      } catch (err) {
        setRestartError(err instanceof Error ? err.message : String(err));
      } finally {
        setRestartingRuntime(false);
      }
    },
    [apiFetch, refresh],
  );

  const detail = tenant ? liveByTenant[tenant.id] : undefined;
  const health = tenant ? (detail ? pickHealth(detail.tenant) : null) ?? pickHealth(tenant) : null;
  const liveStatus = detail?.live?.status ?? health?.runtime_state ?? null;

  // Auto-settle the "Starting" pill: while the provider reports a mid-rollout
  // state, poll the live detail until it lands on Running/Asleep — otherwise
  // the pill sits stale until a manual Refresh. Steady states never poll (an
  // idle tab issues zero requests), and the reads go through the provider's
  // management API, which never wakes a hibernating runtime. Hidden tabs skip
  // ticks rather than tearing the interval down, so returning to the tab
  // picks up on the next tick.
  React.useEffect(() => {
    if (!tenant || !isTransitionalRuntimeStatus(liveStatus)) return;
    const target = tenant;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void refreshLiveDetail(target);
    }, TRANSITIONAL_STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, [tenant, liveStatus, refreshLiveDetail]);
  // The row exists and reads `active`/`failed`, but the underlying provider
  // service is gone (deleted out-of-band). Surface a distinct re-provision
  // state instead of the dead-end RuntimeCard, whose only action ("Update to
  // latest") would just fail against a service that doesn't exist.
  const serviceMissing =
    tenant !== null &&
    tenant.status !== "absent" &&
    isMissingRuntimeService(liveStatus, detail?.liveError ?? null);

  const [storageRefreshToken, setStorageRefreshToken] = React.useState(0);
  const [resizeSection, setResizeSection] = React.useState<ResizeSection | null>(null);
  const size = useRuntimeSize(tenant && tenant.status !== "absent" && !serviceMissing ? tenant.id : null, storageRefreshToken);
  const canResize = activeRole === "owner" && size.state?.supported === true;

  return (
    <SettingsPage
      title={t("Overview")}
      description={t(isLocalEdition()
        ? "This agent computer's name, local storage and version."
        : "Manage this agent computer's identity, capacity, and power.")}
      width="content"
      actions={<SettingsRefreshButton onClick={() => {
        setStorageRefreshToken(token => token + 1);
        void refresh();
      }} loading={loading} />}
    >
      {error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
          <span className="font-medium text-rose-700 dark:text-rose-300">
            {t("Failed to load agent computer status:")}
          </span>{" "}
          <span className="text-muted-foreground">{error}</span>
        </div>
      ) : null}

      {tenant && <AgentComputerIdentity key={`identity:${tenant.id}`} tenant={tenant} role={activeRole}
        status={<RuntimeStatusBadge tenant={tenant} health={health} detail={detail} liveStatus={liveStatus} />}
        onRenamed={async (name) => {
          setTenants(previous => previous?.map(row => row.id === tenant.id ? { ...row, name } : row) ?? null);
          await refreshSwitcher();
        }} />}

      {tenants === null ? (
        error ? null : <Skeleton className="h-48 w-full" />
      ) : tenant === null ? (
        <CreatePanel onCreated={() => void refresh()} />
      ) : tenant.status === "absent" ? (
        <ProvisionPanel
          tenant={tenant}
          provisioning={provisioning}
          stage={provisionStage}
          startedAt={provisionStartedAt}
          onProvision={() => void onProvision(tenant)}
        />
      ) : serviceMissing ? (
        <MissingServicePanel
          tenant={tenant}
          provisioning={provisioning}
          stage={provisionStage}
          startedAt={provisionStartedAt}
          onReprovision={() => void onProvision(tenant)}
        />
      ) : (
        <>
          <RuntimeCard
            tenant={tenant}
            health={health}
            detail={detail}
            measuringStorage={measuringStorage}
            runtimeVersion={runtimeVersion}
            versionError={versionError}
            updateActionError={updateActionError}
            versionLoading={versionLoading}
            updatingRuntime={updatingRuntime}
            volumeGb={size.state?.supported ? size.state.volumeGb ?? null : null}
            storageLoading={size.loading}
            driveCapGb={size.state?.drive?.capGb ?? null}
            cloudStorage={size.state?.drive ?? null}
            canCleanupStorage={canManageRuntime}
            onMeasureStorage={() => void onMeasureStorage(tenant)}
            onCleanupStorage={() => setCleanupTarget(tenant)}
            onUpdateRuntime={() => setUpdateTarget(tenant)}
            canRestartRuntime={canManageRuntime}
            restartingRuntime={restartingRuntime}
            restartError={restartError}
            onRestartRuntime={() => setRestartTarget(tenant)}
            canUpdateRuntime={canManageRuntime}
            canResize={canResize}
            onResize={setResizeSection}
            compute={<RuntimeSizeCard state={size.state} error={size.error} loading={size.loading}
              canResize={activeRole === "owner"} onResize={() => setResizeSection("compute")} />}
            power={<RuntimeSleepCard canManage={canManageRuntime} refreshToken={storageRefreshToken} />}
            automaticUpdates={<RuntimeAutoUpdateSetting key={tenant.id} tenantId={tenant.id}
              canManage={canManageRuntime} refreshToken={storageRefreshToken} updating={updatingRuntime} />}
            audioInput={<AudioInputSettings key={tenant.id} refreshToken={storageRefreshToken} />}
          />
        </>
      )}
      {/* The personal edition has one agent computer, and it is the app: no
          way to delete it is offered there. */}
      {tenant && !isLocalEdition() && <AgentComputerManagement key={`management:${tenant.id}`} tenant={tenant} role={activeRole} />}
      {tenant && resizeSection && size.state && <RuntimeResizeDialog tenantId={tenant.id} state={size.state} section={resizeSection}
        onClose={() => setResizeSection(null)} onResized={() => {
          setResizeSection(null);
          void size.refresh();
          void refresh();
        }} />}
      <UpdateRuntimeDialog
        tenant={updateTarget}
        currentVersion={imageTag(runtimeVersion?.current?.image_ref ?? updateTarget?.runtime_image_ref)}
        latestVersion={runtimeVersion?.latest?.version ?? null}
        releaseNotes={runtimeVersion?.releaseNotes}
        updating={updatingRuntime}
        // Before the first click: the panel's count. After a refusal: the
        // server's, which is what the person is actually overriding.
        activeWork={updateBlockedBy ?? (versionError ? null : runtimeVersion?.activeWork) ?? null}
        blocked={updateBlockedBy !== null}
        onCancel={() => {
          if (updatingRuntime) return;
          setUpdateTarget(null);
          setUpdateBlockedBy(null);
        }}
        onConfirm={() => {
          if (!updateTarget) return;
          const force = updateBlockedBy !== null;
          void onUpdateRuntime(updateTarget, { force }).then((done) => {
            if (done) {
              setUpdateTarget(null);
              setUpdateBlockedBy(null);
            }
          });
        }}
      />
      <RestartRuntimeDialog
        tenant={restartTarget}
        activeWork={runtimeVersion?.activeWork ?? null}
        restarting={restartingRuntime}
        onCancel={() => {
          if (restartingRuntime) return;
          setRestartTarget(null);
        }}
        onConfirm={() => {
          if (!restartTarget) return;
          void onRestartRuntime(restartTarget).finally(() => setRestartTarget(null));
        }}
      />
      <StorageCleanupDialog
        tenant={cleanupTarget}
        onClose={() => setCleanupTarget(null)}
        onCleaned={() => { setStorageRefreshToken(token => token + 1); void refresh(); }}
      />
    </SettingsPage>
  );
}

function CreatePanel({ onCreated }: { onCreated: () => void }) {
  const t = useT();

  return (
    <div className="flex flex-col items-center gap-4 rounded-lg border bg-card px-4 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Server className="size-5" />
      </div>
      <div className="max-w-md space-y-1">
        <h2 className="text-base font-semibold">{t("Create your agent computer")}</h2>
        <p className="text-xs text-muted-foreground text-balance">
          {t("We'll spin up an Agent OS agent computer for you. Pick a slug - it becomes part of your agent computer's hostname and can't be changed later.")}
        </p>
      </div>

      <RuntimeCreateForm
        className="flex w-full max-w-md flex-col gap-3 text-left"
        onSuccess={onCreated}
      />
    </div>
  );
}

/**
 * True when the workspace_runtimes row still exists (status active/failed) but
 * its provider service is gone. The live probe reports `not_found` once the
 * provider's service is deleted out-of-band; the defensive liveError match
 * covers a probe that threw with the provider's "could not find service"
 * wording instead of resolving cleanly.
 */
function isMissingRuntimeService(
  liveStatus: string | null,
  liveError: string | null,
): boolean {
  if (liveStatus === "not_found") return true;
  return !!liveError && /could not find|not found/i.test(liveError);
}

/**
 * Empty-state for an existing workspace whose runtime was destroyed (or
 * never provisioned). The slug is already locked in (it's the workspace
 * slug), so this is a single-button confirmation rather than the full
 * `RuntimeCreateForm`.
 *
 * While provisioning is in flight we render the provisioning loader plus the
 * *actual* current stage (streamed back from `POST /runtime`) and an
 * elapsed-time counter. Stage labels are stable strings translated via
 * `useT()`; the elapsed counter is purely cosmetic but answers the most
 * common "is this still doing anything?" worry.
 */
function ProvisionPanel({
  tenant,
  provisioning,
  stage,
  startedAt,
  onProvision,
}: {
  tenant: TenantRow;
  provisioning: boolean;
  stage: ProvisioningStage | null;
  startedAt: number | null;
  onProvision: () => void;
}) {
  const t = useT();

  return (
    <div className="flex flex-col items-center gap-4 rounded-lg border bg-card px-4 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Server className="size-5" />
      </div>
      <div className="max-w-md space-y-1">
        <h2 className="text-base font-semibold">
          {t("Set up this agent computer")}
        </h2>
        <p className="text-xs text-muted-foreground text-balance">
          {t("This agent computer isn't provisioned yet. Spin one up to get back to building agents.")}
        </p>
        <p className="text-[11px] text-muted-foreground">
          <span className="text-muted-foreground/70">{t("Agent computer:")}</span>{" "}
          <span className="font-mono">{tenant.slug}</span>
        </p>
      </div>

      {provisioning ? (
        <div className="flex w-full max-w-md flex-col gap-3">
          <ProvisionLoader stage={stage} startedAt={startedAt} />
          <p className="text-center text-[11px] text-muted-foreground">
            {t("This takes about 3-5 minutes the first time. Don't refresh.")}
          </p>
        </div>
      ) : (
        <Button
          type="button"
          size="sm"
          onClick={onProvision}
          className="gap-1.5"
        >
          <Plus className="size-3.5" />
          {t("Create agent computer")}
        </Button>
      )}
    </div>
  );
}


/**
 * Empty-state for a *dangling* runtime: the `workspace_runtimes` row still
 * exists (and may read `active`), but the underlying provider service was
 * deleted out-of-band, so the live probe returns `not_found`. The normal
 * RuntimeCard would offer only "Update to latest", which fails against a
 * service that doesn't exist — a dead end. This panel explains the state
 * honestly and offers a fresh re-provision behind a data-loss confirm.
 *
 * Note the data boundary: the workspace, Drive files, and settings live in the
 * control plane (Supabase/R2) and are unaffected. Chat history, agents, and
 * connected-channel secrets live on the runtime's volume — recoverable only if
 * that volume survived (an ops re-attach, not something this button can do).
 * A fresh re-provision here tears down any surviving volume and starts clean.
 */
function MissingServicePanel({
  tenant,
  provisioning,
  stage,
  startedAt,
  onReprovision,
}: {
  tenant: TenantRow;
  provisioning: boolean;
  stage: ProvisioningStage | null;
  startedAt: number | null;
  onReprovision: () => void;
}) {
  const t = useT();
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-rose-500/30 bg-rose-500/5 p-4">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-300">
          <AlertTriangle className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-rose-700 dark:text-rose-300">
            {t("Agent computer service missing")}
          </h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {t("The service for this agent computer no longer exists on the provider — it was likely deleted outside the app. Your agent computer, Drive files, and settings are safe (they're stored separately). Chat history, agents, and connected-channel secrets live on the agent computer and can only be recovered if its storage volume still exists.")}
          </p>
          <p className="mt-2 text-[11px] text-muted-foreground">
            <span className="text-muted-foreground/70">{t("Agent computer:")}</span>{" "}
            <span className="font-mono">{tenant.slug}</span>
          </p>
        </div>
      </div>

      {provisioning ? (
        <div className="flex w-full flex-col items-center gap-3 pt-1">
          <ProvisionLoader stage={stage} startedAt={startedAt} />
          <p className="text-center text-[11px] text-muted-foreground">
            {t("This takes about 3-5 minutes the first time. Don't refresh.")}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-md border bg-card/60 p-3">
          <p className="text-[11px] leading-5 text-muted-foreground">
            {t("To recover the existing agent computer data (if the storage volume survived), contact support to re-attach it — that can't be done from here. Otherwise, re-provision a fresh agent computer to get agents working again.")}
          </p>
          <div>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={() => setConfirmOpen(true)}
              className="gap-1.5"
            >
              <RefreshCw className="size-3.5" />
              {t("Re-provision a fresh agent computer")}
            </Button>
          </div>
        </div>
      )}

      {confirmOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reprovision-title"
        >
          <div className="w-full max-w-md rounded-xl border bg-card p-4 shadow-lg">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-300">
                <AlertTriangle className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="reprovision-title" className="text-sm font-semibold">
                  {t("Re-provision a fresh agent computer?")}
                </h2>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {t("This creates a brand-new agent computer for")}{" "}
                  <span className="font-mono">{tenant.slug}</span>
                  {". "}
                  {t("Any agent computer-local data that still exists (chat history, agents, connected-channel secrets) will be discarded. Drive files and agent computer settings are not affected. This can't be undone.")}
                </p>
              </div>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmOpen(false)}
              >
                {t("Cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => {
                  setConfirmOpen(false);
                  onReprovision();
                }}
                className="gap-1.5"
              >
                <RefreshCw className="size-3.5" />
                {t("Re-provision")}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** What each kind of removable row is called, and why removing it loses nothing. */
const CLEANUP_KIND_COPY: Record<CleanupKind, { title: string; detail: string }> = {
  "attachment-copies": {
    title: "Copies of chat attachments",
    detail: "The originals stay in Drive. The agent gets them again if the chat continues.",
  },
  packages: {
    title: "Installed packages (node_modules)",
    detail: "An agent installed these for its work. They can be installed again.",
  },
  "npm-cache": {
    title: "npm download cache",
    detail: "npm downloads these again when they're needed.",
  },
  browser: {
    title: "Browser downloaded by an agent",
    detail: "A browser an agent downloaded for testing. This agent computer has its own.",
  },
};

/**
 * Storage cleanup dialog. On open it inspects the runtime volume
 * (`POST /storage/inspect`) and offers three independent levers:
 *  - a bulk checkbox for stale background-run event logs (safe; active runs are
 *    left untouched by the server's 60-minute mtime filter),
 *  - rows of things that can be fetched again, one kind per chat: copies of
 *    chat attachments Drive still holds, and downloads an agent's commands
 *    made. Nothing else is offered — not whole chat folders, not files an
 *    agent made — and the cleanup route enforces the same rule, and
 *  - an opt-in "reset observability traces" toggle that warns it restarts the
 *    runtime (the only way to actually reclaim the held-open DuckDB file).
 *
 * Rows name the agent and, for the viewer's own chats only, the chat's title
 * and the copied files' names: an admin never sees another member's.
 */
function StorageCleanupDialog({
  tenant,
  onClose,
  onCleaned,
}: {
  tenant: TenantRow | null;
  onClose: () => void;
  onCleaned: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [loading, setLoading] = React.useState(false);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [data, setData] = React.useState<StorageInspectResult | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [cleanEvents, setCleanEvents] = React.useState(false);
  const [resetObs, setResetObs] = React.useState(false);
  const [freed, setFreed] = React.useState<number | null>(null);
  const [keptCount, setKeptCount] = React.useState(0);

  const open = tenant !== null;
  const tenantId = tenant?.id ?? null;

  const inspect = React.useCallback(async () => {
    if (!tenantId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/storage/inspect`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as StorageInspectResult & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body);
      setCleanEvents((body.events?.staleCount ?? 0) > 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [apiFetch, tenantId]);

  // (Re)inspect whenever the dialog opens for a tenant; reset transient state.
  React.useEffect(() => {
    if (!open) return;
    setSelected(new Set());
    setResetObs(false);
    setFreed(null);
    setKeptCount(0);
    setData(null);
    void inspect();
  }, [open, inspect]);

  if (!open || !tenant) return null;

  const events = data?.events ?? null;
  const observability = data?.observability ?? null;
  const items = data?.items ?? [];
  const selectedItems = items.filter((item) => selected.has(item.id));
  const allSelected = items.length > 0 && selectedItems.length === items.length;

  const selectedBytes =
    selectedItems.reduce((sum, item) => sum + item.bytes, 0) +
    (cleanEvents ? events?.staleBytes ?? 0 : 0) +
    (resetObs ? observability?.bytes ?? 0 : 0);
  const nothingSelected = selectedItems.length === 0 && !cleanEvents && !resetObs;

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(items.map((item) => item.id)));
  };

  // "Agent · chat" for a row. Another member's chat title and the private
  // agents the viewer can't run are never sent, so they read generically.
  const whereLabel = (item: StorageCleanupItem) => {
    const agent = item.agentName ?? t("A private agent");
    const chat = item.mine ? item.chatTitle ?? t("Your chat") : t("Another member's chat");
    return `${agent} · ${chat}`;
  };

  const onConfirm = async () => {
    if (!tenantId || nothingSelected) return;
    setRunning(true);
    setError(null);
    setFreed(null);
    setKeptCount(0);
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/storage/cleanup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categories: cleanEvents ? ["background-run-events"] : [],
          paths: selectedItems.flatMap((item) => item.paths),
          resetObservability: resetObs,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        freedBytes?: number | null;
        keptCount?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setFreed(body.freedBytes ?? 0);
      setKeptCount(body.keptCount ?? 0);
      setSelected(new Set());
      setResetObs(false);
      onCleaned();
      await inspect();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="storage-cleanup-title"
    >
      <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border bg-card shadow-lg">
        <div className="flex items-start gap-3 border-b p-4">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
            <HardDrive className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id="storage-cleanup-title" className="text-sm font-semibold">
              {t("Clean up local storage")}
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {t("Select what to remove to free space on")}{" "}
              <span className="font-mono">{tenant.slug}</span>
              {data ? <>. {t("Currently using {used}.", { used: formatBytes(data.totalBytes) })}</> : "."}
            </p>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {loading || (!data && !error) ? (
            <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t("Inspecting storage… this may wake a cold agent computer.")}
            </div>
          ) : error && !data ? (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Bulk-safe: stale background run logs */}
              {events && events.staleBytes > 0 ? (
                <label className="flex cursor-pointer items-start gap-2 rounded-md border bg-muted/20 p-2.5">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-3.5 accent-rose-600"
                    checked={cleanEvents}
                    onChange={(e) => setCleanEvents(e.target.checked)}
                    disabled={running}
                  />
                  <span className="min-w-0 flex-1 text-xs">
                    <span className="font-medium">{t("Background run logs")}</span>
                    <span className="ml-1 text-muted-foreground">{formatBytes(events.staleBytes)}</span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {t("{count} log files not written in the last hour. Active runs are kept.", {
                        count: events.staleCount,
                      })}
                    </span>
                  </span>
                </label>
              ) : null}

              {/* What can be fetched again, one kind per chat. Nothing else is
                  offered: files an agent made may exist nowhere else. */}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t("Safe to remove")}
                  </span>
                  {items.length > 1 ? (
                    <button
                      type="button"
                      onClick={toggleAll}
                      disabled={running}
                      className="text-[11px] font-medium text-rose-600 hover:underline disabled:opacity-50 dark:text-rose-400"
                    >
                      {allSelected ? t("Clear selection") : t("Select all")}
                    </button>
                  ) : null}
                </div>
                <p className="mb-2 text-[11px] leading-4 text-muted-foreground">
                  {t(
                    "Only copies and downloads that can be fetched again are listed, and nothing from chats used in the last hour. Files an agent made are kept: to remove one, right-click it in that chat's Files.",
                  )}
                </p>
                {items.length === 0 ? (
                  <p className="rounded-md border bg-muted/20 p-2.5 text-[11px] text-muted-foreground">
                    {t("Nothing else here is safe to remove right now.")}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1">
                    {items.map((item) => (
                      <label
                        key={item.id}
                        className="flex cursor-pointer items-start gap-2 rounded-md border bg-muted/10 p-2 hover:bg-muted/30"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 size-3.5 accent-rose-600"
                          checked={selected.has(item.id)}
                          onChange={() => toggle(item.id)}
                          disabled={running}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="min-w-0 truncate text-xs font-medium">
                              {t(CLEANUP_KIND_COPY[item.kind].title)}
                            </span>
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              {formatBytes(item.bytes)}
                            </span>
                          </span>
                          <span className="block truncate text-[11px] text-muted-foreground" title={whereLabel(item)}>
                            {whereLabel(item)}
                          </span>
                          {item.fileNames.length > 0 ? (
                            <span
                              className="block truncate font-mono text-[10px] text-muted-foreground"
                              title={item.fileNames.join("\n")}
                            >
                              {item.fileNames.join(", ")}
                            </span>
                          ) : null}
                          <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                            {t(CLEANUP_KIND_COPY[item.kind].detail)}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Opt-in: reset observability traces (restarts the runtime) */}
              {observability && observability.bytes > 0 ? (
                <label className="flex cursor-pointer items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-2.5">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-3.5 accent-amber-600"
                    checked={resetObs}
                    onChange={(e) => setResetObs(e.target.checked)}
                    disabled={running}
                  />
                  <span className="min-w-0 flex-1 text-xs">
                    <span className="font-medium text-amber-800 dark:text-amber-200">
                      {t("Reset observability traces")}
                    </span>
                    <span className="ml-1 text-muted-foreground">{formatBytes(observability.bytes)}</span>
                    <span className="mt-0.5 block text-[11px] text-amber-700 dark:text-amber-300">
                      {t("Restarts the agent computer to reclaim the space. All trace history is lost and agents are briefly unavailable.")}
                    </span>
                  </span>
                </label>
              ) : null}

              {freed != null ? (
                <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                  {t("Freed {freed}. Storage usage updated.", { freed: formatBytes(freed) })}
                  {keptCount > 0 ? (
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {t("{count} items were kept because they changed after the list was made.", {
                        count: keptCount,
                      })}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {error && data ? (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {error}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t p-4">
          <span className="text-[11px] text-muted-foreground">
            {nothingSelected ? t("Nothing selected") : t("Will free up to {bytes}", { bytes: formatBytes(selectedBytes) })}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={running}>
              {freed != null ? t("Done") : t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void onConfirm()}
              disabled={running || loading || nothingSelected}
              className="gap-1.5"
            >
              {running ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
              {running ? t("Cleaning up…") : t("Delete selected")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * One consequence of restarting the box, as the two dialogs below list them.
 * The tone is the icon's colour only — the sentence stays in the foreground
 * colour so the list reads as one voice, with the mark saying good/bad.
 */
function ConsequenceRow({
  tone,
  icon,
  children,
}: {
  tone: "ok" | "warn" | "bad" | "muted";
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  const tones = {
    ok: "text-emerald-600 dark:text-emerald-400",
    warn: "text-amber-600 dark:text-amber-400",
    bad: "text-red-600 dark:text-red-400",
    muted: "text-muted-foreground",
  } as const;
  return (
    <li className="flex items-start gap-2.5 text-xs leading-5">
      <span className={cn("mt-1 flex size-3.5 shrink-0 items-center justify-center", tones[tone])}>
        {icon}
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/**
 * The run-check row, shared by both dialogs. It is the one line a person
 * needs before either click, so it comes first and it always says something:
 * a pass in green, a count in red, and "couldn't check" when the control
 * plane returned no count — a warning that shows only on failure reads, the
 * rest of the time, as no check having been made.
 */
function RunsInProgressRow({
  activeWork,
  ending,
}: {
  activeWork: ActiveWork | null;
  ending: "update" | "restart";
}) {
  const t = useT();
  if (!activeWork) {
    return (
      <ConsequenceRow tone="warn" icon={<AlertTriangle className="size-3.5" />}>
        {t("Runs in progress could not be checked.")}
      </ConsequenceRow>
    );
  }
  const total = activeWorkTotal(activeWork);
  if (total === 0) {
    return (
      <ConsequenceRow tone="ok" icon={<Check className="size-3.5" />}>
        {t("No runs in progress — nothing will be cut off.")}
      </ConsequenceRow>
    );
  }
  return (
    <ConsequenceRow tone="bad" icon={<AlertTriangle className="size-3.5" />}>
      <span className="font-medium">
        {ending === "update"
          ? runsOnComputerLabel(total, t)
          : t("{count} runs in progress will be cancelled.", { count: total })}
      </span>
      {activeWork.tasks > 0 && activeWork.runs + activeWork.tasks === total ? (
        <span className="ml-1.5 text-muted-foreground">
          {t("{runs} runs · {tasks} scheduled tasks", {
            runs: activeWork.runs,
            tasks: activeWork.tasks,
          })}
        </span>
      ) : null}
      {ending === "update" && (
        <span className="block text-muted-foreground">
          {t("This count includes other members’ agents and runs started in connected channels.")}
        </span>
      )}
    </ConsequenceRow>
  );
}

function RestartRuntimeDialog({
  tenant,
  restarting,
  activeWork,
  onCancel,
  onConfirm,
}: {
  tenant: TenantRow | null;
  restarting: boolean;
  /** The panel's count — a restart is the blunt tool and is never gated, but
   * the person still deserves the number. */
  activeWork: ActiveWork | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  if (!tenant) return null;
  const activeRuns = activeWork ? activeWorkTotal(activeWork) : 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !restarting) onCancel();
      }}
    >
      <DialogContent className="max-w-md" showCloseButton={!restarting}>
        <DialogHeader>
          <DialogTitle>{t("Restart agent computer?")}</DialogTitle>
          <DialogDescription>
            <span className="font-mono">{tenant.slug}</span>
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col gap-2 px-5 pt-1 pb-4">
          <RunsInProgressRow activeWork={activeWork} ending="restart" />
          <ConsequenceRow tone="muted" icon={<Clock className="size-3.5" />}>
            {t("Agents are unavailable for about a minute while it restarts.")}
          </ConsequenceRow>
          <ConsequenceRow tone="muted" icon={<Check className="size-3.5" />}>
            {t("Memory, files, agents, and secrets are kept.")}
          </ConsequenceRow>
        </ul>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={restarting}>
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            variant={activeRuns > 0 ? "destructive" : "default"}
            onClick={onConfirm}
            disabled={restarting}
            className="gap-1.5"
          >
            {restarting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RotateCcw className="size-3.5" />
            )}
            {restarting ? t("Restarting…") : t("Restart agent computer")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UpdateRuntimeDialog({
  tenant,
  currentVersion,
  latestVersion,
  releaseNotes,
  updating,
  activeWork,
  blocked,
  onCancel,
  onConfirm,
}: {
  tenant: TenantRow | null;
  /** The tag the box runs now, as the panel shows it. */
  currentVersion: string | null;
  latestVersion: string | null;
  releaseNotes?: RuntimeVersionState["releaseNotes"];
  updating: boolean;
  /** Runs the update would end — the panel's count, or the server's after a refusal. */
  activeWork: ActiveWork | null;
  /** The server refused once; the confirm button now means "update anyway". */
  blocked: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  if (!tenant) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !updating) onCancel();
      }}
    >
      <DialogContent className="max-w-md" showCloseButton={!updating}>
        <DialogHeader>
          <DialogTitle>{t("Update agent computer?")}</DialogTitle>
          {/* The transition, stated once, in the same tags the panel shows —
              not buried mid-sentence. */}
          <DialogDescription className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="font-mono">{tenant.slug}</span>
            {latestVersion ? (
              <>
                <span aria-hidden>·</span>
                <span className="font-mono">{currentVersion ?? "…"}</span>
                <ArrowRight className="size-3 shrink-0" aria-label={t("to")} />
                <span className="font-mono text-foreground">{latestVersion}</span>
              </>
            ) : null}
          </DialogDescription>
          <p className="text-sm">{t("Updating restarts this computer. Any runs still in progress will stop.")}</p>
        </DialogHeader>
        <ul className="flex flex-col gap-2 px-5 pt-1 pb-4">
          <RunsInProgressRow activeWork={activeWork} ending="update" />
          <ConsequenceRow tone="muted" icon={<Clock className="size-3.5" />}>
            {t("Agents are unavailable for about a minute while it restarts.")}
          </ConsequenceRow>
          <ConsequenceRow tone="muted" icon={<Check className="size-3.5" />}>
            {t("Memory, files, agents, and secrets are kept.")}
          </ConsequenceRow>
        </ul>
        {releaseNotes && <div className="px-5 pt-1 pb-4"><RuntimeReleaseNotes notes={releaseNotes} initiallyOpen /></div>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={updating}>
            {t("Cancel")}
          </Button>
          {/* Offer to stop runs only once the server has actually
              refused: the first click is never forced, so a count that went
              stale in the panel gets re-checked instead of overridden. */}
          <Button
            type="button"
            variant={blocked ? "destructive" : "default"}
            onClick={onConfirm}
            disabled={updating}
            className="gap-1.5"
          >
            {updating ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            {updating
              ? t("Updating…")
              : blocked
                ? t("Stop runs and update")
                : t("Update agent computer")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
