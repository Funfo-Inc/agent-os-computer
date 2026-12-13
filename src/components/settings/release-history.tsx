"use client";

import { History } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useLocale, useT } from "@/lib/i18n";
import { RELEASE_HISTORY_DAYS } from "@/lib/release-history-window";
import type { AgentOsRelease } from "@/lib/release-notes";

/**
 * Opens the product-wide history (web app and agent computer releases). It sits
 * apart from Update now on purpose: beside that button it read as "what this
 * update contains", which the Agent computer release notes disclosure shows.
 */
export function ReleaseHistoryButton() {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [open, setOpen] = React.useState(false);
  const [releases, setReleases] = React.useState<AgentOsRelease[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [retry, setRetry] = React.useState(0);
  React.useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError(null);
    void (async () => {
      try {
        const response = await apiFetch("/api/releases", { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Release notes could not be loaded. Please try again.");
        if (!controller.signal.aborted) setReleases(body.releases);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => controller.abort();
  }, [apiFetch, open, retry]);

  return <>
    <button type="button" onClick={() => setOpen(true)}
      className="flex w-fit cursor-pointer items-center gap-1.5 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
      <History className="size-3.5" />{t("Release history")}
    </button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("Agent OS release history")}</DialogTitle>
          <DialogDescription>{t("Fixes and improvements across Agent OS from the last {days} days. Web app changes arrive automatically; agent computer changes depend on the version installed.", { days: RELEASE_HISTORY_DAYS })}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto px-5 pb-5">
          {error && <div role="alert" className="mb-4 space-y-2 text-xs text-destructive">
            <p>{t(error)}</p>
            <Button type="button" variant="outline" size="xs" onClick={() => setRetry((value) => value + 1)}>{t("Retry")}</Button>
          </div>}
          {releases ? <ReleaseHistoryList releases={releases} /> : !error && <Skeleton className="h-40 w-full" />}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}

export function ReleaseHistoryList({ releases }: { releases: AgentOsRelease[] }) {
  const t = useT();
  const { locale } = useLocale();
  return <ol className="divide-y">
    {releases.map((entry) => {
      const copy = entry.copy[locale];
      return <li key={entry.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
          <span className="rounded-md border bg-muted/30 px-1.5 py-0.5">{t(entry.kind === "app" ? "Web app" : "Agent computer")}{entry.kind === "computer" ? ` · ${entry.version}` : ""}</span>
          <time dateTime={entry.date}>{new Date(`${entry.date}T00:00:00Z`).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })}</time>
        </div>
        <h3 className="text-sm font-medium">{copy.title}</h3>
        <ul className="list-disc space-y-1 pl-4 text-xs leading-5 text-muted-foreground">
          {copy.changes.map((change) => <li key={change}>{change}</li>)}
        </ul>
      </li>;
    })}
  </ol>;
}
