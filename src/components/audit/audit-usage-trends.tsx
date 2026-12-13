"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, ChevronRight, Coins } from "lucide-react";
import { isLocalEdition } from "@/lib/local-edition";
import { AgentIcon } from "@/components/icons/emblems";
import { useActiveWorkspace } from "@/components/settings/use-active-workspace";
import type { InboxObservabilityResponse } from "@/components/shell/types";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { useLocale, useT } from "@/lib/i18n";
import { totalAgentRuns } from "@/lib/usage/agent-run-usage";
import { formatUsageCount } from "@/lib/usage/format";
import { arrangeByTimeOfDay } from "@/lib/usage/time-of-day";
import type { TrendRange, UsageTrends } from "@/lib/usage/usage-trends";
import { cn } from "@/lib/utils";

export function AuditUsageTrends({
  range,
  refreshToken,
  observability,
  children,
}: {
  range: TrendRange;
  refreshToken: number;
  observability: InboxObservabilityResponse | null;
  children?: React.ReactNode;
}) {
  const { activeRole } = useActiveWorkspace();
  const enabled = activeRole === "owner" || activeRole === "admin";
  const fetchJson = useWorkspaceJsonFetcher();
  const workspaceSlug = useWorkspaceSlug();
  const query = useQuery({
    queryKey: ["audit-usage-trends", workspaceSlug, range],
    queryFn: ({ signal }) =>
      fetchJson<UsageTrends>(`/api/usage/trends?range=${range}`, { signal }),
    enabled,
    refetchInterval: 60_000,
  });
  const { refetch } = query;
  const lastRefresh = React.useRef(refreshToken);
  React.useEffect(() => {
    if (lastRefresh.current === refreshToken) return;
    lastRefresh.current = refreshToken;
    if (enabled) void refetch();
  }, [refreshToken, enabled, refetch]);
  if (!enabled) return <>{children}</>;
  return (
    <UsageTrendsView
      data={query.data ?? null}
      loading={query.isLoading}
      error={query.isError}
      observability={observability}
    >{children}</UsageTrendsView>
  );
}

