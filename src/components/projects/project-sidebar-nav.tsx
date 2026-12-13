"use client";

import * as React from "react";
import { ArrowLeft, Settings2 } from "lucide-react";

import { isLocalEdition } from "@/lib/local-edition";
import {
  AgentIcon,
  OverviewIcon,
  PagesIcon,
  ProjectsIcon,
  TablesIcon,
} from "@/components/icons/emblems";
import { updateShellUrl } from "@/components/shell/navigation";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

import { ProjectIconTile, ProjectMark } from "./icon-swatches";
import { useProject, useProjects } from "./project-hooks";
import { projectUrl, type ProjectTab } from "./project-paths";
import type { ProjectSummary } from "./types";

/**
 * The Projects module panel — a two-level drill-in:
 *
 *  - **List level** (no project open): "All projects" plus the projects
 *    grouped into My Projects / Shared Projects (by who created them).
 *    Clicking a project enters it.
 *  - **Project level** (a project open): a back item, then the project's name
 *    row — clicking it lands on Overview, and its trailing gear opens the
 *    Settings surface (which also hosts the member roster) — followed by one
 *    flat item per content surface (Overview, Chat, Tasks, Dashboards, Pages,
 *    Tables). Administration lives
 *    behind the gear and the Graph is a view inside Pages, so the nav spends
 *    its rows purely on content destinations.
 *
 * The project shell renders no rail or tab strip of its own, so an open
 * project spends its width on content.
 */
export function ProjectsSidebarPanel({
  workspaceSlug,
  openProjectId,
  tab,
}: {
  workspaceSlug: string | null;
  openProjectId: string | null;
  tab: ProjectTab;
}): React.ReactElement {
  if (openProjectId) {
    return (
      <ProjectLevelNav workspaceSlug={workspaceSlug} projectId={openProjectId} tab={tab} />
    );
  }
  return <ProjectListNav workspaceSlug={workspaceSlug} />;
}

/** One project in the list, on one line: this list is for jumping, and it has
 * to hold a long one. Roles and team sizes are on the cards beside it. */
export function ProjectNavRow({
  project,
  onOpen,
}: {
  project: Pick<ProjectSummary, "id" | "name" | "icon" | "color">;
  onOpen: () => void;
}): React.ReactElement {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={project.name}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      <ProjectIconTile project={project} small />
      <span className="min-w-0 truncate">{project.name}</span>
    </button>
  );
}

function ProjectListNav({
  workspaceSlug,
}: {
  workspaceSlug: string | null;
}): React.ReactElement {
  const t = useT();
  const { projects, loading } = useProjects();
  const prefix = workspaceSlug ? `/${workspaceSlug}/projects` : "/projects";
  const visible = projects.filter((project) => !project.archived_at);
  // Stale caches may predate `is_mine`; default those rows to "mine" so the
  // list never renders an empty My group with everything under Shared.
  const mine = visible.filter((project) => project.is_mine !== false);
  const shared = visible.filter((project) => project.is_mine === false);

  const row = (project: ProjectSummary) => (
    <ProjectNavRow
      key={project.id}
      project={project}
      onOpen={() => updateShellUrl(projectUrl(workspaceSlug, project.id, "overview"))}
    />
  );

  const groupLabel = (label: string, count: number) => (
    <h3 className="flex items-center justify-between px-2 pb-1 pt-4 text-xs font-medium text-muted-foreground">
      {label}
      <span className="tabular-nums">{count}</span>
    </h3>
  );

  return (
    <div className="min-w-0 space-y-0.5 px-3 py-3 text-sm">
      <button
        type="button"
        onClick={() => updateShellUrl(`${prefix}/all`)}
        className="flex w-full items-center gap-2 rounded-md bg-sidebar-accent px-2 py-1.5 text-left text-sm font-medium"
      >
        <ProjectsIcon className="size-4 shrink-0 text-muted-foreground" />
        {t("All projects")}
      </button>

      {loading ? (
        Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="flex items-center gap-2 px-2 py-1">
            <Skeleton className="size-6 rounded-md" />
            <Skeleton className="h-4 w-28" />
          </div>
        ))
      ) : (
        <>
          {mine.length > 0 && (
            <div>
              {/* Every project is the person's own in a local edition. */}
              {isLocalEdition() ? null : groupLabel(t("My Projects"), mine.length)}
              {mine.map(row)}
            </div>
          )}
          {shared.length > 0 && (
            <div>
              {groupLabel(t("Shared Projects"), shared.length)}
              {shared.map(row)}
            </div>
          )}
        </>
      )}

    </div>
  );
}

