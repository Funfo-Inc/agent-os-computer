"use client";

import { ChevronLeft, Settings2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { ProjectMark } from "./icon-swatches";
import type { ProjectTab } from "./project-paths";
import { PROJECT_SURFACES } from "./project-sidebar-nav";

/**
 * The project's chrome on a phone (`md:hidden`).
 *
 * On a desktop an open project needs none of its own: its name and the way
 * between its surfaces live in the module sidebar, and the crumb row names
 * where you are. On a phone the sidebar is a drawer and the crumb row steps
 * aside (docs/ui-mobile.md), which left an open project with no name on
 * screen and no way from Pages to Tables short of opening the drawer. This
 * header is that missing navigation: a way back to the project list, the name
 * (which lands on Overview), the settings gear, and one scrolling strip of
 * tabs — the strip HQ's Organization view wears, so it reads the same.
 *
 * Tapping the active tab leaves whatever leaf is open — a page, a table, an
 * app, a ticket — for that surface's list, which is also the way back the
 * collapsed crumb used to offer.
 */
export function ProjectPhoneHeader({
  name,
  icon,
  color,
  archived,
  tab,
  onBack,
  onGo,
}: {
  /** `null` while the project is still loading. */
  name: string | null;
  icon: string | null | undefined;
  color: string | null | undefined;
  archived: boolean;
  tab: ProjectTab;
  onBack: () => void;
  onGo: (tab: ProjectTab) => void;
}): React.ReactElement {
  const t = useT();
  const settingsActive = tab === "settings" || tab === "members";
  return (
    <div className="shrink-0 border-b bg-background md:hidden">
      <div className="flex h-11 items-center gap-1 pl-1 pr-1.5">
        <button
          type="button"
          onClick={onBack}
          aria-label={t("All projects")}
          title={t("All projects")}
          className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="size-5" />
        </button>
        <button
          type="button"
          onClick={() => onGo("overview")}
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-muted/40">
            <ProjectMark icon={icon} color={color} className="text-sm" />
          </span>
          {name === null ? (
            <Skeleton className="h-4 w-28" />
          ) : (
            <span className="min-w-0 truncate text-sm font-semibold">{name}</span>
          )}
          {archived && (
            <Badge variant="outline" className="shrink-0">
              {t("Archived")}
            </Badge>
          )}
        </button>
        <button
          type="button"
          onClick={() => onGo("settings")}
          aria-label={t("Project settings")}
          title={t("Project settings")}
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground",
            settingsActive && "bg-muted text-foreground",
          )}
        >
          <Settings2 className="size-4" />
        </button>
      </div>
      {/* The strip scrolls sideways rather than wrapping: a wrapped tab row
          grows the header and takes the page down with it, and CJK labels
          would otherwise break mid-word (docs/ui-mobile.md). */}
      <div className="flex gap-1 overflow-x-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {PROJECT_SURFACES.map((surface) => {
          const active = surface.matches(tab);
          return (
            <button
              key={surface.tab}
              type="button"
              onClick={() => onGo(surface.tab)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex h-10 shrink-0 items-center border-b-2 px-2.5 text-xs font-medium whitespace-nowrap transition-colors",
                active
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground",
              )}
            >
              {t(surface.label)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