export function UsageTrendsView({
  data,
  loading,
  error,
  observability,
  children,
}: {
  data: UsageTrends | null;
  loading: boolean;
  error: boolean;
  observability: InboxObservabilityResponse | null;
  children?: React.ReactNode;
}) {
  const t = useT();
  const { locale } = useLocale();
  const format = formatUsageCount;
  const [cumulative, setCumulative] = React.useState(false);
  const tokensAvailable = data?.tokensStatus === "complete" && !error;
  const available = !error ? data : null;
  const totalAgents = available?.buckets.at(-1)?.agents ?? null;
  const tokenTotal = tokensAvailable
    ? data.buckets.reduce(
        (sum, b) => sum + (b.inputTokens ?? 0) + (b.outputTokens ?? 0),
        0,
      )
    : null;
  const liveAvailable = observability && !observability.asleep;
  const activeAgents =
    liveAvailable && observability.traceVolume.byAgentAvailable
      ? new Set(
          [
            ...observability.traceVolume.agents
              .filter((a) => a.total > 0)
              .map((a) => a.slug),
            ...observability.backgroundRuns.agents
              .filter((a) => a.total > 0)
              .map((a) => a.slug),
            ...observability.tokenUsage.agents
              .filter((a) => a.totalTokens > 0)
              .map((a) => a.slug),
          ].filter((slug): slug is string => Boolean(slug)),
        ).size
      : null;
  const runs = liveAvailable
    ? observability.traceVolume.byAgentAvailable
      ? totalAgentRuns(
          observability.traceVolume.agents,
          observability.backgroundRuns.agents,
        )
      : Math.max(
          observability.traceVolume.totalRuns,
          observability.backgroundRuns.total,
        )
    : null;
  let inputTotal = 0,
    outputTotal = 0,
    missing = false;
  const tokenPoints = (available?.buckets ?? []).map((bucket) => {
    missing ||= bucket.inputTokens === null || bucket.outputTokens === null;
    inputTotal += bucket.inputTokens ?? 0;
    outputTotal += bucket.outputTokens ?? 0;
    return {
      timestamp: bucket.timestamp,
      values: cumulative
        ? [missing ? null : inputTotal, missing ? null : outputTotal]
        : [bucket.inputTokens, bucket.outputTokens],
    };
  });
  // 24h per interval reads as one local day, midnight to midnight, so working
  // hours sit in the middle; a running total has to stay in time order.
  const day =
    available?.interval === "1h" && !cumulative
      ? localDay(tokenPoints, available.end, locale, "sum")
      : null;
  const memberPoints = (available?.buckets ?? []).map((b) => ({
    timestamp: b.timestamp,
    values: [b.members, b.agents],
  }));
  const memberDay =
    available?.interval === "1h"
      ? localDay(memberPoints, available.end, locale, "latest")
      : null;
  return (
    <section className="@container/trends mb-6 space-y-4" aria-label={t("Usage trends")}>
      <div className="grid grid-cols-3 gap-2 @md/trends:gap-3">
        <Stat
          label={t("Tokens used")}
          value={tokenTotal === null ? null : format(tokenTotal)}
          icon={Coins}
          loading={loading}
          hint={t("Input + output in selected period")}
        />
        <Stat
          label={t("Runs")}
          value={runs === null ? null : format(runs)}
          icon={Activity}
          loading={loading}
          hint={
            observability
              ? [
                  t("{count} failed background runs", {
                    count: observability.backgroundRuns.failed,
                  }),
                  // Older responses carry no `failedChats`: say nothing then.
                  observability.backgroundRuns.failedChats
                    ? t("{n} failed in chat", { n: observability.backgroundRuns.failedChats })
                    : null,
                ].filter(Boolean).join(" · ")
              : t("Run data unavailable")
          }
        />
        <Stat
          label={t("Active agents")}
          value={activeAgents === null ? null : format(activeAgents)}
          total={totalAgents === null ? null : format(totalAgents)}
          icon={AgentIcon}
          loading={loading}
          hint={t("Agents with recorded runs or tokens")}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t("Couldn't load usage trends. Try refreshing.")}
        </p>
      )}
      <div className="min-w-0 rounded-xl border bg-card p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">
              {t("Token usage trend")}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Model-reported tokens, including cached input; not a billing estimate.",
              )}
            </p>
          </div>
          <div
            className="flex rounded-md border p-0.5"
            aria-label={t("Token chart mode")}
          >
            {[false, true].map((mode) => (
              <button
                key={String(mode)}
                type="button"
                aria-pressed={cumulative === mode}
                onClick={() => setCumulative(mode)}
                className={cn(
                  "rounded px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-ring",
                  cumulative === mode && "bg-muted font-medium",
                )}
              >
                {t(mode ? "Cumulative" : "Per interval")}
              </button>
            ))}
          </div>
        </div>
        <TrendChart
          compact
          label={t("Token usage trend")}
          points={day?.points ?? tokenPoints}
          axis={day?.axis}
          labels={[t("Input tokens"), t("Output tokens")]}
          interval={data?.interval ?? "1d"}
          loading={loading}
        />
        {day && !loading && (
          <p className="text-xs text-muted-foreground">
            {t(
              "Last 24 hours by local time of day ({zone}). Right of “Now” is the previous day.",
              { zone: day.zone },
            )}
          </p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("Updates every minute. Times are {zone}; first and last intervals may be partial.", { zone: day?.zone || "UTC" })}
      </p>
      {available?.tokensStatus !== "complete" && available && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            available.tokensStatus === "asleep"
              ? "The agent computer is asleep. Unavailable token intervals are shown as gaps."
              : "Some token history is unavailable. Gaps are not zero usage.",
          )}
        </p>
      )}
      {available?.interval === "1d" && (
        <p className="text-xs text-muted-foreground">
          {t("Archived token usage is counted by whole UTC day.")}
        </p>
      )}
      {children}
{/* How many people joined is a team's chart; one person's computer has no use for it. */}
      {isLocalEdition() ? null : (
      <details className="group/members rounded-xl border bg-card p-4 shadow-sm">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 rounded text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-3.5 group-open/members:rotate-90" aria-hidden />
          <span className="font-medium">{t("Members and agents")}</span>
          <span className="ml-auto tabular-nums">
            {t("Members")}: {available?.members?.total ?? "—"} · {t("Agents")}: {totalAgents ?? "—"}
          </span>
        </summary>
        <div className="mt-4">
          <p className="text-xs text-muted-foreground">{t("Current members by join date and current agents by creation date; former members and deleted agents are excluded.")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {available?.members ? t("{count} joined · {previous} in previous period", { count: available.members.joined, previous: available.members.previousJoined }) : t("Member data unavailable")}
          </p>
          <TrendChart label={t("Members and agents")} variant="lines" points={memberDay?.points ?? memberPoints}
            axis={memberDay?.axis} labels={[t("Members"), t("Agents")]} interval={data?.interval ?? "1d"} loading={loading} />
          {memberDay && !loading && <p className="text-xs text-muted-foreground">{t("Last 24 hours by local time of day ({zone}). Right of “Now” is the previous day.", { zone: memberDay.zone })}</p>}
        </div>
      </details>
      )}
    </section>
  );
}

