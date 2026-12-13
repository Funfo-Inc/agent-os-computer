"use client";

import { ArrowRight, Loader2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { SITE_URL } from "@/lib/branding";
import { MAC_INSTALLER_PATH } from "@/lib/downloads/mac-release";
import { useLocale, useT } from "@/lib/i18n";
import {
  formatUpdateSize,
  localUpdatePrompt,
  updateNoteTitle,
  type LocalUpdatePrompt,
} from "@/lib/local/update-status";
import { cn } from "@/lib/utils";

import type { useLocalUpdate } from "./use-local-update";

/** Where the Mac app is downloaded from (`/api/downloads/mac`, served by the cloud). */
const APP_DOWNLOAD = `${SITE_URL}${MAC_INSTALLER_PATH}`;
/** A new version's notes are a few lines here; the rest is in Settings once it is installed. */
const NOTES_SHOWN = 4;

type Props = {
  state: ReturnType<typeof useLocalUpdate>;
  /** "Later": the rail's popover closes. Settings has nothing to close. */
  onLater?: () => void;
  className?: string;
};

/**
 * The one place an update is offered and installed, shown in the rail's
 * popover and in Settings → Overview. It says where the update stands and has
 * at most one thing to press.
 *
 * Installing restarts Agent OS, which ends every run in progress. When agents
 * are working the button says so, and the first press only asks.
 */
export function LocalUpdatePanel({ state, onLater, className }: Props) {
  const t = useT();
  const { locale } = useLocale();
  const { update, running, pending, error, install } = state;
  const prompt = localUpdatePrompt(update);
  // Set when a press was refused because agents were working.
  const [asked, setAsked] = React.useState(false);
  if (prompt === "none") return null;

  const version = update.latest?.version ?? update.last?.version ?? "";
  const notes = (update.latest?.notes ?? []).slice(0, NOTES_SHOWN);
  const busy = pending === "apply" || pending === "check";
  const blocked = running > 0;

  const press = async () => {
    const done = await install(asked || blocked);
    if (!done) setAsked(true);
  };

  const copy = panelCopy(prompt, {
    t,
    version,
    previous: update.last?.from ?? update.installed.version ?? "",
    size: formatUpdateSize(update.latest?.bytes ?? 0),
    rolledBack: update.last?.kind === "rolledBack",
  });

  return (
    <div className={cn("space-y-2.5", className)}>
      <div className="space-y-1">
        <p className="text-sm font-medium">{copy.title}</p>
        <p className="text-xs leading-5 text-muted-foreground">{copy.body}</p>
      </div>

      {prompt === "working" ? <Working update={update} /> : null}
      {prompt === "restarting" ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          {t("This page comes back by itself in about a minute.")}
        </p>
      ) : null}

      {(prompt === "ready" || prompt === "available") && notes.length > 0 ? (
        <div className="space-y-1">
          <p className="text-[11px] font-medium text-muted-foreground">{t("What's new")}</p>
          <ul className="space-y-1 text-xs leading-5">
            {notes.map((note) => (
              <li key={note.id} className="flex gap-1.5">
                <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/50" />
                <span>{updateNoteTitle(note, locale)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {prompt === "failed" && update.error ? (
        <details className="text-[11px] text-muted-foreground">
          <summary className="cursor-pointer">{t("Details")}</summary>
          <p className="mt-1 break-words font-mono leading-4">{update.error}</p>
        </details>
      ) : null}

      {(prompt === "ready" || prompt === "available" || prompt === "failed") && blocked ? (
        <p className="text-xs leading-5 text-amber-700 dark:text-amber-300">
          {t("{count} runs in progress", { count: running })}
          {". "}
          {t("Updating restarts Agent OS and ends every run in progress.")}
        </p>
      ) : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}

      {copy.action ? (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Button type="button" size="sm" disabled={busy} onClick={() => void press()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {blocked ? t("Update anyway") : copy.action}
          </Button>
          {onLater ? (
            <Button type="button" size="sm" variant="ghost" onClick={onLater}>
              {t("Later")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {prompt === "needs-app" ? (
        <Button size="sm" nativeButton={false} render={<a href={APP_DOWNLOAD} target="_blank" rel="noreferrer" />}>
          {t("Download the app")}
          <ArrowRight className="size-3.5" />
        </Button>
      ) : null}
    </div>
  );
}

function Working({ update }: { update: ReturnType<typeof useLocalUpdate>["update"] }) {
  const t = useT();
  const progress = update.phase === "downloading" ? update.progress : null;
  const fraction = progress && progress.total > 0 ? Math.min(1, progress.done / progress.total) : null;
  return (
    <div className="space-y-1.5">
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fraction == null ? undefined : Math.round(fraction * 100)}
      >
        <div
          className={cn("h-full rounded-full bg-primary transition-[width]", fraction == null && "w-1/3 animate-pulse")}
          style={fraction == null ? undefined : { width: `${Math.round(fraction * 100)}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {progress
          ? t("Downloading: {done} of {total}", {
              done: formatUpdateSize(progress.done),
              total: formatUpdateSize(progress.total),
            })
          : t("Unpacking…")}
      </p>
    </div>
  );
}

function panelCopy(
  prompt: LocalUpdatePrompt,
  values: {
    t: ReturnType<typeof useT>;
    version: string;
    previous: string;
    size: string;
    rolledBack: boolean;
  },
): { title: string; body: string; action: string | null } {
  const { t, version, previous, size, rolledBack } = values;
  switch (prompt) {
    case "ready":
      return {
        title: t("Agent OS {version} is ready", { version }),
        body: t("Restart to install it. It takes about a minute, and your chats, files and agents are kept."),
        action: t("Restart and update"),
      };
    case "available":
      return {
        title: t("Agent OS {version} is available", { version }),
        body: t("{size} to download. Agent OS restarts by itself once it is ready.", { size }),
        action: t("Download and update"),
      };
    case "working":
      return {
        title: t("Getting Agent OS {version} ready", { version }),
        body: t("Agent OS restarts by itself when it is ready."),
        action: null,
      };
    case "restarting":
      return {
        title: t("Restarting Agent OS…"),
        body: t("Your chats, files and agents are kept."),
        action: null,
      };
    case "failed":
      return {
        title: t("The update was not installed"),
        body: rolledBack
          ? t("Agent OS {version} did not start, so this Mac went back to {previous}. Nothing was lost.", {
              version,
              previous,
            })
          : t("Agent OS {version} could not be made ready.", { version }),
        action: t("Try again"),
      };
    case "needs-app":
      return {
        title: t("This update needs a newer Agent OS app"),
        body: t("Download the new app and open it. Your chats, files and agents stay where they are."),
        action: null,
      };
    default:
      return { title: "", body: "", action: null };
  }
}