function ProjectLevelNav({
  workspaceSlug,
  projectId,
  tab,
}: {
  workspaceSlug: string | null;
  projectId: string;
  tab: ProjectTab;
}): React.ReactElement {
  const t = useT();
  const { detail, loading, denied } = useProject(projectId);
  const prefix = workspaceSlug ? `/${workspaceSlug}/projects` : "/projects";

  const go = React.useCallback(
    (nextTab: ProjectTab, nextPath?: string) => {
      updateShellUrl(projectUrl(workspaceSlug, projectId, nextTab, nextPath));
    },
    [workspaceSlug, projectId],
  );

  // Not a member: the panel offers the way out and nothing else. The name row
  // would leak the Project's name and icon, and every section row below links
  // into a surface that answers 403 (the topic list fetches one on render).
  if (denied) {
    return (
      <div className="min-w-0 px-3 py-3 text-sm">
        <button
          type="button"
          onClick={() => updateShellUrl(`${prefix}/all`)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <ArrowLeft className="size-4 shrink-0" />
          {t("All projects")}
        </button>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-3 px-3 py-3 text-sm">
      <button
        type="button"
        onClick={() => updateShellUrl(`${prefix}/all`)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        <ArrowLeft className="size-4 shrink-0" />
        {t("All projects")}
      </button>

      {/* The name row is the project's front door: clicking it lands on
          Overview, and the trailing gear opens Settings (identity + members —
          every member can look; the page gates editing by role). Neither
          spends a nav row below. */}
      <div className="group/name flex items-center gap-1 pl-2 pr-1">
        <button
          type="button"
          onClick={() => go("overview")}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-muted/40">
            <ProjectMark icon={detail?.project.icon} color={detail?.project.color} className="text-sm" />
          </span>
          {loading ? (
            <Skeleton className="h-4 w-28" />
          ) : (
            <span className="min-w-0 truncate font-medium">{detail?.project.name ?? t("Project")}</span>
          )}
          {detail?.project.archived_at && (
            <Badge variant="outline" className="shrink-0">
              {t("Archived")}
            </Badge>
          )}
        </button>
        <button
          type="button"
          onClick={() => go("settings")}
          aria-label={t("Project settings")}
          title={t("Project settings")}
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground",
            "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
            (tab === "settings" || tab === "members") &&
              "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
        >
          <Settings2 className="size-4" />
        </button>
      </div>

      <ProjectSections tab={tab} go={go} />
    </div>
  );
}

/**
 * The project's content surfaces in navigation order — one row each in the
 * module panel below, one tab each in the phone header
 * (project-phone-header.tsx), so the two never disagree about what a project
 * holds. `matches` folds the legacy tabs that render inside a surface into it
 * (`graph` is a Pages view, `widgets`, `apps` and `assets` the Dashboards tab's old URLs).
 */
export const PROJECT_SURFACES: readonly {
  tab: ProjectTab;
  /** Dictionary key — rendered through `t()`. */
  label: string;
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  matches: (tab: ProjectTab | null) => boolean;
}[] = [
  // Overview leads — it's the project's home. `tasks` is the removed Tasks
  // tab's URL, which lands here.
  { tab: "overview", label: "Overview", icon: OverviewIcon, matches: (tab) => tab === "overview" || tab === "tasks" },
  { tab: "chats", label: "Chat", icon: AgentIcon, matches: tab => tab === "chats" },
  { tab: "pages", label: "Pages", icon: PagesIcon, matches: (tab) => tab === "pages" || tab === "graph" || tab === "dashboards" || tab === "widgets" || tab === "apps" || tab === "assets" },
  { tab: "tables", label: "Tables", icon: TablesIcon, matches: (tab) => tab === "tables" },
];

/** A project's content navigation: one row per surface (Overview, Chat,
 * Dashboards, Pages, Tables). The rows only navigate — each surface owns its own
 * create action, so the panel never duplicates one. Settings rides the gear
 * on the name row, and the Graph is the Pages surface's third view mode
 * rather than a destination. Discussion is no longer a destination: each
 * artifact carries its own channel, and the project channel lives on the
 * Overview (docs/plans/artifact-discussion.md, phase 3) — the legacy
 * `/discussion` URLs still render for old links and notifications. */
function ProjectSections({
  tab,
  go,
}: {
  tab: ProjectTab | null;
  go: (nextTab: ProjectTab, nextPath?: string) => void;
}): React.ReactElement {
  const t = useT();

  // One flat row per surface. The row stays highlighted while anything inside
  // that surface is open, since the panel is the only thing saying where you
  // are.
  const navItem = (
    key: ProjectTab,
    label: string,
    Icon: React.ComponentType<React.SVGProps<SVGSVGElement>>,
    activeOverride?: boolean,
  ) => {
    const active = activeOverride ?? tab === key;
    return (
      <button
        key={key}
        type="button"
        onClick={() => go(key)}
        className={cn(
          "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
          "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          active && "bg-sidebar-accent font-medium",
        )}
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        {label}
      </button>
    );
  };

  return (
    <div className="space-y-0.5 py-1">
      {PROJECT_SURFACES.map((surface) =>
        navItem(surface.tab, t(surface.label), surface.icon, surface.matches(tab)),
      )}
    </div>
  );
}
