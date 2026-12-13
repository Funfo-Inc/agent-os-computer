"use client";

import * as React from "react";
import { CirclePause, Loader2 } from "lucide-react";

import { RuntimeUpdateWindowRow } from "@/components/settings/runtime-update-window";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { UpdateWindow } from "@/lib/runtime/update-window";
import { cn } from "@/lib/utils";

type UpdateSettings = {
  supported: boolean;
  autoUpdateEnabled: boolean;
  updateStatus: string;
  /** False until the update-hours column exists; then the row stays hidden. */
  updateWindowSupported?: boolean;
  updateWindow?: UpdateWindow | null;
};

// The parent keys this component by tenant id, isolating in-flight saves when
// switching computers. No provider call is needed to load or save the policy.
export function RuntimeAutoUpdateSetting({ tenantId, canManage, refreshToken, updating }: {
  tenantId: string;
  canManage: boolean;
  refreshToken: number;
  updating: boolean;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const id = React.useId();
  const [settings, setSettings] = React.useState<UpdateSettings | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [notice, setNotice] = React.useState<string | null>(null);
  const revision = React.useRef(0);
  const path = `/api/admin/tenants/${tenantId}/runtime/auto-update`;

  React.useEffect(() => {
    const controller = new AbortController();
    const startedAt = revision.current;
    setLoading(true);
    void (async () => {
      try {
        const response = await apiFetch(path, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
        if (!controller.signal.aborted && startedAt === revision.current) {
          setSettings(body as UpdateSettings);
          setError(null);
          setNotice(null);
        }
      } catch (err) {
        if (!controller.signal.aborted && startedAt === revision.current) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [apiFetch, path, refreshToken, updating]);

  async function save() {
    if (!canManage || !settings || saving || loading) return;
    revision.current += 1;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const response = await apiFetch(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoUpdateEnabled: !settings.autoUpdateEnabled }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
      setSettings(body as UpdateSettings);
      setNotice(body.autoUpdateEnabled ? "Automatic updates are on." : "Automatic updates are off.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      // Invalidate reads begun during the save as well as before it.
      revision.current += 1;
      setSaving(false);
    }
  }

  async function saveWindow(next: UpdateWindow | null): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!canManage) return { ok: false, error: "Only an owner or admin can change automatic updates." };
    revision.current += 1;
    setNotice(null);
    try {
      const response = await apiFetch(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updateWindow: next }),
      });
      const body = await response.json();
      if (!response.ok) return { ok: false, error: body.error ?? `HTTP ${response.status}` };
      setSettings(body as UpdateSettings);
      setNotice("Update time saved.");
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      revision.current += 1;
    }
  }

  if (settings && !settings.supported) return null;
  return <div className="space-y-3 border-t pt-4">
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <p id={`${id}-label`} className="text-sm font-medium">{t("Automatic updates")}</p>
        <p id={`${id}-description`} className="text-xs leading-5 text-muted-foreground">
          {t("Recommended: update while idle, with a brief restart.")}
        </p>
      </div>
      {settings ? <div className="flex shrink-0 items-center gap-2 pt-0.5">
        {saving && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label={t("Saving…")} />}
        <button type="button" role="switch" aria-checked={settings.autoUpdateEnabled}
          aria-labelledby={`${id}-label`} aria-describedby={cn(`${id}-description`, !settings.autoUpdateEnabled && `${id}-manual`)}
          disabled={!canManage || saving || loading} onClick={() => void save()}
          className={cn("flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50", settings.autoUpdateEnabled ? "agent-os-switch-checked" : "bg-muted-foreground/30")}>
          <span className={cn("size-4 rounded-full shadow-sm transition-transform", settings.autoUpdateEnabled ? "translate-x-4 bg-white" : "bg-background")} />
        </button>
      </div> : loading ? <Skeleton className="mt-0.5 h-5 w-9 shrink-0 rounded-full" />
        : <span className="text-xs text-muted-foreground">{t("Unknown")}</span>}
    </div>
    {settings && !settings.autoUpdateEnabled && <div id={`${id}-manual`} className="flex gap-2.5 rounded-lg bg-muted/50 p-3 text-xs leading-5">
      <CirclePause className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{t("Manual updates")}</p>
        <p className="text-muted-foreground">{t("Use Update now for security fixes and improvements when available. Automatic updates stay off.")}</p>
        {(updating || settings.updateStatus === "running") && <p className="text-muted-foreground">{t("An update already in progress will finish.")}</p>}
        {settings.updateStatus === "failed" && <p className="text-amber-700 dark:text-amber-400">{t("The last update failed. Review the error below before turning automatic updates back on.")}</p>}
      </div>
    </div>}
    {settings?.autoUpdateEnabled && settings.updateWindowSupported && <RuntimeUpdateWindowRow
      hours={settings.updateWindow ?? null} canManage={canManage} onSave={saveWindow} />}
    {!canManage && <p className="text-xs text-muted-foreground">{t("Only an owner or admin can change automatic updates.")}</p>}
    {error && <p role="alert" className="break-words text-xs text-destructive">{t("Could not load or save automatic updates:")} {t(error)}</p>}
    <p role="status" className="sr-only">{notice ? t(notice) : ""}</p>
  </div>;
}
