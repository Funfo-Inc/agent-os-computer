"use client";

import { SettingsPage, SettingsSelect } from "@/components/settings/settings-page";

import {
  Archive,
  Download,
  ExternalLink,
  HardDrive,
  Loader2,
  TriangleAlert,
} from "lucide-react";
import * as React from "react";

import { formatBytes } from "@/components/settings/mastra-runtime-card";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import { useRuntimeResource } from "@/components/settings/use-runtime-resource";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import type { LocalArchiveUsage } from "@/lib/local/archive-trim";
import { settingsKeys } from "@/lib/query/keys";
import type { TraceRetentionResult } from "@/app/api/admin/tenants/[tenantId]/traces/retention/route";

/**
 * Settings → Agent computer → Data retention.
 *
 * Both of the agent computer's growing stores in one place, because the
 * operator's question is one question: what is kept, for how long, and where
 * does it go when it ages out.
 *
 * The two windows look alike and mean different things, which the copy has to
 * carry:
 *  - Traces age from the live DuckDB into Parquet on cloud storage and stay
 *    fully readable in Audit → Traces → Archive. Shortening the window trades
 *    query speed for headroom; it does not lose data. Its ceiling is a safety
 *    limit — the hot store is what DuckDB queries under a fixed memory budget,
 *    and an oversized store is what broke trace queries before the archive
 *    existed (docs/plans/observability-history.md).
 *  - Run logs are deleted from local storage a fixed number of days after their
 *    run, with no backup (since agent computer 0.287.0). Nothing in the app
 *    reads a finished run's log, so there is nothing to choose here.
 *
 * Raising the trace window does not pull archived data back into the hot
 * store.
 */

/**
 * SPA-friendly click handler for a real `<a href>`: cmd/ctrl/shift/middle-click
 * keep the browser's new-tab behavior; a plain click stays an in-shell nav.
 */
function shellNavClick(href: string) {
  return (event: React.MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    updateShellUrl(href);
  };
}

/** Trace windows offered. Capped well below the log presets on purpose. */
const TRACE_RETENTION_PRESETS = [7, 14, 30, 45, 60, 90];

export function DataRetentionSettings() {
  const t = useT();
  const { activeRole } = useActiveWorkspace();
  const canEdit = activeRole === "owner" || activeRole === "admin";

  return (
    <SettingsPage
      title={t("Data retention")}
      description={t("How long traces and run logs stay on the agent computer, and what happens to them afterwards.")}
    >
      {!canEdit ? (
        <div className="rounded-lg border p-4 text-xs text-muted-foreground">
          {t("Data retention is available to agent computer owners and admins.")}
        </div>
      ) : (
        <>
          {isLocalEdition() ? <LocalArchiveLimit /> : null}
          <TraceRetentionSection />
          <RunLogSection />
        </>
      )}
    </SettingsPage>
  );
}

/* ----------------------------------------------------- local archive limit */

/**
 * A local edition only. In the cloud the archives below go to cloud storage
 * and are kept. Here they go to the same disk the person works on, so they
 * share one size limit and the oldest days are deleted past it
 * (`src/lib/local/archive-budget.ts`).
 */
