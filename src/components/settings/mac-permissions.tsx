"use client";

import * as React from "react";
import { Bell, Mic, ShieldCheck, Volume2 } from "lucide-react";

import { MeetingPromptSetting } from "@/components/chat/meeting-recorder/mac-meeting-prompts";
import { macMeetingPromptsAvailable } from "@/lib/meeting-recorder/mac-prompts";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import {
  MAC_PERMISSIONS_EVENT,
  askMacPermissions,
  macPermissionsAvailable,
  readMacPermissions,
  type MacPermission,
  type MacPermissionState,
  type MacPermissions,
} from "@/lib/mac-app";
import { cn } from "@/lib/utils";

const ROWS = [
  {
    what: "microphone",
    icon: Mic,
    title: "Microphone",
    use: "Record meetings, dictate messages, and make voice calls.",
  },
  {
    what: "systemAudio",
    icon: Volume2,
    title: "This Mac's sound",
    use: "Capture audio from browsers, Zoom, and Teams.",
  },
  {
    what: "notifications",
    icon: Bell,
    title: "Notifications",
    use: "Show new Inbox notifications and the unread count on the Dock.",
  },
] satisfies { what: MacPermission; icon: typeof Mic; title: string; use: string }[];

const STATE_COPY: Record<MacPermissionState, string> = {
  allowed: "Allowed",
  refused: "Not allowed",
  unasked: "Not asked yet",
  unknown: "Unknown",
};

/**
 * Settings → Overview in the Mac app: what macOS lets Agent OS use, with a way
 * to be asked and a way to the list where the answer is changed.
 *
 * macOS keeps these answers, not the app: the card shows what the window reads
 * (`MAC_PERMISSIONS_EVENT`) and never a state of its own. "Allow" has macOS put
 * its question, which it does once; after a refusal only System Settings
 * changes the answer, so the button opens the list. The window tells the page
 * again whenever the app comes back to the front, which is how a change made
 * in System Settings shows up here.
 *
 * Nothing is drawn outside the Mac app, or in one from before it could say.
 */
export function MacPermissionsCard() {
  const t = useT();
  const id = React.useId();
  const [permissions, setPermissions] = React.useState<MacPermissions | null>(null);

  React.useEffect(() => {
    if (!macPermissionsAvailable()) return;
    const onSaid = (event: Event) => {
      const said = readMacPermissions((event as CustomEvent<unknown>).detail);
      if (said) setPermissions(said);
    };
    window.addEventListener(MAC_PERMISSIONS_EVENT, onSaid);
    askMacPermissions({ do: "read" });
    return () => window.removeEventListener(MAC_PERMISSIONS_EVENT, onSaid);
  }, []);

  if (!permissions) return null;

  return (
    <section className="@container overflow-hidden rounded-xl border bg-card" aria-labelledby={`${id}-title`}>
      <div className="px-4 pt-4 pb-1 sm:px-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h2 id={`${id}-title`} className="text-sm font-medium">{t("Permissions on this Mac")}</h2>
        </div>
        <p className="mt-1 pl-6 text-xs leading-5 text-muted-foreground">
          {t("You can change these permissions in System Settings.")}
        </p>
      </div>
      <ul className="mx-4 divide-y sm:mx-5">
        {ROWS.map(({ what, icon: Icon, title, use }) => {
          const state = permissions[what];
          // An app from before notifications says nothing of them.
          if (!state) return null;
          return (
            <li key={what} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 py-3 @lg:grid-cols-[auto_minmax(0,1fr)_auto]">
              <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              <div>
                <div className="text-sm font-medium">{t(title)}</div>
                <p className="text-xs leading-5 text-muted-foreground">{t(use)}</p>
              </div>
              <div className="col-start-2 flex flex-wrap items-center gap-2 @lg:col-start-3 @lg:justify-end">
                <span className={cn(
                  "inline-flex items-center gap-1.5 whitespace-nowrap text-xs",
                  state === "allowed" && "text-emerald-700 dark:text-emerald-400",
                  state === "refused" && "text-amber-800 dark:text-amber-300",
                  (state === "unasked" || state === "unknown") && "text-muted-foreground",
                )}>
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-current opacity-70" />
                  {t(STATE_COPY[state])}
                </span>
                {state === "unasked" ? (
                  <Button type="button" size="xs" variant="outline" onClick={() => askMacPermissions({ do: "ask", what })}>
                    {t("Allow")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="xs"
                    variant={state === "allowed" ? "ghost" : "outline"}
                    className={cn(state === "allowed" && "text-muted-foreground")}
                    onClick={() => askMacPermissions({ do: "open", what })}
                  >
                    {t("Open System Settings")}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {macMeetingPromptsAvailable() && <MeetingPromptSetting />}
    </section>
  );
}
