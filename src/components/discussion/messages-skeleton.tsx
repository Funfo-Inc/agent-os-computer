"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Keeps the same avatar and text alignment while discussion history loads. */
export function DiscussionMessagesSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-label={t("Loading…")} className="space-y-8 px-5 py-3">
      {["w-3/4", "w-1/2", "w-2/3"].map(width => (
        <div key={width} aria-hidden="true" className="flex gap-3">
          <Skeleton className="size-7 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-3 pt-1">
            <Skeleton className="h-3 w-20" />
            <div className="space-y-2.5">
              <Skeleton className="h-3 w-full" />
              <Skeleton className={cn("h-3", width)} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
