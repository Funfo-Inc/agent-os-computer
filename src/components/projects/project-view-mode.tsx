"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronDown, Database, LayoutGrid, List, Waypoints } from "lucide-react";

import { updateShellUrl, urlWithParams } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

export type ProjectViewMode = "grid" | "list";

/** The Pages surface adds the knowledge graph as a third way of looking at
 * the same content (`?view=graph`) — a view, not a destination of its own. */
export type PagesViewMode = ProjectViewMode | "graph";

/**
 * Grid-vs-list for the Pages and Tables overviews. This is view state, not
 * identity, so it rides in `?view=` (projects-ui.md §2.1 — the same convention
 * as the task board's `?view=board`). Grid is the default and stays out of the
 * URL; the Tables surface parks its SQL editor on the same param and Pages its
 * graph view, hence the raw value alongside the parsed mode.
 */
export function useProjectViewMode(): {
  mode: ProjectViewMode;
  raw: string | null;
  setView: (next: string | null) => void;
} {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const raw = searchParams?.get("view") ?? null;
  const setView = React.useCallback(
    (next: string | null) => {
      const params = new URLSearchParams(searchParams?.toString() ?? "");
      if (next) params.set("view", next);
      else params.delete("view");
      updateShellUrl(urlWithParams(pathname ?? "", params));
    },
    [pathname, searchParams],
  );
  return { mode: raw === "list" ? "list" : "grid", raw, setView };
}

type ViewMenuMode = PagesViewMode | "sql";

/** One compact view selector shared by Pages, Tables, Apps, and the graph. */
export function ViewModeMenu({
  mode,
  onChange,
  withGraph = false,
  withSql = false,
  className,
}: {
  mode: ViewMenuMode;
  onChange: (next: ViewMenuMode) => void;
  withGraph?: boolean;
  withSql?: boolean;
  className?: string;
}): React.ReactElement {
  const t = useT();
  const options: { value: ViewMenuMode; label: string; icon: typeof LayoutGrid }[] = [
    { value: "grid", label: t("Grid"), icon: LayoutGrid },
    { value: "list", label: t("List"), icon: List },
    ...(withGraph ? [{ value: "graph" as const, label: t("Graph"), icon: Waypoints }] : []),
    ...(withSql ? [{ value: "sql" as const, label: t("SQL"), icon: Database }] : []),
  ];
  const active = options.find((option) => option.value === mode) ?? options[0];
  const Icon = active.icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" size="sm" />}
        className={cn("shrink-0 gap-1.5", className)}
      >
        <Icon className="size-3.5" />
        <span>{active.label}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(value) => {
            const option = options.find((item) => item.value === value);
            if (option) onChange(option.value);
          }}
        >
          {options.map(({ value, label, icon: OptionIcon }) => (
            <DropdownMenuRadioItem key={value} value={value} closeOnClick>
              <OptionIcon className="size-4" />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
