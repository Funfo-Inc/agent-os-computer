"use client";

import * as React from "react";
import { enUS, ja, zhCN } from "date-fns/locale";
import { CalendarDays, ChevronDown } from "lucide-react";
import type { DateRange } from "react-day-picker";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLocale } from "@/lib/i18n/context";

import {
  MAX_RANGE_DAYS,
  addLocalDays,
  formatLocalDay,
  parseLocalDay,
  rangePresets,
} from "./date-range";

const CALENDAR_LOCALES = { en: enUS, ja, "zh-CN": zhCN } as const;

/**
 * The Traces date lane's range picker: quick picks beside a two-month range
 * calendar. Days are the viewer's local days, bounded by the oldest archived
 * day and today. The first click starts a range, the second completes and
 * applies it; while a range is open, days beyond MAX_RANGE_DAYS are disabled
 * rather than letting the query fail afterwards.
 */
export function AuditDateRangePicker({
  from,
  to,
  minDay,
  maxDay,
  onChange,
}: {
  from: string | null;
  to: string | null;
  /** Oldest day with history, or null when unknown. */
  minDay: string | null;
  /** Latest pickable day (today). */
  maxDay: string;
  onChange: (from: string, to: string) => void;
}) {
  const { locale, t } = useLocale();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<DateRange | undefined>(undefined);
  const [month, setMonth] = React.useState<Date | undefined>(undefined);
  // Two months side by side where they fit; one on phones.
  const months = useIsMobile() ? 1 : 2;

  const fromDate = from ? parseLocalDay(from) : null;
  const toDate = to ? parseLocalDay(to) : null;
  const minDate = minDay ? parseLocalDay(minDay) : null;
  const maxDate = parseLocalDay(maxDay);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setDraft(fromDate && toDate ? { from: fromDate, to: toDate } : undefined);
    // Show the range's end in the last visible month.
    const anchor = toDate ?? maxDate ?? new Date();
    setMonth(new Date(anchor.getFullYear(), anchor.getMonth() - (months - 1), 1));
  };

  const apply = (nextFrom: string, nextTo: string) => {
    onChange(nextFrom, nextTo);
    setOpen(false);
  };

  const presets = React.useMemo(() => rangePresets(maxDay, minDay), [maxDay, minDay]);
  const activePreset = presets.find((p) => p.from === from && p.to === to)?.id ?? null;

  const label = React.useMemo(() => {
    if (!fromDate || !toDate) return t("Date range");
    const format = new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" });
    return format.formatRange(fromDate, toDate);
  }, [fromDate, toDate, locale, t]);

  const pending = draft?.from && !draft.to ? formatLocalDay(draft.from) : null;
  const disabled = [
    ...(minDate ? [{ before: minDate }] : []),
    ...(maxDate ? [{ after: maxDate }] : []),
    ...(pending
      ? [
          { before: parseLocalDay(addLocalDays(pending, -(MAX_RANGE_DAYS - 1)))! },
          { after: parseLocalDay(addLocalDays(pending, MAX_RANGE_DAYS - 1))! },
        ]
      : []),
  ];

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs font-normal tabular-nums"
            aria-label={t("Date range")}
          >
            <CalendarDays className="size-3.5 text-muted-foreground" />
            {label}
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </Button>
        }
      />
      <PopoverContent side="bottom" align="end" className="w-auto max-w-[calc(100vw-2rem)] p-0">
        <div className="flex flex-col sm:flex-row">
          <div className="flex flex-wrap gap-1 border-b p-2 sm:w-36 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
            {presets.map((preset) => (
              <Button
                key={preset.id}
                variant={activePreset === preset.id ? "secondary" : "ghost"}
                size="sm"
                className="h-7 justify-start px-2 text-xs font-normal"
                onClick={() => apply(preset.from, preset.to)}
              >
                {t(preset.label)}
              </Button>
            ))}
          </div>
          <div>
            <Calendar
              mode="range"
              numberOfMonths={months}
              // Overflow days would repeat the selection in the neighbour month.
              showOutsideDays={false}
              month={month}
              onMonthChange={setMonth}
              selected={draft}
              locale={CALENDAR_LOCALES[locale] ?? enUS}
              disabled={disabled}
              startMonth={minDate ?? undefined}
              endMonth={maxDate ?? undefined}
              onSelect={(_range, day) => {
                // Own the range logic: a completed range restarts on the next
                // click, and the second click of a range applies it.
                if (!draft?.from || draft.to) {
                  setDraft({ from: day, to: undefined });
                  return;
                }
                const [start, end] = day < draft.from ? [day, draft.from] : [draft.from, day];
                setDraft({ from: start, to: end });
                apply(formatLocalDay(start), formatLocalDay(end));
              }}
            />
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              {pending
                ? t("Pick an end day (up to {n} days)", { n: MAX_RANGE_DAYS })
                : t("Pick a start day")}
            </p>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
