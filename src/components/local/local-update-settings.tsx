"use client";

import { Check, Loader2, RefreshCw } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { checkMacAppForUpdates } from "@/lib/mac-app";
import { localUpdatePrompt, type LocalUpdateStatus } from "@/lib/local/update-status";
import { cn } from "@/lib/utils";

import { LocalUpdatePanel } from "./local-update-panel";
import { useLocalUpdate } from "./use-local-update";

/**
 * The Mac app's updates in Settings → Overview, where the cloud has "Update
 * now" and automatic updates. Three pieces, placed by the card: one line that
 * says where things stand, the button that looks for a new version, and under
 * them the update itself (when there is one) and the one setting.
 *
 * A local edition with no Mac app around it (`local/up.sh`) has nothing that
 * could update it: all three draw nothing there.
 */
export function LocalUpdateLine() {
  const t = useT();
  const { update, pending } = useLocalUpdate();
  if (update.phase === "off") return null;
  const version = update.latest?.version ?? "";
  if (pending === "check" || update.phase === "checking") {
    return (
      <p className="flex items-center gap-1 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        {t("Checking…")}
      </p>
    );
  }
  if (update.phase === "idle") {
    return (
      <p className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
        <Check className="size-3.5" />
        {t("Up to date")}
      </p>
    );
  }
  return <p className="text-xs text-muted-foreground">{lineFor(update, version, t)}</p>;
}

function lineFor(update: LocalUpdateStatus, version: string, t: ReturnType<typeof useT>): string {
  switch (update.phase) {
    case "ready":
      return t("Version {version} is ready to install", { version });
    case "downloading":
      return t("Downloading version {version}…", { version });
    case "preparing":
      return t("Getting version {version} ready…", { version });
    case "applying":
      return t("Restarting Agent OS…");
    case "failed":
      // A failure that mends itself (this Mac was offline) is not news here either.
      return update.attention ? t("The update was not installed") : t("Update available");
    default:
      return t("Version {version} is available", { version });
  }
}

/**
 * Looks for both halves of a version: the release (the page's own check, its
 * answer in `LocalUpdateLine`) and, inside the Mac app, a newer app, which
 * comes in the app's own window when there is one.
 */
export function LocalUpdateCheckButton() {
  const t = useT();
  const { update, pending, check } = useLocalUpdate();
  if (update.phase === "off") return null;
  const looking = pending === "check" || update.phase === "checking";
  const busy = ["downloading", "preparing", "applying"].includes(update.phase);
  const lookForBoth = () => {
    checkMacAppForUpdates();
    void check();
  };
  return (
    <Button type="button" size="sm" variant="outline" disabled={looking || busy} onClick={lookForBoth}>
      <RefreshCw className={cn("size-3.5", looking && "animate-spin")} />
      {t("Check for updates")}
    </Button>
  );
}

export function LocalUpdateDetails() {
  const t = useT();
  const id = React.useId();
  const state = useLocalUpdate();
  const { update, pending, error, setAutomatic } = state;
  if (update.phase === "off") return null;
  const showPanel = localUpdatePrompt(update) !== "none";
  return (
    <div className="space-y-4">
      {showPanel ? <LocalUpdatePanel state={state} className="rounded-lg bg-muted/50 p-3.5" /> : null}
      {!showPanel && error ? <p role="alert" className="break-words text-xs text-destructive">{error}</p> : null}
      {!showPanel && update.error && update.phase !== "failed" ? (
        // "Check for updates" was pressed and the list could not be read.
        <p role="alert" className="break-words text-xs text-muted-foreground">{update.error}</p>
      ) : null}
      <div className="flex items-start justify-between gap-4 border-t pt-4">
        <div className="space-y-1">
          <p id={`${id}-label`} className="text-sm font-medium">{t("Download updates automatically")}</p>
          <p id={`${id}-description`} className="text-xs leading-5 text-muted-foreground">
            {t("New versions are downloaded while you work. Agent OS always asks before it restarts to install one.")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          {pending === "automatic" ? (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label={t("Saving…")} />
          ) : null}
          <button
            type="button"
            role="switch"
            aria-checked={update.automatic}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-description`}
            disabled={pending === "automatic"}
            onClick={() => void setAutomatic(!update.automatic)}
            className={cn(
              "flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50",
              update.automatic ? "agent-os-switch-checked" : "bg-muted-foreground/30",
            )}
          >
            <span
              className={cn(
                "size-4 rounded-full shadow-sm transition-transform",
                update.automatic ? "translate-x-4 bg-white" : "bg-background",
              )}
            />
          </button>
        </div>
      </div>
    </div>
  );
}
