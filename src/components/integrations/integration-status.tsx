"use client";

import { CheckCircle2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type StatusTone = "success" | "info" | "warning" | "muted" | "default";

export function StatusBadge({ status }: { status: { label: string; tone: StatusTone } }) {
  const className =
    status.tone === "success"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : status.tone === "info"
        ? "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300"
        : status.tone === "warning"
          ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : status.tone === "muted"
            ? "bg-muted text-muted-foreground"
            : "";
  return (
    <Badge variant="outline" className={className}>
      {status.label}
    </Badge>
  );
}

/**
 * Status dot + label used by the integrations cards. Lighter weight than
 * `StatusBadge` — the dot reads as a status indicator without taking up
 * pill-sized real estate, so it fits next to a primary action button.
 */
export function StatusDot({
  tone,
  label,
}: {
  tone: StatusTone;
  label: string;
}) {
  const dot =
    tone === "success"
      ? "bg-emerald-500"
      : tone === "info"
        ? "bg-sky-500 animate-pulse"
        : tone === "warning"
          ? "bg-amber-500"
          : tone === "muted"
            ? "bg-muted-foreground/40"
            : "bg-foreground/40";
  const text =
    tone === "success"
      ? "text-emerald-700 dark:text-emerald-300"
      : tone === "info"
        ? "text-sky-700 dark:text-sky-300"
        : tone === "warning"
          ? "text-amber-700 dark:text-amber-300"
          : "text-muted-foreground";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[11px] font-medium",
        text,
      )}
    >
      <span className={cn("size-1.5 rounded-full", dot)} />
      {label}
    </span>
  );
}

export function StatusCard({
  title,
  value,
  hint,
  good,
}: {
  title: string;
  value: string;
  hint: string;
  good: boolean;
}) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] text-muted-foreground">{title}</div>
        {good ? <CheckCircle2 className="size-3.5 text-emerald-500" /> : null}
      </div>
      <div className="mt-1 text-sm font-semibold capitalize">{value}</div>
      <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}
