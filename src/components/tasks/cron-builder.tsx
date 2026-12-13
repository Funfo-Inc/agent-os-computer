"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Friendly UI for assembling a 5-field cron expression. The right-column
 * Properties panel is too narrow to host the picker inline, so we open a
 * dialog and write back a single cron string via `onCommit`.
 *
 * We always emit a canonical 5-field expression and try to round-trip any
 * pre-existing cron into one of the structured modes. Anything we can't
 * pattern-match falls into the `advanced` tab so power users keep raw
 * editing as an escape hatch.
 */

export type CronMode =
  | "minutes"
  | "hours"
  | "daily"
  | "weekly"
  | "monthly"
  | "advanced";

type BuilderState = {
  mode: CronMode;
  minuteStep: number;
  hourStep: number;
  hourStepMinute: number;
  dailyHour: number;
  dailyMinute: number;
  weeklyDays: number[];
  weeklyHour: number;
  weeklyMinute: number;
  monthlyDay: number;
  monthlyHour: number;
  monthlyMinute: number;
  advanced: string;
};

const DEFAULT_STATE: BuilderState = {
  mode: "daily",
  minuteStep: 15,
  hourStep: 2,
  hourStepMinute: 0,
  dailyHour: 9,
  dailyMinute: 0,
  weeklyDays: [1, 2, 3, 4, 5],
  weeklyHour: 9,
  weeklyMinute: 0,
  monthlyDay: 1,
  monthlyHour: 9,
  monthlyMinute: 0,
  advanced: "",
};

const MINUTE_STEPS = [5, 10, 15, 20, 30];
const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12];

const WEEKDAY_LABEL_KEYS: ReadonlyArray<{ value: number; key: string }> = [
  { value: 0, key: "weekday.sun" },
  { value: 1, key: "weekday.mon" },
  { value: 2, key: "weekday.tue" },
  { value: 3, key: "weekday.wed" },
  { value: 4, key: "weekday.thu" },
  { value: 5, key: "weekday.fri" },
  { value: 6, key: "weekday.sat" },
];

