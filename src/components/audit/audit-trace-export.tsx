"use client";

import { Check, ChevronDown, Download, Loader2 } from "lucide-react";
import * as React from "react";

import { useAuditArchiveRange, useRuntimeAgents } from "@/components/chat/hooks";
import type { AuditTraceStatusFilter } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

/**
 * Export one agent's runs over a date range as CSV.
 *
 * The download goes through `fetch` rather than a plain link because the
 * response carries two things a navigation would throw away: the
 * truncation verdict (a header, since the body is a file) and the JSON error
 * body when the range is too wide or the agent computer is asleep — both of
 * which belong beside the control that asked for them.
 */

const STATUS_OPTIONS: Array<{ id: AuditTraceStatusFilter; label: string }> = [
  { id: "all", label: "All statuses" },
  { id: "success", label: "Success" },
  { id: "error", label: "Error" },
  { id: "running", label: "Running" },
];

/** UTC day string `delta` days from today — the export's day granularity. */
function utcDay(delta = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function AuditTraceExportDialog({
  open,
  onOpenChange,
  defaultStatus = "all",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultStatus?: AuditTraceStatusFilter;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const { agents, loading: agentsLoading } = useRuntimeAgents();
  // Manifest-only, so asking for it here never wakes the agent computer.
  const coverage = useAuditArchiveRange();
  const today = React.useMemo(() => utcDay(0), []);

  const [agentSlug, setAgentSlug] = React.useState<string | null>(null);
  const [fromDay, setFromDay] = React.useState(() => utcDay(-29));
  const [toDay, setToDay] = React.useState(() => utcDay(0));
  const [status, setStatus] = React.useState<AuditTraceStatusFilter>(defaultStatus);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  // Reopening starts clean: a stale "exported 412 runs" under a new range reads
  // as a result for that range.
  React.useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setStatus(defaultStatus);
  }, [open, defaultStatus]);

  const selectedAgent = agents.find((agent) => agent.slug === agentSlug) ?? null;
  const rangeValid = fromDay <= toDay;

  const download = React.useCallback(async () => {
    if (!agentSlug || !rangeValid) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const params = new URLSearchParams({ agent: agentSlug, start: fromDay, end: toDay });
      if (status !== "all") params.set("status", status);
      const res = await apiFetch(`/api/audit/traces/export?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `export failed (${res.status})`);
      }
      const rows = Number(res.headers.get("X-Export-Rows") ?? "0");
      const truncated = res.headers.get("X-Export-Truncated") === "true";
      const blob = await res.blob();
      const filename =
        filenameFromDisposition(res.headers.get("Content-Disposition")) ??
        `traces-${agentSlug}-${fromDay}_${toDay}.csv`;
      triggerDownload(blob, filename);
      if (rows === 0) {
        setNotice(t("No runs in that range."));
      } else if (truncated) {
        setNotice(
          t("Exported the first {n} runs — narrow the range to get the rest.", { n: rows }),
        );
      } else {
        onOpenChange(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [agentSlug, apiFetch, fromDay, onOpenChange, rangeValid, status, t, toDay]);

  const statusLabel =
    STATUS_OPTIONS.find((option) => option.id === status)?.label ?? "All statuses";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-0">
        <DialogHeader className="border-b px-4 py-3 pr-10">
          <DialogTitle>{t("Export runs")}</DialogTitle>
          <DialogDescription>
            {t("One row per run, as a CSV you can open in a spreadsheet.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 px-4 py-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t("Agent")}</span>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-between font-normal"
                    disabled={agentsLoading}
                  />
                }
              >
                <span className="truncate">
                  {selectedAgent?.name ??
                    (agentsLoading ? t("Loading...") : t("Choose an agent"))}
                </span>
                <ChevronDown className="size-3.5 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {agents.length === 0 ? (
                  <DropdownMenuItem disabled>{t("No agents yet")}</DropdownMenuItem>
                ) : (
                  agents.map((agent) => (
                    <DropdownMenuItem key={agent.slug} onClick={() => setAgentSlug(agent.slug)}>
                      <span className="flex-1 truncate">{agent.name}</span>
                      {agent.slug === agentSlug ? <Check className="size-3.5" /> : null}
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </label>

          <div className="flex items-end gap-2">
            <label className="flex-1 space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">{t("From")}</span>
              {/* Only the upper bound is clamped. There is no such thing as a
                  future trace, but the lower bound is deliberately open: the
                  quoted floor below is a floor for ARCHIVED history, and a
                  sleepy workspace's hot store can hold days older than it. */}
              <Input
                type="date"
                className="h-8 text-xs"
                value={fromDay}
                max={toDay}
                onChange={(event) => setFromDay(event.target.value)}
              />
            </label>
            <label className="flex-1 space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">{t("To")}</span>
              <Input
                type="date"
                className="h-8 text-xs"
                value={toDay}
                min={fromDay}
                max={today}
                onChange={(event) => setToDay(event.target.value)}
              />
            </label>
          </div>

          {coverage.data ? (
            <p className="text-[11px] text-muted-foreground">
              {t("History available from {day}.", { day: coverage.data.earliestDay })}
            </p>
          ) : null}

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">{t("Status")}</span>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-between font-normal"
                  />
                }
              >
                {t(statusLabel)}
                <ChevronDown className="size-3.5 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {STATUS_OPTIONS.map((option) => (
                  <DropdownMenuItem key={option.id} onClick={() => setStatus(option.id)}>
                    <span className="flex-1">{t(option.label)}</span>
                    {option.id === status ? <Check className="size-3.5" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </label>

          {error ? (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              {notice}
            </p>
          ) : null}
          <p className="text-[11px] text-muted-foreground">
            {t(
              "Covers archived days as well as recent ones. A wide range takes a moment and wakes the agent computer.",
            )}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            size="sm"
            className="gap-1.5"
            disabled={!agentSlug || !rangeValid || busy}
            onClick={() => void download()}
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            {busy ? t("Exporting...") : t("Download CSV")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function filenameFromDisposition(header: string | null): string | null {
  const match = header?.match(/filename="([^"]+)"/);
  return match?.[1] ?? null;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Revoked on the next tick: Safari cancels the download if the object URL
  // dies in the same frame as the click.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