function Stat({
  label,
  value,
  total,
  hint,
  icon: Icon,
  loading,
}: {
  label: string;
  value: string | null;
  total?: string | null;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  loading: boolean;
}) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-3 shadow-sm @md/trends:p-4">
      <div className="flex min-h-8 items-center justify-between gap-2 text-muted-foreground @md/trends:min-h-0">
        <span className="text-xs font-medium">{label}</span>
        <Icon className="hidden size-4 shrink-0 @md/trends:block" />
      </div>
      {loading ? (
        <Skeleton className="my-3 h-8 w-20" />
      ) : (
        <p className="my-2 flex flex-wrap items-baseline gap-x-1 text-2xl font-semibold tracking-tight tabular-nums @md/trends:text-3xl">
          {value ?? "—"}
          {total !== undefined && (
            <span className="whitespace-nowrap text-sm font-medium text-muted-foreground @md/trends:text-lg">
              / {total ?? "—"}
            </span>
          )}
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

type ChartPoint = {
  timestamp: string;
  values: (number | null)[];
  /** Replaces the default "<date> UTC" label in the tooltip. */
  title?: string;
};
type ChartAxis = {
  /** `at` and `now` are in slot units: 0 is the left edge, points.length the right. */
  ticks: { at: number; label: string }[];
  now: number | null;
  /** Time zone the ticks are in, for the chart's accessible name. */
  zone: string;
};

const HOUR_MS = 3_600_000;

/** Hourly points laid out as the viewer's local day, with 6-hourly ticks and a Now marker. */
function localDay(
  points: ChartPoint[],
  end: string,
  locale: string,
  merge: "sum" | "latest",
) {
  const minuteOfDay = (timestamp: string) => {
    const date = new Date(timestamp);
    return date.getHours() * 60 + date.getMinutes();
  };
  const { slots, nowAt } = arrangeByTimeOfDay(
    points,
    end,
    HOUR_MS,
    minuteOfDay,
    merge,
  );
  if (slots.length === 0) return null;
  const zone =
    new Intl.DateTimeFormat(locale, { timeZoneName: "short" })
      .formatToParts(new Date(end))
      .find((part) => part.type === "timeZoneName")?.value ?? "";
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" });
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const firstMinute = slots[0].minute;
  return {
    zone,
    points: slots.map((slot): ChartPoint => {
      const start = new Date(slot.timestamps[0]);
      const dates = slot.timestamps.map((ts) => day.format(new Date(ts)));
      return {
        timestamp: slot.timestamps.at(-1)!,
        values: slot.values,
        title: `${dates.join(" + ")} ${time.format(start)}–${time.format(new Date(start.getTime() + HOUR_MS))} ${zone}`,
      };
    }),
    axis: {
      ticks: [0, 6, 12, 18, 24].map((hour) => ({
        at: (hour * 60 - firstMinute) / 60,
        label: `${hour}:00`,
      })),
      now: nowAt,
      zone,
    } satisfies ChartAxis,
  };
}

const BAR_SERIES = [
  { mark: "fill-blue-500", swatch: "bg-blue-500" },
  { mark: "fill-cyan-400", swatch: "bg-cyan-400" },
];
// Validated pair: CVD-separable, and at least 3:1 on both the light and dark card.
const LINE_SERIES = [
  { mark: "stroke-blue-500", dot: "fill-blue-500", swatch: "bg-blue-500" },
  { mark: "stroke-orange-600", dot: "fill-orange-600", swatch: "bg-orange-600" },
];

type ChartSelection = { index: number; x: number; y: number };

function ChartTooltip({
  anchor,
  children,
}: {
  anchor: ChartSelection;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const tooltip = ref.current;
    const plot = tooltip?.parentElement;
    if (!tooltip || !plot) return;
    const position = () => {
      const gap = 12;
      const inset = 4;
      const x =
        anchor.x + gap + tooltip.offsetWidth <= plot.clientWidth - inset
          ? anchor.x + gap
          : anchor.x - gap - tooltip.offsetWidth;
      const y =
        anchor.y + gap + tooltip.offsetHeight <= plot.clientHeight - inset
          ? anchor.y + gap
          : anchor.y - gap - tooltip.offsetHeight;
      tooltip.style.left = `${Math.max(inset, Math.min(x, plot.clientWidth - tooltip.offsetWidth - inset))}px`;
      tooltip.style.top = `${Math.max(inset, Math.min(y, plot.clientHeight - tooltip.offsetHeight - inset))}px`;
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(tooltip);
    observer.observe(plot);
    return () => observer.disconnect();
  }, [anchor, children]);

  return (
    <div
      ref={ref}
      role="tooltip"
      className="pointer-events-none absolute z-10 w-max max-w-[calc(100%-8px)] rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
    >
      {children}
    </div>
  );
}

function TrendChart({
  label,
  points,
  labels,
  interval,
  loading,
  variant = "bars",
  axis,
  compact = false,
}: {
  label: string;
  points: ChartPoint[];
  /** Tick labels and a Now marker in place of the first/last date labels. */
  axis?: ChartAxis;
  labels: string[];
  interval: UsageTrends["interval"];
  loading: boolean;
  /** Stacked bars sum the series; lines plot each series on the same axis without summing. */
  variant?: "bars" | "lines";
  compact?: boolean;
}) {
  const { locale } = useLocale();
  const t = useT();
  const [hovered, setHovered] = React.useState<ChartSelection | null>(null);
  const [keyboardFocus, setKeyboardFocus] =
    React.useState<ChartSelection | null>(null);
  const active = hovered ?? keyboardFocus;
  const selected = active?.index ?? null;
  const plotRef = React.useRef<HTMLDivElement>(null);
  const selectAt = (index: number, clientX: number, clientY: number) => {
    const bounds = plotRef.current!.getBoundingClientRect();
    return { index, x: clientX - bounds.left, y: clientY - bounds.top };
  };
  const focusPoint = (index: number, element: SVGRectElement) => {
    const bounds = element.getBoundingClientRect();
    setKeyboardFocus(
      selectAt(
        index,
        bounds.left + bounds.width / 2,
        bounds.top + bounds.height / 2,
      ),
    );
  };
  React.useEffect(() => {
    if (selected === null) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHovered(null);
        setKeyboardFocus(null);
      }
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [selected]);
  const chartAvailable = points.some((point) =>
    point.values.some((value) => value !== null),
  );
  const chartRef = React.useRef<SVGSVGElement>(null);
  const [chartWidth, setChartWidth] = React.useState(560);
  React.useEffect(() => {
    const element = chartRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0)
        setChartWidth(Math.max(240, entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [loading, chartAvailable]);
  const number = formatUsageCount;
  const date = (timestamp: string, full = false) =>
    new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      ...(interval === "1d" || full ? { month: "short", day: "numeric" } : {}),
      ...(interval !== "1d" || full
        ? { hour: "2-digit", minute: "2-digit", hour12: false }
        : {}),
    }).format(new Date(timestamp));
  if (loading) return <Skeleton className={cn("mt-5 w-full", compact ? "h-32" : "h-52")} />;
  if (
    points.length === 0 ||
    points.every((p) => p.values.every((v) => v === null))
  ) {
    return (
      <div className={cn("flex items-center justify-center text-xs text-muted-foreground", compact ? "h-32" : "h-64")}>
        {t("Trend data unavailable")}
      </div>
    );
  }
  const lines = variant === "lines";
  const series = lines ? LINE_SERIES : BAR_SERIES;
  const max = Math.max(
    1,
    ...points.map((p) =>
      lines
        ? Math.max(0, ...p.values.map((v) => v ?? 0))
        : p.values.reduce<number>((sum, v) => sum + (v ?? 0), 0),
    ),
  );
  const width = chartWidth,
    height = compact ? 100 : 168,
    left = 48,
    plotWidth = width - left;
  const step = plotWidth / points.length;
  const focused = selected === null ? null : points[selected];
  const x = (index: number) => left + (index + 0.5) * step;
  const y = (value: number) => height - (value / max) * height;
  const latest = (i: number) =>
    points.findLast((point) => point.values[i] !== null)?.values[i] ?? null;
  const linePath = (i: number) => {
    let path = "";
    let drawing = false;
    // Today's line ends at the Now marker and the previous day's starts there,
    // so the two days are never joined into one line.
    const nowX = axis?.now == null ? null : left + axis.now * step;
    const splice = axis?.now == null ? null : Math.floor(axis.now) + 1;
    points.forEach((point, index) => {
      const value = point.values[i];
      if (index === splice) drawing = false;
      if (value === null) {
        drawing = false;
        return;
      }
      const at = `${x(index)} ${y(value)}`;
      if (nowX !== null && index === splice) {
        path += `M${nowX} ${y(value)}L${at}`;
      } else if (nowX !== null && splice !== null && index === splice - 1) {
        path += `${drawing ? "L" : "M"}${Math.min(x(index), nowX)} ${y(value)}L${nowX} ${y(value)}`;
      } else {
        path += `${drawing ? "L" : "M"}${at}`;
      }
      drawing = true;
    });
    return path;
  };
  const pointTitle = (point: ChartPoint) =>
    point.title ?? `${date(point.timestamp, true)} UTC`;
  const valueText = (point: ChartPoint) =>
    point.values
      .map(
        (v, i) =>
          `${labels[i]}: ${v === null ? t("Unavailable") : new Intl.NumberFormat(locale).format(v)}`,
      )
      .join(" · ");
  return (
    <div className="mt-4">
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {labels.map((text, i) => (
          <span key={text} className="inline-flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", series[i].swatch)} />
            {text}
            {lines && latest(i) !== null && (
              <span className="font-medium tabular-nums text-foreground">
                {new Intl.NumberFormat(locale).format(latest(i)!)}
              </span>
            )}
          </span>
        ))}
      </div>
      <div ref={plotRef} className="relative">
        <svg
          ref={chartRef}
          viewBox={`0 0 ${width} ${height + 28}`}
          className={cn("w-full overflow-visible", compact ? "h-32" : "h-48")}
          role="group"
          aria-label={`${label} (${axis?.zone || "UTC"})`}
        >
          {[0, 0.5, 1].map((ratio) => (
            <g key={ratio}>
              <line
                x1={left}
                x2={width}
                y1={height * (1 - ratio)}
                y2={height * (1 - ratio)}
                className="stroke-border"
                strokeDasharray="3 4"
              />
              <text
                x={left - 8}
                y={height * (1 - ratio) + 4}
                textAnchor="end"
                className="fill-muted-foreground text-[11px]"
              >
                {number(max * ratio)}
              </text>
            </g>
          ))}
          {lines &&
            series.map((s, i) => (
              <path
                key={i}
                d={linePath(i)}
                fill="none"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className={s.mark}
              />
            ))}
          {points.map((point, index) => {
            let stacked = 0;
            return (
              <g key={point.timestamp}>
                {point.values.some((value) => value === null) && (
                  <text
                    x={left + (index + 0.5) * step}
                    y={height - 4}
                    textAnchor="middle"
                    className="fill-muted-foreground text-[11px]"
                  >
                    —
                  </text>
                )}
                {point.values.map((value, i) => {
                  if (value === null || lines) return null;
                  const barHeight = (value / max) * height;
                  stacked += barHeight;
                  return (
                    <rect
                      key={i}
                      x={left + index * step + step * 0.15}
                      y={height - stacked}
                      width={step * 0.7}
                      height={barHeight}
                      rx="2"
                      className={series[i].mark}
                      opacity={selected === null || selected === index ? 1 : 0.5}
                    />
                  );
                })}
                <rect
                  x={left + index * step}
                  y={0}
                  width={step}
                  height={height}
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  aria-label={`${pointTitle(point)} · ${valueText(point)}`}
                  className="cursor-crosshair focus:outline-2 focus:outline-ring"
                  onPointerEnter={(event) =>
                    setHovered(selectAt(index, event.clientX, event.clientY))
                  }
                  onPointerMove={(event) =>
                    setHovered(selectAt(index, event.clientX, event.clientY))
                  }
                  onPointerLeave={() => setHovered(null)}
                  onPointerCancel={() => setHovered(null)}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) {
                      setHovered(null);
                      focusPoint(index, event.currentTarget);
                    }
                  }}
                  onBlur={() => {
                    setHovered(null);
                    setKeyboardFocus(null);
                  }}
                  onClick={(event) => {
                    if (event.detail > 0) {
                      setHovered(selectAt(index, event.clientX, event.clientY));
                    } else {
                      focusPoint(index, event.currentTarget);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setHovered(null);
                      focusPoint(index, event.currentTarget);
                    }
                  }}
                />
              </g>
            );
          })}
          {lines && focused && selected !== null && (
            <g className="pointer-events-none">
              <line
                x1={x(selected)}
                x2={x(selected)}
                y1={0}
                y2={height}
                className="stroke-muted-foreground/40"
              />
              {focused.values.map((value, i) =>
                value === null ? null : (
                  <circle
                    key={i}
                    cx={x(selected)}
                    cy={y(value)}
                    r={4}
                    strokeWidth={2}
                    className={cn("stroke-card", LINE_SERIES[i].dot)}
                  />
                ),
              )}
            </g>
          )}
          {axis ? (
            <>
              {axis.ticks
                .filter(
                  (tick) =>
                    tick.at >= 0 &&
                    tick.at <= points.length &&
                    (axis.now === null || Math.abs(tick.at - axis.now) >= 1.5),
                )
                .map((tick) => (
                  <text
                    key={tick.label}
                    x={left + tick.at * step}
                    y={height + 22}
                    textAnchor={
                      tick.at <= 0
                        ? "start"
                        : tick.at >= points.length
                          ? "end"
                          : "middle"
                    }
                    className="fill-muted-foreground text-[11px]"
                  >
                    {tick.label}
                  </text>
                ))}
              {axis.now !== null && (
                <g className="pointer-events-none">
                  <line
                    x1={left + axis.now * step}
                    x2={left + axis.now * step}
                    y1={0}
                    y2={height + 8}
                    className="stroke-foreground/60"
                  />
                  <text
                    x={left + axis.now * step}
                    y={height + 22}
                    textAnchor="middle"
                    className="fill-foreground text-[11px] font-medium"
                  >
                    {t("Now")}
                  </text>
                </g>
              )}
            </>
          ) : (
            <>
              <text
                x={left}
                y={height + 22}
                className="fill-muted-foreground text-[11px]"
              >
                {date(points[0].timestamp)}
              </text>
              <text
                x={width}
                y={height + 22}
                textAnchor="end"
                className="fill-muted-foreground text-[11px]"
              >
                {date(points[points.length - 1].timestamp)}
              </text>
            </>
          )}
        </svg>
        {focused && active && (
          <ChartTooltip anchor={active}>
            <p className="mb-1.5 text-muted-foreground">{pointTitle(focused)}</p>
            <div className="space-y-1">
              {focused.values.map((value, i) => (
                <div key={labels[i]} className="flex items-center gap-2">
                  <span
                    className={cn("size-2 shrink-0 rounded-full", series[i].swatch)}
                  />
                  <span>{labels[i]}</span>
                  <span className="ml-auto font-medium tabular-nums">
                    {value === null
                      ? t("Unavailable")
                      : new Intl.NumberFormat(locale).format(value)}
                  </span>
                </div>
              ))}
            </div>
          </ChartTooltip>
        )}
      </div>
      <p className={cn("mt-2 text-xs text-muted-foreground", compact && "sr-only")}>
        {t(
          lines
            ? "Hover or focus the chart for exact values."
            : "Hover or focus a bar for exact values.",
        )}
      </p>
    </div>
  );
}
