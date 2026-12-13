/** Compact age label used throughout chat. */
export function formatChatRelative(iso: string | null | undefined): string {
  if (!iso) return "now";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "now";
  const diff = Date.now() - t;
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
  return `${Math.floor(diff / 86_400_000)}d`;
}

export type ThreadListDate = {
  iso: string;
  section: string;
  label: string;
  fullLabel: string;
};

/** Build the local calendar labels once for all rows in the panel. */
export function threadListDateFormatter(locale: string, today: Date, t: (key: string) => string) {
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const todayKey = today.toDateString();
  const yesterdayKey = yesterday.toDateString();
  const month = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" });
  const day = new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric" });
  const full = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short" });

  return (iso: string | null | undefined): ThreadListDate | null => {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    const key = date.toDateString();
    const relativeDay = key === todayKey ? "Today" : key === yesterdayKey ? "Yesterday" : null;
    return {
      iso,
      section: relativeDay ? t(relativeDay) : month.format(date),
      label: relativeDay ? time.format(date) : day.format(date),
      fullLabel: full.format(date),
    };
  };
}
