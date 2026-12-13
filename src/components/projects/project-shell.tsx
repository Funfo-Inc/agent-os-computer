"use client";

import * as React from "react";

import { tasksCanonicalPath, updateShellUrl } from "@/components/shell/navigation";
import { ScrollArea } from "@/components/ui/scroll-area";

import { ProjectChats } from "./project-chats";
import { ProjectAccessDeniedPane } from "./load-error";
import { DiscussionPanelLayout } from "./discussion-panel-layout";
import { ProjectAssetViewer } from "./project-asset-viewer";
import { isHtmlPagePath } from "@/lib/projects/artifact-anchors";
import { ProjectGraphView } from "./project-graph-view";
import { useProject } from "./project-hooks";
import { ProjectDbTableView } from "./project-db-table-view";
import { ProjectOverviewView } from "./project-overview-view";
import { ProjectPageEditor } from "./project-page-editor";
import { ProjectPagesOverview } from "./project-pages-overview";
import { ProjectPhoneHeader } from "./project-phone-header";
import { ProjectSettingsView } from "./project-settings-view";
import { ProjectTableCreateDialog } from "./project-table-create-dialog";
import { ProjectTablesOverview } from "./project-tables-overview";
import { useProjectCreationDock } from "./use-project-creation-dock";
import { useProjectViewMode, ViewModeMenu } from "./project-view-mode";
import {
  DB_TABLE_PATH_PREFIX,
  projectSearchHitUrl,
  projectUrl,
  type ProjectTab,
} from "./project-paths";

// Re-exported so the many existing importers of the shell keep working.
export { projectUrl, projectSearchHitUrl, type ProjectTab };

