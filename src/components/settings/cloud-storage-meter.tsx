"use client";

import { InfoIcon } from "lucide-react";

import { formatDriveBytes } from "@/components/drive/drive-display";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useT } from "@/lib/i18n";
import type { CloudStorageSummary } from "@/lib/storage/cloud-usage-core";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  ["drive", "Drive files"],
  ["logBackups", "Log backups"],
  ["traces", "Archived traces"],
  ["other", "Other cloud files"],
] as const;

export function CloudStorageMeter({ capGb, usage, loading = false }: {
  capGb: number;
  usage: CloudStorageSummary | null;
  loading?: boolean;
}) {
  const t = useT();
  const used = usage?.usedBytes;
  const breakdown = usage?.breakdown;
  const percent = used == null || capGb <= 0 ? null : Math.round(used / (capGb * 1024 ** 3) * 100);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="font-medium">{t("Cloud storage")}</span>
        {loading ? <Skeleton className="h-4 w-40" /> : (
          <span className="tabular-nums text-muted-foreground">
            {used == null ? t("Usage unavailable") : t("{used} of {total} GB ({percent}%)", {
              used: formatDriveBytes(used), total: capGb, percent: percent ?? 0,
            })}
          </span>
        )}
      </div>
      {loading ? <Skeleton className="h-1.5 w-full rounded-full" /> : percent != null ? (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="meter"
          aria-label={t("Cloud storage")} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.min(100, percent)} aria-valuetext={`${formatDriveBytes(used ?? 0)} / ${capGb} GB`}>
          <div className={cn("h-full rounded-full", percent >= 80 ? "bg-rose-500" : percent >= 60 ? "bg-amber-500" : "agent-os-progress-fill")}
            style={{ width: `${Math.min(100, percent)}%` }} />
        </div>
      ) : null}
      {breakdown && (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 pt-1 text-xs sm:grid-cols-4">
          {/* Run logs are no longer backed up (agent computer 0.287.0): the row
              shows only while old backups are still there. */}
          {CATEGORIES.filter(([category]) => category !== "logBackups" || breakdown.logBackups > 0).map(([category, label]) => (
            <div key={category}>
              <dt className="flex items-center gap-1 text-muted-foreground">
                {t(label)}
                {category === "other" && (
                  <Tooltip>
                    <TooltipTrigger type="button" aria-label={t("Other cloud files")}
                      className="inline-flex shrink-0 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
                      <InfoIcon className="size-3" />
                    </TooltipTrigger>
                    <TooltipContent>
                      {t("Other cloud files include screenshots, image copies, channel media, snapshots, and temporary transfers.")}
                    </TooltipContent>
                  </Tooltip>
                )}
              </dt>
              <dd className="mt-1 font-medium tabular-nums">{formatDriveBytes(breakdown[category])}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="text-xs leading-5 text-muted-foreground">
        {t("Stored cloud files count until permanently deleted.")}
      </p>
    </div>
  );
}
