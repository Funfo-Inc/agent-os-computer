"use client";

import { Activity, Check, ChevronDown, Moon } from "lucide-react";
import * as React from "react";

import { AgentIcon } from "@/components/icons/emblems";

import type { AuditTraceStatusFilter, InboxMetricSummary, InboxMetricsRange, InboxObservabilityResponse, InboxTraceGroup } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const inboxMetricsRangeOptions: Array<{ id: InboxMetricsRange; label: string }> = [
  { id: "1h", label: "Last hour" },
  { id: "24h", label: "Last 24 hours" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
];

export function InboxObservabilityPanel({
  data,
  loading,
  error,
  asleep = false,
  onRetry,
}: {
  data: InboxObservabilityResponse | null;
  loading: boolean;
  error: string | null;
  asleep?: boolean;
  onRetry: () => void;
}) {
  const t = useT();

  return (
    <div className="space-y-4">
      {/* Runtime scaled to zero: runtime-lane metrics pause, but serverless runs
          (read from Supabase) keep showing — so we render a calm inline note
          instead of hiding the panel. The top wake banner owns the wake action. */}
      {asleep ? (
        <div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
          <Moon className="mt-0.5 size-3.5 shrink-0" />
          <span>{t("Agent computer asleep — agent computer metrics paused; serverless runs still shown.")}</span>
        </div>
      ) : null}

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <span className="min-w-0">{error}</span>
          <Button size="sm" variant="outline" className="h-7" onClick={onRetry}>
            {t("Retry")}
          </Button>
        </div>
      ) : null}

      <div className="grid gap-3 @md/agent:grid-cols-2">
        <InboxMetricCard
          label={t("Total Agent Runs")}
          value={data?.summary.totalAgentRuns.value ?? 0}
          hint={metricCompareLabel(t, data?.summary.totalAgentRuns)}
          icon={AgentIcon}
          loading={loading}
        />
        <InboxMetricCard
          label={t("Trace Volume")}
          value={data?.traceVolume.totalRuns ?? 0}
          hint={t("Runs and call counts")}
          icon={Activity}
          loading={loading}
        />
      </div>

      <div className="grid gap-3">
        <InboxTraceVolumeCard data={data} loading={loading} />
      </div>
    </div>
  );
}