export function ProjectShell({
  projectId,
  tab,
  path,
  workspaceSlug,
}: {
  projectId: string;
  tab: ProjectTab;
  path: string | null;
  workspaceSlug: string | null;
}): React.ReactElement {
  const { detail, denied } = useProject(projectId);
  const [newTableOpen, setNewTableOpen] = React.useState(false);
  const { raw: viewRaw, setView } = useProjectViewMode();

  const creationKind = path ? null
    : tab === "pages" || tab === "graph" ? "pages"
    : tab === "tables" ? "tables"
    : tab === "dashboards" || tab === "widgets" || tab === "apps" || tab === "assets" ? "pages" : null;
  const { entry: creationEntry, dock: creationDock } = useProjectCreationDock({
    projectId,
    projectName: detail?.project.name ?? projectId,
    kind: creationKind,
    enabled: Boolean(detail && !denied),
  });

  const go = React.useCallback(
    (nextTab: ProjectTab, nextPath?: string) => {
      updateShellUrl(projectUrl(workspaceSlug, projectId, nextTab, nextPath));
    },
    [workspaceSlug, projectId],
  );

  // Legacy URLs from when Graph, Members, Discussion and Tasks were nav items
  // of their own: normalize (history-replace) to where those surfaces live
  // now. The render below already shows the destination, so the swap is
  // invisible.
  React.useEffect(() => {
    if (tab === "tasks") {
      // A Project had a Tasks tab until tasks stopped belonging to a Project
      // (docs/tasks.md). An old link to one task opens that task where every
      // task lives; the bare tab lands on the Overview.
      updateShellUrl(
        path
          ? `${tasksCanonicalPath(workspaceSlug)}/${encodeURIComponent(path)}`
          : projectUrl(workspaceSlug, projectId, "overview"),
        "replace",
      );
    } else if (tab === "discussion") {
      // The topics view is gone; the project channel lives in the Overview's
      // dock, which `?discussion=1` opens on arrival (old notification links
      // and bookmarks land here).
      updateShellUrl(`${projectUrl(workspaceSlug, projectId, "overview")}?discussion=1`, "replace");
    } else if (tab === "graph") {
      updateShellUrl(`${projectUrl(workspaceSlug, projectId, "pages")}?view=graph`, "replace");
    } else if (tab === "members") {
      updateShellUrl(projectUrl(workspaceSlug, projectId, "settings"), "replace");
    } else if (!path && ["dashboards", "widgets", "apps", "assets"].includes(tab)) {
      updateShellUrl(projectUrl(workspaceSlug, projectId, "pages"), "replace");
    } else if (tab === "widgets" || tab === "apps" || tab === "assets") {
      // The Dashboards tab's three pre-rename URLs — same surface, path carries over.
      updateShellUrl(projectUrl(workspaceSlug, projectId, "dashboards", path ?? undefined), "replace");
    }
  }, [tab, path, workspaceSlug, projectId]);

  // The Graph is the Pages surface's third view (`?view=graph`), not a tab —
  // rendered here rather than inside the pages overview because the canvas
  // needs the full pane with no ScrollArea around it.
  const graphOpen = (tab === "pages" && !path && viewRaw === "graph") || tab === "graph";

  // Graph nodes carry index paths (bundle pages or `~` table docs) — the same
  // shape as search hits, so they open through the same URL mapping.
  const openNode = React.useCallback(
    (nodePath: string) =>
      updateShellUrl(projectSearchHitUrl(workspaceSlug, projectId, nodePath)),
    [workspaceSlug, projectId],
  );

  // A Project the caller isn't a member of stops here. Every content pane below
  // would 403 on its own, but rendering the shell around them still shows the
  // tabs and the create actions — a project-shaped surface for a Project that
  // isn't theirs. One closed door instead.
  if (denied) {
    return (
      <ProjectAccessDeniedPane
        onBack={() =>
          updateShellUrl(workspaceSlug ? `/${workspaceSlug}/projects/all` : "/projects/all")
        }
      />
    );
  }

  // No chrome of its own on a desktop: the name lives in the shell breadcrumb,
  // navigation and settings in the module sidebar (project-sidebar-nav.tsx),
  // and the project search in the top bar — content starts immediately. A
  // phone has none of those three (the sidebar is a drawer, the crumb row is
  // collapsed, the search is hidden), so it gets the one header below.
  return (
    <div className="flex h-full flex-col">
      {detail?.can_write && (
        <ProjectTableCreateDialog
          projectId={projectId}
          open={newTableOpen}
          onOpenChange={setNewTableOpen}
          onCreated={(table) => go("tables", `${DB_TABLE_PATH_PREFIX}${table.id}`)}
        />
      )}

      {/* Phones only (`md:hidden` inside): where the project says what it is
          and offers its surfaces, since the drawer and the collapsed crumb
          row say neither. */}
      <ProjectPhoneHeader
        name={detail?.project.name ?? null}
        icon={detail?.project.icon}
        color={detail?.project.color}
        archived={Boolean(detail?.project.archived_at)}
        tab={tab}
        onBack={() =>
          updateShellUrl(workspaceSlug ? `/${workspaceSlug}/projects/all` : "/projects/all")
        }
        onGo={go}
      />

      {/* Body: main pane only — on a desktop the project navigation
          (Overview/Chat/Pages/Tables plus the settings gear) lives in
          the workspace module sidebar (project-sidebar-nav.tsx), so an open
          project spends its width on content, not a third rail. */}
      <DiscussionPanelLayout key={JSON.stringify([projectId, tab, path])}>
        <main className="min-w-0 flex-1">
          {tab === "chats" ? <ProjectChats projectId={projectId} /> : graphOpen ? (
            // The canvas manages its own zoom/pan — a ScrollArea around it would
            // trap wheel-zoom and break sizing.
            <div className="flex h-full min-h-0 flex-col">
            <div className="max-h-[45%] shrink-0 overflow-y-auto">{creationEntry}</div>
            <div className="min-h-0 flex-1"><ProjectGraphView
              projectId={projectId}
              projectName={detail?.project.name ?? ""}
              onOpenNode={openNode}
              canManage={detail?.can_manage ?? false}
              viewToggle={
                <>
                  <ViewModeMenu
                    withGraph
                    mode="graph"
                    onChange={(next) => {
                      if (next !== "graph") setView(next === "grid" ? null : next);
                    }}
                  />
                </>
              }
            />
            </div></div>
          ) : (tab === "dashboards" || tab === "widgets" || tab === "apps" || tab === "assets") && path ? (
            // The standalone dashboard/file view: the sandboxed frame fills the pane
            // (it scrolls internally), fed over the same data bridge as a
            // page embed — see project-asset-viewer.tsx for the two
            // subscription lanes.
            <ProjectAssetViewer projectId={projectId} path={path} />
          ) : tab === "pages" && path && isHtmlPagePath(path) ? (
            <ProjectPageEditor projectId={projectId} path={path} canWrite={detail?.can_write ?? false}
              canManage={detail?.can_manage ?? false} onNavigate={next => go("pages", next)} onDeleted={() => go("pages")} />
          ) : tab === "tables" && path?.startsWith(DB_TABLE_PATH_PREFIX) ? (
            // The table view fills the viewport height (the grid scrolls
            // internally, Supabase-style) — a page-level ScrollArea would
            // defeat that by letting the pane grow instead.
            <ProjectDbTableView
              projectId={projectId}
              tableId={path.slice(DB_TABLE_PATH_PREFIX.length)}
              canWrite={detail?.can_write ?? false}
              onDeleted={() => go("tables")}
            />
          ) : (
          <ScrollArea className="h-full">
            {creationEntry}
            {tab === "overview" || tab === "discussion" || tab === "tasks" ? (
              // Project home links into each content surface; the intro
              // remains available as a regular Page.
              // `discussion` and `tasks` render it too while the effect above
              // rewrites the legacy URL.
              <ProjectOverviewView
                projectId={projectId}
                canWrite={detail?.can_write ?? false}
              />
            ) : tab === "settings" || tab === "members" ? (
              // `members` is the legacy URL for what is now a Settings
              // section; the effect above rewrites it while this renders the
              // same destination.
              <ProjectSettingsView
                project={detail?.project ?? null}
                canManage={detail?.can_manage ?? false}
              />
            ) : tab === "tables" ? (
              <ProjectTablesOverview
                projectId={projectId}
                canWrite={detail?.can_write ?? false}
                onOpenTable={(tableId) => go("tables", `${DB_TABLE_PATH_PREFIX}${tableId}`)}
                onNewTable={() => setNewTableOpen(true)}
                agentAction={null}
              />
            ) : path ? (
              <ProjectPageEditor
                projectId={projectId}
                path={path}
                canWrite={detail?.can_write ?? false}
                canManage={detail?.can_manage ?? false}
                onNavigate={(nextPath) => go("pages", nextPath)}
                onDeleted={() => go("pages")}
              />
            ) : (
              <ProjectPagesOverview
                projectId={projectId}
                canWrite={detail?.can_write ?? false}
                onOpenPage={(nextPath, asset) => go(asset ? "dashboards" : "pages", nextPath)}
              />
            )}
          </ScrollArea>
          )}
        </main>
        {creationDock}
      </DiscussionPanelLayout>
    </div>
  );
}
