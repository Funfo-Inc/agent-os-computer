"use client";

import { Check, ChevronDown, ChevronRight, CircleCheck, Lock } from "lucide-react";
import * as React from "react";

import { approvalStatusClass, auditStatusClass, extractTraceSpanFacts, formatAuditApprovalArgs, formatAuditApprovalToolName, formatAuditApprovalUser, formatAuditTraceUser, formatTraceDetailDate, formatTraceDuration, formatTraceTokens, prettyTracePayload, traceSpanTypeLabel, traceSpanTypeTone } from "@/components/audit/audit-formatters";
import type { AuditTraceDetailResponse, AuditTraceDetailSpan, AuditTraceRow } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

function AuditTableSkeleton({
  columns,
  minWidthClassName,
  wideColumnIndex,
  rowCount = 8,
}: {
  columns: string[];
  minWidthClassName: string;
  wideColumnIndex: number;
  rowCount?: number;
}) {
  return (
    <div className="overflow-x-auto" aria-busy="true" aria-live="polite">
      <table className={cn("w-full text-left text-sm", minWidthClassName)}>
        <thead className="border-b bg-muted/20 text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>
            {columns.map((column) => (
              <th key={column} className="px-4 py-3 font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {Array.from({ length: rowCount }).map((_, rowIndex) => (
            <tr key={rowIndex}>
              {columns.map((column, cellIndex) => (
                <td key={column} className="px-4 py-3">
                  <Skeleton
                    className={cn(
                      "h-4",
                      cellIndex === wideColumnIndex ? "w-full" : "w-20",
                    )}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditTracesTable({
  traces,
  loading,
  onSelectTrace,
}: {
  traces: AuditTraceRow[];
  loading: boolean;
  onSelectTrace: (trace: AuditTraceRow) => void;
}) {
  const t = useT();
  if (loading) {
    return (
      <AuditTableSkeleton
        columns={[t("Date / Time"), t("Conversation"), t("Input"), t("Duration"), t("Status")]}
        minWidthClassName="min-w-[760px]"
        wideColumnIndex={2}
      />
    );
  }

  if (traces.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-4 py-16 text-center">
        <CircleCheck className="size-5 text-emerald-500" />
        <p className="text-sm font-medium">{t("No traces in this range")}</p>
        <p className="max-w-sm text-xs text-muted-foreground">
          {t("Agent runs will appear here once the agent computer records trace data.")}
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="border-b bg-muted/20 text-[11px] uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-4 py-3 font-medium">{t("Date / Time")}</th>
            <th className="px-4 py-3 font-medium">{t("Conversation")}</th>
            <th className="px-4 py-3 font-medium">{t("Input")}</th>
            <th className="px-4 py-3 text-right font-medium">{t("Duration")}</th>
            <th className="px-4 py-3 font-medium">{t("Status")}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {traces.map((trace) => (
            <tr
              key={`${trace.traceId}:${trace.spanId}`}
              role="button"
              tabIndex={0}
              className="cursor-pointer outline-none hover:bg-muted/30 focus-visible:bg-muted/40"
              onClick={() => onSelectTrace(trace)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelectTrace(trace);
                }
              }}
            >
              <td className="whitespace-nowrap px-4 py-3 align-top font-mono text-xs">
                <span className="text-muted-foreground">{trace.date}</span>
                <span className="ml-2">{trace.time}</span>
              </td>
              <td className="max-w-[260px] px-4 py-3 align-top">
                <p className="truncate">
                  <span className="font-medium">{formatAuditTraceUser(trace)}</span>
                  <span className="mx-1.5 text-muted-foreground">with</span>
                  <span>{trace.entity}</span>
                </p>
                <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                  {trace.id}
                  {trace.sessionId ? ` · session ${trace.sessionId.slice(0, 8)}` : ""}
                </p>
              </td>
              <td className="max-w-[360px] px-4 py-3 align-top">
                {trace.private ? (
                  <p className="flex items-center gap-1.5 text-xs leading-5 text-muted-foreground">
                    <Lock className="size-3 shrink-0" />
                    {t("Private conversation")}
                  </p>
                ) : (
                  <p className="line-clamp-2 whitespace-normal text-xs leading-5 text-muted-foreground">
                    {trace.input}
                  </p>
                )}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right align-top font-mono text-xs text-muted-foreground">
                {formatTraceDuration(trace.durationMs)}
              </td>
              <td className="px-4 py-3 align-top">
                <span className={cn("rounded-full px-2 py-0.5 text-[11px]", auditStatusClass(trace.status))}>
                  {trace.status}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditTraceDetailsDialog({
  trace,
  detail,
  loading,
  error,
  onClose,
}: {
  trace: AuditTraceRow | null;
  detail: AuditTraceDetailResponse | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
}) {
  const t = useT();
  const spans = React.useMemo(() => detail?.spans ?? [], [detail?.spans]);
  const rootSpan = spans.find((span) => !span.parentSpanId) ?? spans[0];
  const isPrivate = trace?.private === true || spans.some((span) => span.private);
  const summaryEntity =
    trace?.entity && trace.entity !== "-" ? trace.entity : rootSpan?.entity ?? "-";
  const summaryStatus =
    trace?.status && trace.status !== "-" ? trace.status : rootSpan?.status ?? "-";
  const summaryUser = trace
    ? formatAuditTraceUser(trace)
    : stripSpanUser(rootSpan);
  const summarySessionId = trace?.sessionId ?? rootSpan?.sessionId ?? "-";
  const summaryDateTime =
    trace && trace.date !== "-" && trace.time !== "-"
      ? `${trace.date} ${trace.time}`
      : formatTraceDetailDate(rootSpan?.startedAt ?? null);
  const summaryDurationMs = rootSpan?.durationMs ?? trace?.durationMs ?? null;
  const errorCount = spans.filter((span) => span.status === "Error").length;
  const tokens = React.useMemo(() => traceTokenTotals(spans), [spans]);

  return (
    <Dialog open={Boolean(trace)} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="flex max-h-[85vh] w-[min(880px,94vw)] max-w-none flex-col gap-0 overflow-hidden">
        <DialogHeader className="border-b pb-3 pr-12">
          <DialogTitle className="flex min-w-0 items-center gap-2 text-sm font-medium">
            <span className="truncate">
              {summaryEntity !== "-" ? summaryEntity : "Trace details"}
            </span>
            {summaryStatus !== "-" ? (
              <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-normal", auditStatusClass(summaryStatus))}>
                {summaryStatus}
              </span>
            ) : null}
            {summaryDurationMs !== null ? (
              <span className="shrink-0 font-mono text-[11px] font-normal text-muted-foreground">
                {formatTraceDuration(summaryDurationMs)}
              </span>
            ) : null}
          </DialogTitle>
          <DialogDescription className="truncate font-mono text-[11px] text-muted-foreground">
            {trace?.traceId ?? ""}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto">
          {!trace ? null : (
            <div className="space-y-4 p-4">
              <div className="rounded-lg border bg-muted/20 p-3">
                <div className="grid gap-3 text-xs sm:grid-cols-3">
                  <AuditTraceField label="User" value={summaryUser} />
                  <AuditTraceField label="Agent" value={summaryEntity} />
                  <AuditTraceField label="Started" value={summaryDateTime} mono />
                  <AuditTraceField label="Duration" value={formatTraceDuration(summaryDurationMs)} mono />
                  <AuditTraceField
                    label="Spans"
                    value={
                      spans.length === 0
                        ? "-"
                        : errorCount > 0
                          ? `${spans.length} · ${errorCount} error${errorCount === 1 ? "" : "s"}`
                          : String(spans.length)
                    }
                  />
                  <AuditTraceField
                    label="Tokens"
                    value={
                      tokens
                        ? `${formatTraceTokens(tokens.inputTokens)} in / ${formatTraceTokens(tokens.outputTokens)} out`
                        : "-"
                    }
                    mono
                  />
                  <AuditTraceField label="Session ID" value={summarySessionId} mono />
                  <AuditTraceField label="Trace ID" value={trace.traceId} mono />
                </div>
              </div>

              {isPrivate ? (
                <div className="flex gap-2 rounded-lg border bg-muted/20 p-3 text-xs">
                  <Lock className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <div>
                    <p className="font-medium">{t("Private conversation")}</p>
                    <p className="mt-0.5 text-muted-foreground">
                      {t("You can see which agent ran, when, and the tokens it used, but not the messages or tool data. The person who had this conversation can share it with you.")}
                    </p>
                  </div>
                </div>
              ) : null}

              {loading ? (
                <div className="space-y-3">
                  {Array.from({ length: 3 }).map((_, index) => (
                    <Skeleton key={index} className="h-24 rounded-lg" />
                  ))}
                </div>
              ) : error ? (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                  <p className="text-sm font-medium">Couldn&apos;t load trace detail</p>
                  <p className="mt-1 text-xs text-muted-foreground">{error}</p>
                </div>
              ) : spans.length === 0 ? (
                <div className="rounded-lg border p-4 text-sm text-muted-foreground">
                  No span detail was returned for this trace yet.
                </div>
              ) : (
                <AuditTraceSpanTree key={detail?.traceId ?? trace.traceId} spans={spans} />
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function stripSpanUser(span: AuditTraceDetailSpan | undefined): string {
  if (!span) return "-";
  return formatAuditApprovalUser(span.userEmail ?? span.userLabel);
}

function traceTokenTotals(
  spans: AuditTraceDetailSpan[],
): { inputTokens: number; outputTokens: number } | null {
  // Sum LLM generations only — agent/workflow spans repeat the same usage
  // as rolled-up totals, which would double-count. Fall back to the root
  // span's usage when the runtime didn't record per-generation spans.
  const llmSpans = spans.filter((span) => span.spanType === "llm_generation");
  const source = llmSpans.length > 0 ? llmSpans : spans.filter((span) => !span.parentSpanId);
  let inputTokens = 0;
  let outputTokens = 0;
  let found = false;
  for (const span of source) {
    const facts = extractTraceSpanFacts(span.attributes);
    if (!facts) continue;
    if (facts.inputTokens !== null) {
      inputTokens += facts.inputTokens;
      found = true;
    }
    if (facts.outputTokens !== null) {
      outputTokens += facts.outputTokens;
      found = true;
    }
  }
  return found ? { inputTokens, outputTokens } : null;
}

type SpanTreeRow = { span: AuditTraceDetailSpan; depth: number };

function flattenSpanTree(spans: AuditTraceDetailSpan[]): SpanTreeRow[] {
  const knownIds = new Set(spans.map((span) => span.spanId).filter(Boolean));
  const childrenByParent = new Map<string, AuditTraceDetailSpan[]>();
  const roots: AuditTraceDetailSpan[] = [];
  for (const span of spans) {
    const parent =
      span.parentSpanId && span.parentSpanId !== span.spanId && knownIds.has(span.parentSpanId)
        ? span.parentSpanId
        : null;
    if (parent === null) {
      roots.push(span);
    } else {
      const list = childrenByParent.get(parent) ?? [];
      list.push(span);
      childrenByParent.set(parent, list);
    }
  }
  const startMs = (span: AuditTraceDetailSpan) =>
    span.startedAt ? new Date(span.startedAt).getTime() : Number.MAX_SAFE_INTEGER;
  const byStart = (a: AuditTraceDetailSpan, b: AuditTraceDetailSpan) => startMs(a) - startMs(b);
  roots.sort(byStart);
  for (const list of childrenByParent.values()) list.sort(byStart);

  const rows: SpanTreeRow[] = [];
  const visited = new Set<string>();
  const visit = (span: AuditTraceDetailSpan, depth: number) => {
    const key = span.spanId || span.id;
    if (visited.has(key)) return;
    visited.add(key);
    rows.push({ span, depth });
    for (const child of childrenByParent.get(span.spanId) ?? []) visit(child, depth + 1);
  };
  for (const root of roots) visit(root, 0);
  return rows;
}

function spanKey(span: AuditTraceDetailSpan): string {
  return span.spanId || span.id;
}

function AuditTraceSpanTree({ spans }: { spans: AuditTraceDetailSpan[] }) {
  const rows = React.useMemo(() => flattenSpanTree(spans), [spans]);
  const timeline = React.useMemo(() => {
    let start = Number.POSITIVE_INFINITY;
    let end = Number.NEGATIVE_INFINITY;
    for (const span of spans) {
      const startMs = span.startedAt ? new Date(span.startedAt).getTime() : null;
      if (startMs === null) continue;
      start = Math.min(start, startMs);
      end = Math.max(end, span.endedAt ? new Date(span.endedAt).getTime() : startMs);
    }
    if (!Number.isFinite(start)) return null;
    return { startMs: start, totalMs: Math.max(1, end - start) };
  }, [spans]);
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const span of spans) {
      if (!span.parentSpanId || span.status === "Error") initial[spanKey(span)] = true;
    }
    return initial;
  });
  const setAll = React.useCallback(
    (open: boolean) => {
      const next: Record<string, boolean> = {};
      if (open) for (const span of spans) next[spanKey(span)] = true;
      setExpanded(next);
    },
    [spans],
  );

  return (
    <div>
      <div className="flex items-center justify-between gap-2 pb-2">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
          Spans ({rows.length})
        </p>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => setAll(true)}>
            Expand all
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => setAll(false)}>
            Collapse all
          </Button>
        </div>
      </div>
      <div className="space-y-2">
        {rows.map((row) => (
          <AuditTraceSpanRow
            key={spanKey(row.span)}
            row={row}
            timeline={timeline}
            expanded={Boolean(expanded[spanKey(row.span)])}
            onToggle={() =>
              setExpanded((current) => ({
                ...current,
                [spanKey(row.span)]: !current[spanKey(row.span)],
              }))
            }
          />
        ))}
      </div>
    </div>
  );
}

function AuditTraceSpanRow({
  row,
  timeline,
  expanded,
  onToggle,
}: {
  row: SpanTreeRow;
  timeline: { startMs: number; totalMs: number } | null;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { span, depth } = row;
  const facts = React.useMemo(() => extractTraceSpanFacts(span.attributes), [span.attributes]);
  const spanStartMs = span.startedAt ? new Date(span.startedAt).getTime() : null;
  const offsetPct =
    timeline && spanStartMs !== null
      ? Math.min(98, Math.max(0, ((spanStartMs - timeline.startMs) / timeline.totalMs) * 100))
      : 0;
  const widthPct =
    timeline && span.durationMs !== null
      ? Math.min(100 - offsetPct, Math.max((span.durationMs / timeline.totalMs) * 100, 1.5))
      : 1.5;
  const barClass =
    span.status === "Error"
      ? "bg-rose-500/70"
      : span.status === "Running"
        ? "bg-blue-500/70"
        : "bg-emerald-500/60";
  const tokensLabel =
    facts && (facts.inputTokens !== null || facts.outputTokens !== null)
      ? `${formatTraceTokens(facts.inputTokens ?? 0)} → ${formatTraceTokens(facts.outputTokens ?? 0)} tok`
      : null;

  return (
    <div className="overflow-hidden rounded-lg border">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full py-2 pr-3 text-left outline-none transition-colors hover:bg-muted/30 focus-visible:bg-muted/40"
        style={{ paddingLeft: 12 + depth * 16 }}
      >
        <div className="flex items-center gap-2">
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-90",
            )}
          />
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
              traceSpanTypeTone(span.spanType, span.isEvent),
            )}
          >
            {traceSpanTypeLabel(span.spanType, span.isEvent)}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{span.name}</span>
          {facts?.model ? (
            <span className="hidden shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
              {facts.model}
            </span>
          ) : null}
          {tokensLabel ? (
            <span className="hidden shrink-0 font-mono text-[10px] text-muted-foreground md:inline">
              {tokensLabel}
            </span>
          ) : null}
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {formatTraceDuration(span.durationMs)}
          </span>
          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px]", auditStatusClass(span.status))}>
            {span.status}
          </span>
        </div>
        {timeline ? (
          <div className="relative mt-1.5 ml-[22px] h-1 overflow-hidden rounded-full bg-muted">
            <div
              className={cn("absolute inset-y-0 rounded-full", barClass)}
              style={{ left: `${offsetPct}%`, width: `${widthPct}%` }}
            />
          </div>
        ) : null}
      </button>
      {expanded ? (
        <div className="space-y-3 border-t bg-muted/10 px-3 py-3">
          <div className="grid gap-3 text-xs sm:grid-cols-2">
            <AuditTraceField label="Started" value={formatTraceDetailDate(span.startedAt)} mono />
            <AuditTraceField label="Ended" value={formatTraceDetailDate(span.endedAt)} mono />
            <AuditTraceField label="Span ID" value={span.spanId || "-"} mono />
            <AuditTraceField label="Parent span" value={span.parentSpanId || "-"} mono />
          </div>
          <AuditTracePayload label="Error" value={span.error} tone="error" />
          <AuditTracePayload label="Input" value={span.input} />
          <AuditTracePayload label="Output" value={span.output} />
          <AuditTracePayload label="Attributes" value={span.attributes} defaultOpen={false} />
          <AuditTracePayload label="Metadata" value={span.metadata} defaultOpen={false} />
        </div>
      ) : null}
    </div>
  );
}

function AuditTraceField({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn("mt-1 truncate", mono && "font-mono text-[11px]")}>{value}</p>
    </div>
  );
}

function AuditTracePayload({
  label,
  value,
  tone,
  defaultOpen = true,
}: {
  label: string;
  value: string;
  tone?: "error";
  defaultOpen?: boolean;
}) {
  if (!value || value === "-") return null;
  return (
    <details open={defaultOpen} className="group">
      <summary className="flex cursor-pointer select-none items-center gap-1 text-[11px] uppercase tracking-wide text-muted-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3 shrink-0 transition-transform group-open:rotate-90" />
        {label}
      </summary>
      <pre
        className={cn(
          "mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md p-2 text-[11px] leading-relaxed",
          tone === "error"
            ? "border border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        {prettyTracePayload(value)}
      </pre>
    </details>
  );
}