export function InboxMetricsRangeDropdown({
  active,
  onChange,
}: {
  active: InboxMetricsRange;
  onChange: (range: InboxMetricsRange) => void;
}) {
  const t = useT();
  const activeLabel =
    inboxMetricsRangeOptions.find((option) => option.id === active)?.label ?? "Last 24 hours";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="gap-2" />}>
        {t(activeLabel)}
        <ChevronDown className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {inboxMetricsRangeOptions.map((option) => (
          <DropdownMenuItem key={option.id} onClick={() => onChange(option.id)}>
            <span className="flex-1">{t(option.label)}</span>
            {option.id === active ? <Check className="size-3.5" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const auditTraceStatusOptions: Array<{ id: AuditTraceStatusFilter; label: string }> = [
  { id: "all", label: "All statuses" },
  { id: "success", label: "Success" },
  { id: "error", label: "Error" },
  { id: "running", label: "Running" },
];

/**
 * Status filter for the Traces page (all / success / error / running). The
 * Overview's per-agent error counts deep-link here with `status=error`.
 */
export function AuditTraceStatusDropdown({
  active,
  onChange,
}: {
  active: AuditTraceStatusFilter;
  onChange: (status: AuditTraceStatusFilter) => void;
}) {
  const t = useT();
  const activeLabel =
    auditTraceStatusOptions.find((option) => option.id === active)?.label ?? "All statuses";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="gap-2" />}>
        {t(activeLabel)}
        <ChevronDown className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {auditTraceStatusOptions.map((option) => (
          <DropdownMenuItem key={option.id} onClick={() => onChange(option.id)}>
            <span className="flex-1">{t(option.label)}</span>
            {option.id === active ? <Check className="size-3.5" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Compact segmented range picker (1h / 24h / 7d / 30d). Shared by the Overview page
 * so the Usage and Activity sections move together off one control.
 */
export function InboxMetricsRangeTabs({
  active,
  onChange,
}: {
  active: InboxMetricsRange;
  onChange: (range: InboxMetricsRange) => void;
}) {
  const options: InboxMetricsRange[] = ["1h", "24h", "7d", "30d"];
  return (
    <div className="flex items-center rounded-md border p-0.5">
      {options.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange(id)}
          className={cn(
            "rounded px-2.5 py-1 text-xs font-medium transition-colors",
            active === id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {id}
        </button>
      ))}
    </div>
  );
}

function InboxMetricCard({
  label,
  value,
  hint,
  icon: Icon,
  loading,
}: {
  label: string;
  value: number;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  loading: boolean;
}) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <Icon className="size-4 text-muted-foreground" />
      </div>
      {loading ? (
        <Skeleton className="mt-4 h-8 w-24" />
      ) : (
        <p className="mt-4 text-3xl font-semibold tracking-tight">{formatMetricNumber(value)}</p>
      )}
      {loading ? (
        <Skeleton className="mt-3 h-3 w-32" />
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

function InboxTraceVolumeCard({
  data,
  loading,
}: {
  data: InboxObservabilityResponse | null;
  loading: boolean;
}) {
  const t = useT();
  const items = data?.traceVolume.agents ?? [];
  const max = Math.max(1, ...items.map((item) => item.total));

  return (
    <div className="grid min-h-72 grid-rows-[auto_1fr] gap-4 rounded-xl border bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold">{t("Trace Volume")}</p>
          <p className="text-xs text-muted-foreground">{t("Runs and call counts.")}</p>
        </div>
        <div className="text-right">
          {loading ? (
            <Skeleton className="ml-auto h-8 w-16" />
          ) : (
            <p className="text-2xl font-semibold">
              {formatMetricNumber(data?.traceVolume.totalRuns ?? 0)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{t("Total runs")}</p>
        </div>
      </div>
      <div className="space-y-4">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-blue-500" />
              {t("Completed")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-muted-foreground/40" />
              {t("Running")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-fuchsia-500" />
              {t("Errors")}
            </span>
          </div>
          <span>{t("Total")}</span>
        </div>
        {loading ? (
          <MetricBarsSkeleton />
        ) : items.length > 0 ? (
          <div className="space-y-3">
            {items.map((item) => (
              <TraceVolumeRow key={item.slug ?? "unattributed"} item={item} max={max} />
            ))}
          </div>
        ) : (
          <MetricEmptyState label={t("No agents in this range")} />
        )}
      </div>
    </div>
  );
}

function TraceVolumeRow({ item, max }: { item: InboxTraceGroup; max: number }) {
  const width = Math.max(4, (item.total / max) * 100);
  const completedWidth = item.total > 0 ? (item.completed / item.total) * 100 : 0;
  const runningWidth = item.total > 0 ? (item.running / item.total) * 100 : 0;
  const errorWidth = item.total > 0 ? (item.errors / item.total) * 100 : 0;
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-4 text-sm">
      <div className="min-w-0">
        <div className="h-8 overflow-hidden rounded-md bg-muted/40">
          <div className="flex h-full overflow-hidden rounded-md" style={{ width: `${width}%` }}>
            <div className="bg-blue-600" style={{ width: `${completedWidth}%` }} />
            <div className="bg-muted-foreground/40" style={{ width: `${runningWidth}%` }} />
            <div className="bg-fuchsia-500" style={{ width: `${errorWidth}%` }} />
          </div>
        </div>
        <p className="pointer-events-none -mt-6 truncate px-3 text-xs font-medium text-white">
          {item.name}
        </p>
      </div>
      <span className="w-10 text-right text-muted-foreground">{formatMetricNumber(item.total)}</span>
    </div>
  );
}

function MetricBarsSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 3 }).map((_, index) => (
        <div key={index} className="grid grid-cols-[1fr_auto] items-center gap-4">
          <Skeleton className="h-8 rounded-md" />
          <Skeleton className="h-4 w-10" />
        </div>
      ))}
    </div>
  );
}

function MetricEmptyState({ label }: { label: string }) {
  return (
    <div className="flex h-28 items-center justify-center rounded-lg border border-dashed text-xs text-muted-foreground">
      {label}
    </div>
  );
}

export function parseInboxMetricsRange(value: string | null | undefined): InboxMetricsRange {
  if (value === "1h" || value === "7d" || value === "30d") return value;
  return "24h";
}

function formatMetricNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: value >= 1000 ? 1 : 0,
  }).format(value);
}

function metricCompareLabel(
  t: ReturnType<typeof useT>,
  metric: InboxMetricSummary | null | undefined,
): string {
  if (!metric || metric.previousValue === null || metric.previousValue === 0) {
    return t("No previous value to compare");
  }
  if (metric.changePercent === null) {
    return t("{value} previous period", {
      value: formatMetricNumber(metric.previousValue),
    });
  }
  const sign = metric.changePercent > 0 ? "+" : "";
  return t("{change}% vs previous period", {
    change: `${sign}${metric.changePercent.toFixed(1)}`,
  });
}