export function CronBuilderDialog({
  open,
  initialCron,
  onOpenChange,
  onCommit,
}: {
  open: boolean;
  initialCron: string | null | undefined;
  onOpenChange: (next: boolean) => void;
  onCommit: (cron: string | null) => void;
}) {
  const t = useT();
  const [state, setState] = React.useState<BuilderState>(() =>
    parseCronToBuilder(initialCron ?? null),
  );

  React.useEffect(() => {
    if (open) setState(parseCronToBuilder(initialCron ?? null));
  }, [initialCron, open]);

  const built = React.useMemo(() => buildCronFromState(state), [state]);
  const preview = built ?? state.advanced.trim();

  const update = React.useCallback(
    (patch: Partial<BuilderState>) => setState((prev) => ({ ...prev, ...patch })),
    [],
  );

  const handleSave = () => {
    const next = built && built.length > 0 ? built : null;
    onCommit(next);
    onOpenChange(false);
  };

  const handleClear = () => {
    onCommit(null);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{t("Customize schedule")}</DialogTitle>
          <DialogDescription>
            {t("Pick how often the agent should run. Switch to Advanced to write a raw cron expression.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-5 py-3">
          <ModeTabs mode={state.mode} onChange={(mode) => update({ mode })} />

          {state.mode === "minutes" ? (
            <MinutesPane
              value={state.minuteStep}
              onChange={(minuteStep) => update({ minuteStep })}
            />
          ) : null}

          {state.mode === "hours" ? (
            <HoursPane
              hourStep={state.hourStep}
              minute={state.hourStepMinute}
              onChange={(patch) => update(patch)}
            />
          ) : null}

          {state.mode === "daily" ? (
            <DailyPane
              hour={state.dailyHour}
              minute={state.dailyMinute}
              onChange={(patch) => update(patch)}
            />
          ) : null}

          {state.mode === "weekly" ? (
            <WeeklyPane
              days={state.weeklyDays}
              hour={state.weeklyHour}
              minute={state.weeklyMinute}
              onChange={(patch) => update(patch)}
            />
          ) : null}

          {state.mode === "monthly" ? (
            <MonthlyPane
              day={state.monthlyDay}
              hour={state.monthlyHour}
              minute={state.monthlyMinute}
              onChange={(patch) => update(patch)}
            />
          ) : null}

          {state.mode === "advanced" ? (
            <AdvancedPane
              value={state.advanced}
              onChange={(advanced) => update({ advanced })}
            />
          ) : null}

          <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs">
            <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {t("Cron")}
            </div>
            <div className="mt-1 font-mono text-sm text-foreground">
              {preview || t("Invalid")}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {preview ? humanizeCron(preview, t) : t("Pick a valid schedule above.")}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={handleClear}>
            {t("Clear schedule")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button size="sm" onClick={handleSave} disabled={!preview}>
            {t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ModeTabs({ mode, onChange }: { mode: CronMode; onChange: (next: CronMode) => void }) {
  const t = useT();
  const tabs: Array<{ id: CronMode; label: string }> = [
    { id: "minutes", label: t("Minutes") },
    { id: "hours", label: t("Hours") },
    { id: "daily", label: t("Daily") },
    { id: "weekly", label: t("Weekly") },
    { id: "monthly", label: t("Monthly") },
    { id: "advanced", label: t("Advanced") },
  ];
  return (
    <div className="-mx-1 flex flex-wrap gap-1">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onChange(tab.id)}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
            mode === tab.id
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function MinutesPane({ value, onChange }: { value: number; onChange: (next: number) => void }) {
  const t = useT();
  return (
    <Field label={t("Every")}>
      <ChipGroup
        options={MINUTE_STEPS.map((step) => ({
          value: String(step),
          label: t("{count} min", { count: step }),
        }))}
        value={String(value)}
        onChange={(next) => onChange(Number.parseInt(next, 10) || 15)}
      />
    </Field>
  );
}

function HoursPane({
  hourStep,
  minute,
  onChange,
}: {
  hourStep: number;
  minute: number;
  onChange: (patch: Partial<BuilderState>) => void;
}) {
  const t = useT();
  return (
    <>
      <Field label={t("Every")}>
        <ChipGroup
          options={HOUR_STEPS.map((step) => ({
            value: String(step),
            label: t("{count} h", { count: step }),
          }))}
          value={String(hourStep)}
          onChange={(next) =>
            onChange({ hourStep: Number.parseInt(next, 10) || 1 })
          }
        />
      </Field>
      <Field label={t("At minute")}>
        <NumberStepper
          min={0}
          max={59}
          value={minute}
          onChange={(next) => onChange({ hourStepMinute: next })}
        />
      </Field>
    </>
  );
}

function DailyPane({
  hour,
  minute,
  onChange,
}: {
  hour: number;
  minute: number;
  onChange: (patch: Partial<BuilderState>) => void;
}) {
  const t = useT();
  return (
    <Field label={t("Time")}>
      <TimePicker
        hour={hour}
        minute={minute}
        onChange={(h, m) => onChange({ dailyHour: h, dailyMinute: m })}
      />
    </Field>
  );
}

function WeeklyPane({
  days,
  hour,
  minute,
  onChange,
}: {
  days: number[];
  hour: number;
  minute: number;
  onChange: (patch: Partial<BuilderState>) => void;
}) {
  const t = useT();
  const toggle = (value: number) => {
    const next = days.includes(value)
      ? days.filter((d) => d !== value)
      : [...days, value].sort((a, b) => a - b);
    onChange({ weeklyDays: next });
  };
  return (
    <>
      <Field label={t("Days")}>
        <div className="flex flex-wrap gap-1">
          {WEEKDAY_LABEL_KEYS.map((day) => {
            const active = days.includes(day.value);
            return (
              <button
                key={day.value}
                type="button"
                onClick={() => toggle(day.value)}
                className={cn(
                  "h-7 min-w-9 rounded-md border px-2 text-xs font-medium transition-colors",
                  active
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                )}
              >
                {t(day.key)}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label={t("Time")}>
        <TimePicker
          hour={hour}
          minute={minute}
          onChange={(h, m) => onChange({ weeklyHour: h, weeklyMinute: m })}
        />
      </Field>
    </>
  );
}

function MonthlyPane({
  day,
  hour,
  minute,
  onChange,
}: {
  day: number;
  hour: number;
  minute: number;
  onChange: (patch: Partial<BuilderState>) => void;
}) {
  const t = useT();
  return (
    <>
      <Field label={t("Day of month")}>
        <NumberStepper
          min={1}
          max={31}
          value={day}
          onChange={(next) => onChange({ monthlyDay: next })}
        />
      </Field>
      <Field label={t("Time")}>
        <TimePicker
          hour={hour}
          minute={minute}
          onChange={(h, m) => onChange({ monthlyHour: h, monthlyMinute: m })}
        />
      </Field>
    </>
  );
}

function AdvancedPane({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const t = useT();
  return (
    <Field label={t("Cron expression")}>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="*/30 * * * *"
        className="w-full rounded-md border bg-background px-2.5 py-1.5 font-mono text-sm outline-none transition-colors focus:ring-2 focus:ring-ring/40"
      />
    </Field>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-[11px] font-medium text-muted-foreground">{label}</label>
      <div>{children}</div>
    </div>
  );
}

function ChipGroup({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={cn(
              "h-7 rounded-md border px-2.5 text-xs font-medium transition-colors",
              active
                ? "border-foreground bg-foreground text-background"
                : "border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function NumberStepper({
  min,
  max,
  value,
  onChange,
}: {
  min: number;
  max: number;
  value: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        className="size-7 rounded-md border bg-background text-sm transition-colors hover:bg-muted/60"
        aria-label="decrement"
      >
        −
      </button>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(event) => {
          const next = Number.parseInt(event.target.value, 10);
          if (Number.isFinite(next)) {
            onChange(Math.min(max, Math.max(min, next)));
          }
        }}
        className="h-7 w-16 rounded-md border bg-background px-2 text-center text-sm tabular-nums outline-none transition-colors focus:ring-2 focus:ring-ring/40 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none [appearance:textfield]"
      />
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        className="size-7 rounded-md border bg-background text-sm transition-colors hover:bg-muted/60"
        aria-label="increment"
      >
        +
      </button>
    </div>
  );
}

function TimePicker({
  hour,
  minute,
  onChange,
}: {
  hour: number;
  minute: number;
  onChange: (hour: number, minute: number) => void;
}) {
  const value = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  return (
    <input
      type="time"
      value={value}
      onChange={(event) => {
        const [h, m] = event.target.value.split(":");
        const nextHour = Number.parseInt(h ?? "0", 10);
        const nextMinute = Number.parseInt(m ?? "0", 10);
        onChange(
          Number.isFinite(nextHour) ? Math.min(23, Math.max(0, nextHour)) : 0,
          Number.isFinite(nextMinute) ? Math.min(59, Math.max(0, nextMinute)) : 0,
        );
      }}
      className="h-7 rounded-md border bg-background px-2 text-sm outline-none transition-colors focus:ring-2 focus:ring-ring/40"
    />
  );
}

/* -------------------------------------------------------------------------- */
/*                          Parsing / building helpers                         */
/* -------------------------------------------------------------------------- */

const RE_EVERY_MINUTES = /^\*\/(\d+)\s+\*\s+\*\s+\*\s+\*$/;
const RE_EVERY_HOURS = /^(\d+)\s+\*\/(\d+)\s+\*\s+\*\s+\*$/;
const RE_DAILY = /^(\d+)\s+(\d+)\s+\*\s+\*\s+\*$/;
const RE_WEEKLY = /^(\d+)\s+(\d+)\s+\*\s+\*\s+([\d,\-]+)$/;
const RE_MONTHLY = /^(\d+)\s+(\d+)\s+(\d+)\s+\*\s+\*$/;

function parseCronToBuilder(cron: string | null): BuilderState {
  if (!cron || !cron.trim()) return DEFAULT_STATE;
  const normalized = cron.trim();

  const minutes = RE_EVERY_MINUTES.exec(normalized);
  if (minutes) {
    const step = clamp(Number.parseInt(minutes[1] ?? "0", 10), 1, 59);
    return {
      ...DEFAULT_STATE,
      mode: "minutes",
      minuteStep: MINUTE_STEPS.includes(step) ? step : nearestStep(step, MINUTE_STEPS),
      advanced: normalized,
    };
  }

  const hours = RE_EVERY_HOURS.exec(normalized);
  if (hours) {
    const minute = clamp(Number.parseInt(hours[1] ?? "0", 10), 0, 59);
    const step = clamp(Number.parseInt(hours[2] ?? "1", 10), 1, 23);
    return {
      ...DEFAULT_STATE,
      mode: "hours",
      hourStep: HOUR_STEPS.includes(step) ? step : nearestStep(step, HOUR_STEPS),
      hourStepMinute: minute,
      advanced: normalized,
    };
  }

  const monthly = RE_MONTHLY.exec(normalized);
  if (monthly) {
    return {
      ...DEFAULT_STATE,
      mode: "monthly",
      monthlyMinute: clamp(Number.parseInt(monthly[1] ?? "0", 10), 0, 59),
      monthlyHour: clamp(Number.parseInt(monthly[2] ?? "0", 10), 0, 23),
      monthlyDay: clamp(Number.parseInt(monthly[3] ?? "1", 10), 1, 31),
      advanced: normalized,
    };
  }

  const weekly = RE_WEEKLY.exec(normalized);
  if (weekly) {
    const days = parseWeekdayList(weekly[3] ?? "");
    if (days.length > 0) {
      return {
        ...DEFAULT_STATE,
        mode: "weekly",
        weeklyMinute: clamp(Number.parseInt(weekly[1] ?? "0", 10), 0, 59),
        weeklyHour: clamp(Number.parseInt(weekly[2] ?? "0", 10), 0, 23),
        weeklyDays: days,
        advanced: normalized,
      };
    }
  }

  const daily = RE_DAILY.exec(normalized);
  if (daily) {
    return {
      ...DEFAULT_STATE,
      mode: "daily",
      dailyMinute: clamp(Number.parseInt(daily[1] ?? "0", 10), 0, 59),
      dailyHour: clamp(Number.parseInt(daily[2] ?? "0", 10), 0, 23),
      advanced: normalized,
    };
  }

  return { ...DEFAULT_STATE, mode: "advanced", advanced: normalized };
}

function buildCronFromState(state: BuilderState): string | null {
  switch (state.mode) {
    case "minutes":
      return `*/${state.minuteStep} * * * *`;
    case "hours":
      return `${state.hourStepMinute} */${state.hourStep} * * *`;
    case "daily":
      return `${state.dailyMinute} ${state.dailyHour} * * *`;
    case "weekly": {
      if (state.weeklyDays.length === 0) return null;
      return `${state.weeklyMinute} ${state.weeklyHour} * * ${state.weeklyDays.join(",")}`;
    }
    case "monthly":
      return `${state.monthlyMinute} ${state.monthlyHour} ${state.monthlyDay} * *`;
    case "advanced":
      return state.advanced.trim() || null;
  }
}

function parseWeekdayList(raw: string): number[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];
  const out = new Set<number>();
  for (const segment of cleaned.split(",")) {
    const range = segment.split("-").map((part) => Number.parseInt(part.trim(), 10));
    if (range.some((n) => !Number.isFinite(n))) return [];
    if (range.length === 1) {
      out.add(normalizeWeekday(range[0]!));
    } else if (range.length === 2) {
      const [start, end] = range as [number, number];
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let i = lo; i <= hi; i += 1) out.add(normalizeWeekday(i));
    }
  }
  return [...out].sort((a, b) => a - b);
}

function normalizeWeekday(value: number): number {
  if (value === 7) return 0;
  return clamp(value, 0, 6);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function nearestStep(value: number, steps: number[]): number {
  let best = steps[0]!;
  let bestDelta = Math.abs(value - best);
  for (const candidate of steps) {
    const delta = Math.abs(value - candidate);
    if (delta < bestDelta) {
      best = candidate;
      bestDelta = delta;
    }
  }
  return best;
}

/**
 * A cron's fixed time is stored and dispatched in UTC, but almost nobody
 * reads UTC: render "14:00 UTC (23:00 JST)" so the schedule says when it
 * actually fires on the viewer's clock. Uses today's date for the conversion
 * so the hint tracks DST, and drops the parenthetical entirely when the
 * viewer's clock IS UTC.
 */
function cronTimeLabel(hourField: string, minuteField: string): string {
  const fire = cronFireTime(hourField, minuteField);
  return fire.local ? `${fire.utc} UTC (${fire.local})` : fire.utc;
}

/**
 * The UTC `hour:minute` a cron fires at, and the same moment on the viewer's
 * clock ("23:00 JST") — `local` is null when the viewer's clock IS UTC.
 * `dayOffset` is the viewer's calendar day minus the UTC one (-1, 0 or +1),
 * so a weekday or day-of-month field can be moved onto the viewer's calendar.
 */
function cronFireTime(
  hourField: string,
  minuteField: string,
): { utc: string; local: string | null; dayOffset: number } {
  const utc = `${hourField.padStart(2, "0")}:${minuteField.padStart(2, "0")}`;
  const now = new Date();
  const fire = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      Number.parseInt(hourField, 10),
      Number.parseInt(minuteField, 10),
    ),
  );
  if (Number.isNaN(fire.getTime())) return { utc, local: null, dayOffset: 0 };
  if (
    fire.getHours() === fire.getUTCHours() &&
    fire.getMinutes() === fire.getUTCMinutes()
  ) {
    return { utc, local: null, dayOffset: 0 };
  }
  const parts = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
  }).formatToParts(fire);
  const time = `${parts.find((p) => p.type === "hour")?.value ?? ""}:${parts.find((p) => p.type === "minute")?.value ?? ""}`;
  const tz = parts.find((p) => p.type === "timeZoneName")?.value;
  const dayOffset = Math.round(
    (Date.UTC(fire.getFullYear(), fire.getMonth(), fire.getDate()) -
      Date.UTC(fire.getUTCFullYear(), fire.getUTCMonth(), fire.getUTCDate())) /
      86_400_000,
  );
  return { utc, local: `${time}${tz ? ` ${tz}` : ""}`, dayOffset };
}

/**
 * Convert a cron string into a human-readable label using the translator.
 * Used both inside the dialog preview and by the Properties row to render
 * the current schedule without exposing raw cron syntax.
 *
 * `localTime` renders only the viewer's clock ("Every day at 23:00 JST")
 * for narrow rails; the full "14:00 UTC (23:00 JST)" form belongs in their
 * tooltip. Weekdays move with the clock across midnight; a monthly day that
 * would move keeps the full form rather than guess at month ends.
 */
export function humanizeCron(
  cron: string | null | undefined,
  t: (key: string, values?: Record<string, string | number | null | undefined>) => string,
  options: { localTime?: boolean } = {},
): string {
  if (!cron || !cron.trim()) return t("One-shot");
  const normalized = cron.trim();
  const timeLabel = (hour: string, minute: string) => {
    const fire = cronFireTime(hour, minute);
    return options.localTime && fire.local ? fire.local : cronTimeLabel(hour, minute);
  };

  // Hourly inside a daily window, including a fixed non-zero minute.
  const hourlyWindow = /^(\d+) (\d+)-(\d+) \* \* \*$/.exec(normalized);
  if (hourlyWindow) {
    const [, minute, firstHour, lastHour] = hourlyWindow;
    if (
      Number(minute) < 60 &&
      Number(firstHour) <= Number(lastHour) && Number(lastHour) < 24
    ) {
      return t("Hourly, {start}–{end} daily", {
        start: timeLabel(firstHour, minute),
        end: timeLabel(lastHour, minute),
      });
    }
  }

  // A bounded daily window, e.g. */30 0-8 * * * fires through 08:30,
  // not 08:00. Keep the stored UTC window and convert only its display.
  const dailyWindow = /^\*\/(\d+) (\d+)-(\d+) \* \* \*$/.exec(normalized);
  if (dailyWindow) {
    const [, step, firstHour, lastHour] = dailyWindow;
    const count = Number(step);
    if (
      count > 0 && count < 60 && 60 % count === 0 &&
      Number(firstHour) <= Number(lastHour) && Number(lastHour) < 24
    ) {
      return t("Every {count} min, {start}–{end} daily", {
        count,
        start: timeLabel(firstHour, "0"),
        end: timeLabel(lastHour, String(60 - count)),
      });
    }
  }

  const minutes = RE_EVERY_MINUTES.exec(normalized);
  if (minutes) {
    return t("Every {count} min", { count: minutes[1] });
  }

  const hours = RE_EVERY_HOURS.exec(normalized);
  if (hours) {
    return t("Every {step}h at :{minute}", {
      step: hours[2],
      minute: String(hours[1]).padStart(2, "0"),
    });
  }

  const monthly = RE_MONTHLY.exec(normalized);
  if (monthly) {
    const fire = cronFireTime(monthly[2], monthly[1]);
    return t("Day {day} of each month at {time}", {
      day: monthly[3],
      time:
        options.localTime && fire.local && fire.dayOffset === 0
          ? fire.local
          : cronTimeLabel(monthly[2], monthly[1]),
    });
  }

  const weekly = RE_WEEKLY.exec(normalized);
  if (weekly) {
    const fire = cronFireTime(weekly[2], weekly[1]);
    const local = options.localTime && fire.local ? fire.local : null;
    const shift = local ? fire.dayOffset : 0;
    const days = [
      ...new Set(parseWeekdayList(weekly[3] ?? "").map((value) => (value + shift + 7) % 7)),
    ].sort((a, b) => a - b);
    if (days.length > 0) {
      const label = days
        .map((value) => {
          const entry = WEEKDAY_LABEL_KEYS.find((d) => d.value === value);
          return entry ? t(entry.key) : String(value);
        })
        .join("·");
      return t("{days} at {time}", {
        days: label,
        time: local ?? cronTimeLabel(weekly[2], weekly[1]),
      });
    }
  }

  const daily = RE_DAILY.exec(normalized);
  if (daily) {
    const fire = cronFireTime(daily[2], daily[1]);
    return t("Every day at {time}", {
      time:
        options.localTime && fire.local ? fire.local : cronTimeLabel(daily[2], daily[1]),
    });
  }

  return normalized;
}
