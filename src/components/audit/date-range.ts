/**
 * Day-range and paging helpers for the Audit Traces date lane. Pure, so they
 * run under `node --test` without a DOM.
 *
 * Days are the VIEWER'S local calendar days (`YYYY-MM-DD`). The table prints
 * times in local time, so a range picked as 10/01–10/18 must end at local
 * midnight, not at UTC midnight (which in JST cut the range nine hours late).
 */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Longest range one query may cover. The archive caps a query at 62 day
 * partitions and pads a day on each side (archive-query.ts), and a local day
 * can touch two UTC days.
 */
export const MAX_RANGE_DAYS = 58;

export function parseLocalDay(day: string): Date | null {
  const match = DAY_RE.exec(day);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatLocalDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function addLocalDays(day: string, delta: number): string {
  const date = parseLocalDay(day);
  if (!date) return day;
  date.setDate(date.getDate() + delta);
  return formatLocalDay(date);
}

/** Inclusive day count of a range. */
export function rangeDays(from: string, to: string): number {
  const a = parseLocalDay(from);
  const b = parseLocalDay(to);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
}

/** The instants a local day range covers: [from 00:00, to 23:59:59.999], local time. */
export function localRangeInstants(from: string, to: string): { startAt: string; endAt: string } | null {
  const start = parseLocalDay(from);
  const end = parseLocalDay(to);
  if (!start || !end) return null;
  end.setDate(end.getDate() + 1);
  return {
    startAt: start.toISOString(),
    endAt: new Date(end.getTime() - 1).toISOString(),
  };
}

export type RangePreset = {
  id: "today" | "yesterday" | "7d" | "30d" | "thisMonth" | "lastMonth";
  label: string;
  from: string;
  to: string;
};

/**
 * Quick picks relative to `today`, clamped to the history that exists
 * (`minDay`) and dropped when nothing of them remains. Labels are i18n keys.
 */
export function rangePresets(today: string, minDay: string | null): RangePreset[] {
  const date = parseLocalDay(today);
  if (!date) return [];
  const firstOfMonth = formatLocalDay(new Date(date.getFullYear(), date.getMonth(), 1));
  const firstOfLastMonth = formatLocalDay(new Date(date.getFullYear(), date.getMonth() - 1, 1));
  const lastOfLastMonth = formatLocalDay(new Date(date.getFullYear(), date.getMonth(), 0));
  const presets: RangePreset[] = [
    { id: "today", label: "Today", from: today, to: today },
    { id: "yesterday", label: "Yesterday", from: addLocalDays(today, -1), to: addLocalDays(today, -1) },
    { id: "7d", label: "Last 7 days", from: addLocalDays(today, -6), to: today },
    { id: "30d", label: "Last 30 days", from: addLocalDays(today, -29), to: today },
    { id: "thisMonth", label: "This month", from: firstOfMonth, to: today },
    { id: "lastMonth", label: "Last month", from: firstOfLastMonth, to: lastOfLastMonth },
  ];
  return presets
    .filter((preset) => !minDay || preset.to >= minDay)
    .map((preset) => (minDay && preset.from < minDay ? { ...preset, from: minDay } : preset));
}

export type PaginationItem = number | "gap";

/**
 * Page buttons for `pageCount` pages around the 0-based `page`: always the
 * first and last, the current one and its neighbours, and a gap marker where
 * pages are skipped. A gap that would hide a single page shows that page.
 */
export function paginationItems(page: number, pageCount: number): PaginationItem[] {
  if (pageCount <= 0) return [];
  const last = pageCount - 1;
  const shown = new Set<number>([0, last]);
  for (let p = page - 1; p <= page + 1; p += 1) {
    if (p >= 0 && p <= last) shown.add(p);
  }
  const sorted = [...shown].sort((a, b) => a - b);
  const items: PaginationItem[] = [];
  for (const [index, p] of sorted.entries()) {
    const previous = sorted[index - 1];
    if (previous !== undefined && p - previous === 2) items.push(previous + 1);
    else if (previous !== undefined && p - previous > 2) items.push("gap");
    items.push(p);
  }
  return items;
}
