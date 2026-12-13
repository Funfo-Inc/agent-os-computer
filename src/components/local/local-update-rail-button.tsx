"use client";

import { CircleArrowUp, CircleCheck, Loader2, TriangleAlert } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SidebarFooter, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useT } from "@/lib/i18n";
import { localUpdatePrompt } from "@/lib/local/update-status";
import { cn } from "@/lib/utils";

import { LocalUpdatePanel } from "./local-update-panel";
import { useLocalUpdate, useReloadAfterUpdate } from "./use-local-update";

/** The build whose "Agent OS is now…" note the person has seen. Per browser. */
const SEEN_KEY = "agent-os:update-seen";
/** After a day the news is old: the note is not shown to someone who was away. */
const NEWS_MS = 24 * 60 * 60_000;

function readSeen(): number | null {
  try {
    const value = Number(window.localStorage.getItem(SEEN_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * The Mac app's update, at the foot of the icon rail: there when a new version
 * is one press away (or needs the person for another reason), and for a day
 * after an update to say it worked. Nothing is drawn the rest of the time, and
 * nothing at all outside the Mac app.
 *
 * The rail, and not a banner or a card in a page: an update belongs to the
 * whole app, the rail is on every screen, and it stays out of the way of what
 * the person is reading.
 */
export function LocalUpdateRailButton({ onOpenSettings }: { onOpenSettings: () => void }) {
  const t = useT();
  const state = useLocalUpdate();
  const { update } = state;
  const prompt = localUpdatePrompt(update);
  const [open, setOpen] = React.useState(false);
  const [seen, setSeen] = React.useState<number | null>(null);
  React.useEffect(() => setSeen(readSeen()), []);
  useReloadAfterUpdate(update.phase === "applying");

  const last = update.last;
  const justUpdated =
    prompt === "none" &&
    last?.kind === "updated" &&
    seen !== last.build &&
    Date.now() - Date.parse(last.at) < NEWS_MS;

  if (!state.enabled || (prompt === "none" && !justUpdated)) return null;

  const markSeen = () => {
    if (!last) return;
    setSeen(last.build);
    try {
      window.localStorage.setItem(SEEN_KEY, String(last.build));
    } catch {
      // The note shows again next time. Nothing else depends on it.
    }
  };

  const failed = prompt === "failed";
  const spinning = prompt === "working" || prompt === "restarting";
  const label = justUpdated
    ? t("Agent OS was updated")
    : failed
      ? t("The update was not installed")
      : t("Update Agent OS");
  const Icon = justUpdated ? CircleCheck : failed ? TriangleAlert : spinning ? Loader2 : CircleArrowUp;

  return (
    <SidebarFooter className="px-1.5 pb-2.5 pt-0 md:px-0 [grid-area:update]">
      <SidebarMenu>
        <SidebarMenuItem>
          <Popover
            open={open}
            onOpenChange={(next) => {
              setOpen(next);
              // Read once: closing the note is having seen it.
              if (!next && justUpdated) markSeen();
            }}
          >
            <PopoverTrigger
              render={
                // The same button as the module icons above it, so hover, focus
                // and the collapsed rail behave as they do. No tooltip: the
                // popover is what a press opens, and a tooltip sat on top of it.
                <SidebarMenuButton
                  aria-label={label}
                  className={cn(
                    "relative justify-center px-2.5 md:px-2",
                    justUpdated
                      ? "text-emerald-600 hover:text-emerald-700 dark:text-emerald-400"
                      : failed
                        ? "text-amber-600 hover:bg-amber-500/10 hover:text-amber-700 dark:text-amber-400"
                        : "text-sky-600 hover:bg-sky-500/10 hover:text-sky-700 dark:text-sky-400",
                  )}
                >
                  <Icon className={cn("size-4", spinning && "animate-spin")} />
                  {!justUpdated && !spinning ? (
                    <span
                      aria-hidden
                      className={cn(
                        "absolute right-1.5 top-1.5 flex size-2 rounded-full ring-2 ring-sidebar group-data-[collapsible=icon]:right-1 group-data-[collapsible=icon]:top-1",
                        failed ? "bg-amber-500" : "bg-sky-500",
                      )}
                    />
                  ) : null}
                </SidebarMenuButton>
              }
            />
            <PopoverContent side="right" align="end" className="w-80 p-3.5">
              {justUpdated && last ? (
                <div className="space-y-2.5">
                  <div className="space-y-1">
                    <p className="text-sm font-medium">{t("Agent OS is now {version}", { version: last.version })}</p>
                    <p className="text-xs leading-5 text-muted-foreground">
                      {t("Your chats, files and agents are where you left them.")}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      markSeen();
                      setOpen(false);
                      onOpenSettings();
                    }}
                  >
                    {t("See what's new")}
                  </Button>
                </div>
              ) : (
                <LocalUpdatePanel state={state} onLater={() => setOpen(false)} />
              )}
            </PopoverContent>
          </Popover>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter>
  );
}