function LocalArchiveLimit() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const { data } = useRuntimeResource<LocalArchiveUsage>(
    settingsKeys.runtime("local-archive"),
    async (id, signal) => {
      const res = await apiFetch(`/api/admin/tenants/${id}/local-archive`, { cache: "no-store", signal });
      const body = (await res.json().catch(() => ({}))) as LocalArchiveUsage & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      return body;
    },
  );
  if (!data) return null;

  const filled = data.maxBytes > 0 ? Math.min(100, Math.round((data.usedBytes / data.maxBytes) * 100)) : 0;
  return (
    <section className="rounded-xl border bg-card p-5">
      <div className="flex items-start gap-3">
        <HardDrive className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">{t("Archive on this computer")}</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {data.maxBytes === 0
              ? t(
                  "Nothing is archived on this computer. Traces are deleted once they pass the window below.",
                )
              : t(
                  "Traces that pass the window below are archived on this computer's disk, up to {limit}. Past that, the oldest days are deleted.",
                  { limit: formatBytes(data.maxBytes) },
                )}
          </p>
          {data.maxBytes > 0 ? (
            <div className="mt-3">
              <div
                className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={filled}
                aria-label={t("Archive on this computer")}
              >
                <div className="h-full rounded-full bg-foreground/70" style={{ width: `${filled}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {t("{used} of {limit} used", {
                  used: formatBytes(data.usedBytes),
                  limit: formatBytes(data.maxBytes),
                })}
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ traces */

function TraceRetentionSection() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  // These files hold whole conversations, unfiltered, so only the owner may
  // take them (the server enforces it; this hides a button that would fail).
  const canDownload = useActiveWorkspace().activeRole === "owner";
  const workspaceSlug = useWorkspaceSlug();
  const { data, tenantId, error, loading, refresh } = useRuntimeResource<TraceRetentionResult>(
    settingsKeys.runtime("trace-retention"),
    async (id, signal) => {
      const res = await apiFetch(`/api/admin/tenants/${id}/traces/retention`, {
        cache: "no-store",
        signal,
      });
      const body = (await res.json().catch(() => ({}))) as TraceRetentionResult & {
        error?: string;
      };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      return body;
    },
  );

  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [downloading, setDownloading] = React.useState<string | null>(null);

  const setRetention = async (retentionDays: number) => {
    if (!tenantId) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/traces/retention`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ retentionDays }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      await refresh();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const download = async (partitionId: string) => {
    if (!tenantId) return;
    setDownloading(partitionId);
    try {
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/traces/retention`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partitionId }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        downloadUrl?: string;
        error?: string;
      };
      if (!res.ok || !body.downloadUrl) throw new Error(body.error ?? `HTTP ${res.status}`);
      window.location.href = body.downloadUrl;
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(null);
    }
  };

  if (loading && !data) return <Skeleton className="h-48 w-full" />;
  if (error && !data) {
    return (
      <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
        {error}
      </div>
    );
  }
  if (!data) return null;

  const overWarn = data.retentionDays > data.warnRetentionDays;
  const archiveHref = `${buildModuleUrl(workspaceSlug, "audit", "Traces")}?source=archive`;

  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="border-b bg-muted/20 p-5">
        <h2 className="text-sm font-semibold">{t("Traces")}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {isLocalEdition()
            ? t(
                "Older traces move to compressed files on this computer and stay readable under Audit → Traces → Archive, until the archive limit above deletes the oldest days.",
              )
            : t(
                "Older traces move to cloud storage and stay readable under Audit → Traces → Archive. Shortening this window keeps the live view fast; it doesn't delete anything.",
              )}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 p-5">
        <label className="w-full text-sm font-medium @md/agent:w-auto @md/agent:mr-auto" htmlFor="trace-retention">
          {t("Keep traces live for")}
        </label>
        <SettingsSelect
          id="trace-retention"
          label={t("Keep traces live for")}
          value={String(data.retentionDays)}
          disabled={saving}
          onValueChange={(value) => void setRetention(Number(value))}
          options={[...new Set([data.retentionDays, ...TRACE_RETENTION_PRESETS])]
            .sort((a, b) => a - b)
            .map((days) => ({ value: String(days), label: t("{days} days", { days: String(days) }) }))}
        />
        {saving ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null}
        {data.usingFleetDefault && !isLocalEdition() ? (
          <span className="text-[11px] text-muted-foreground">
            {t("Following the default for all agent computers.")}
          </span>
        ) : null}
      </div>

      {overWarn ? (
        <div className="flex items-start gap-2 border-t bg-amber-500/5 px-5 py-4 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t(
              "A long live window makes the trace store large, and trace queries run under a fixed memory budget — past this point the Traces page can start failing. Archived traces stay available either way.",
            )}
          </span>
        </div>
      ) : null}

      {saveError ? (
        <div className="border-t px-5 py-4 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
          {saveError}
        </div>
      ) : null}

      {/* Coverage, not a file list: the Archive view is how these are read. */}
      <div className="border-t p-5">
        {data.coverage.days === 0 ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Archive className="size-4" />
            {t("Nothing archived yet — traces move here once they pass the window above.")}
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              <p className="font-medium">
                {t("{days} day(s) archived · {from} → {to}", {
                  days: String(data.coverage.days),
                  from: data.coverage.oldestDay ?? "—",
                  to: data.coverage.newestDay ?? "—",
                })}
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {t(isLocalEdition() ? "{rows} events · {bytes} on this computer" : "{rows} events · {bytes} on cloud storage", {
                  rows: data.coverage.rows.toLocaleString(),
                  bytes: formatBytes(data.coverage.bytes),
                })}
              </p>
            </div>
            <a
              href={archiveHref}
              onClick={shellNavClick(archiveHref)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <ExternalLink className="size-4" />
              {t("View in Archive")}
            </a>
          </div>
        )}
      </div>

      {data.partitions.length > 0 ? (
        <details className="border-t">
          <summary className="cursor-pointer px-5 py-4 text-xs leading-relaxed text-muted-foreground hover:text-foreground">
            {t("Export raw data files")}
          </summary>
          <p className="px-4 pb-2 text-[11px] text-muted-foreground">
            {t(
              "Parquet files, one per day and data type — for loading into your own tools. To read a trace, use the Archive view above.",
            )}
          </p>
          {canDownload ? null : (
            <p className="px-4 pb-2 text-[11px] text-muted-foreground">{t("Only the owner of this agent computer can download these files.")}</p>
          )}
          <ul className="divide-y border-t">
            {data.partitions.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-[11px]">
                    {p.domain}-{p.day}.parquet
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {t("{rows} events · {bytes}", {
                      rows: p.rows.toLocaleString(),
                      bytes: formatBytes(p.bytes),
                    })}
                  </p>
                </div>
                {canDownload ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void download(p.id)}
                    disabled={downloading === p.id}
                  >
                    {downloading === p.id ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Download className="size-4" />
                    )}
                    {t("Download")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {data.coverage.partitions > data.partitions.length ? (
            <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
              {t("Showing the {shown} most recent of {count} files.", {
                shown: String(data.partitions.length),
                count: String(data.coverage.partitions),
              })}
            </p>
          ) : null}
        </details>
      ) : null}
    </section>
  );
}

/* ---------------------------------------------------------------- run logs */

/**
 * How long the agent computer keeps a run log after the run's last write
 * (`RUN_LOG_KEEP_DAYS` in apps/mastra-runtime/src/background-run-log-retention.ts).
 * Not a setting: every computer deletes them after this, with no backup.
 */
const RUN_LOG_KEEP_DAYS = 5;

function RunLogSection() {
  const t = useT();
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="p-5">
        <h2 className="text-sm font-semibold">{t("Run logs")}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {t(
            "Background runs write a log for every run, which the app reads to show a reply while it is being written. The agent computer keeps each log for {days} days after the run, then deletes it. Logs are not backed up. A run's reply and its steps stay in the chat.",
            { days: String(RUN_LOG_KEEP_DAYS) },
          )}
        </p>
      </div>
    </section>
  );
}
