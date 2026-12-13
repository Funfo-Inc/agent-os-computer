"use client";

import { useLocale } from "@/lib/i18n";

/** "20:19" today, "Oct 25, 20:19" earlier this year, with the year beyond. */
export function formatMessageTime(date: Date, now: Date, locale: string): string {
  const sameDay = date.toDateString() === now.toDateString();
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(locale, {
    ...(sameDay ? {} : { month: "short", day: "numeric" }),
    ...(sameDay || sameYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/**
 * When a chat message was written, as shown in the hover row under it (the
 * agent's reply footer and a person's message actions), with the full date
 * in its tooltip. Nothing when the message has no usable time, such as a
 * kickoff the agent computer has not stored yet.
 */
export function MessageTime({
  createdAt,
  className,
}: {
  createdAt: string | null | undefined;
  className?: string;
}) {
  const { locale } = useLocale();
  const date = createdAt ? new Date(createdAt) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return (
    <time
      dateTime={date.toISOString()}
      title={date.toLocaleString(locale, { dateStyle: "full", timeStyle: "short" })}
      className={className}
    >
      {formatMessageTime(date, new Date(), locale)}
    </time>
  );
}
