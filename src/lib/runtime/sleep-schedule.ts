import { z } from "zod";

export const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

export const timeZoneName = z.string().min(1).max(100).refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Choose a valid time zone.");

export const sleepScheduleSchema = z.object({
  timeZone: timeZoneName,
  // ISO weekdays: Monday = 1, Sunday = 7. Overnight windows belong to the
  // day they START on (Friday 22:00–06:00 includes Saturday before 06:00).
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7)
    .refine((days) => new Set(days).size === days.length, "Choose each day only once."),
  allDay: z.boolean(),
  startTime: clockTime,
  endTime: clockTime,
}).strict().refine((value) => value.allDay || value.startTime !== value.endTime, {
  message: "Choose different start and end times, or select all day.",
  path: ["endTime"],
});

export type SleepSchedule = z.infer<typeof sleepScheduleSchema>;

export const sleepSettingsSchema = z.object({
  autoSleepEnabled: z.boolean(),
  // Omitted by older clients: preserve the original two-mode API contract.
  schedule: sleepScheduleSchema.nullable().optional().default(null),
}).strict().refine((value) => value.autoSleepEnabled || value.schedule === null, {
  message: "Working hours require auto-sleep to be enabled.",
  path: ["schedule"],
});

export type SleepSettings = z.infer<typeof sleepSettingsSchema>;

export function defaultSleepSchedule(timeZone: string): SleepSchedule {
  return { timeZone, days: [1, 2, 3, 4, 5], allDay: false, startTime: "09:00", endTime: "18:00" };
}

const weekdayNumbers: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** Compare wall-clock time in the chosen zone, including its DST transitions. */
export function isWithinWorkingHours(schedule: SleepSchedule, now = new Date()): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: schedule.timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  const day = weekdayNumbers[part("weekday")];
  if (schedule.allDay) return schedule.days.includes(day);
  const time = `${part("hour")}:${part("minute")}`;
  if (schedule.startTime < schedule.endTime) {
    return schedule.days.includes(day) && time >= schedule.startTime && time < schedule.endTime;
  }
  const previousDay = day === 1 ? 7 : day - 1;
  return (schedule.days.includes(day) && time >= schedule.startTime)
    || (schedule.days.includes(previousDay) && time < schedule.endTime);
}

/** A corrupt schedule fails safe: keep awake instead of risking active work. */
export function shouldKeepRuntimeAwake(
  autoSleepEnabled: boolean,
  rawSchedule: unknown,
  now = new Date(),
): boolean {
  if (!autoSleepEnabled) return true;
  if (rawSchedule == null) return false;
  const parsed = sleepScheduleSchema.safeParse(rawSchedule);
  return !parsed.success || isWithinWorkingHours(parsed.data, now);
}
