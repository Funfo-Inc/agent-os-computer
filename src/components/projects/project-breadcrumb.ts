"use client";

import * as React from "react";

import { updateShellUrl } from "@/components/shell/navigation";
import { useT } from "@/lib/i18n";

import { useDbTable, useProjectPage } from "./project-hooks";
import { assetDisplayName, isGeneratedTitle } from "./project-identity";
import { DB_TABLE_PATH_PREFIX, projectUrl, type ProjectTab } from "./project-paths";

/** One crumb after the project name: the tab, then the open page/table/etc. */
export type ProjectBreadcrumbCrumb = {
  label: string;
  onClick?: () => void;
};

/** Breadcrumb label per tab (dictionary keys — translated here via `t`).
 * Legacy tabs map to the surface that now hosts them, matching the
 * project shell's URL normalization. */
const TAB_LABELS: Record<ProjectTab, string> = {
  overview: "Overview",
  chats: "Chat",
  tasks: "Overview",
  discussion: "Discussion",
  pages: "Pages",
  tables: "Tables",
  dashboards: "Pages",
  settings: "Settings",
  graph: "Pages",
  members: "Settings",
  widgets: "Pages",
  apps: "Pages",
  assets: "Pages",
};

/**
 * The shell breadcrumb's crumbs after the project name: the open tab, then the
 * open page / table when there is one — so the Pages surface
 * reads プロジェクト > <project> > ページ > <page> instead of stopping at the
 * project. Overview contributes nothing (it's the project's landing surface,
 * so the project name itself is the leaf there), and neither does `tasks`, the
 * removed tab's URL, which the shell rewrites to the Overview.
 *
 * Every leaf lookup reuses the exact query key the open view fetches (page,
 * table), so the breadcrumb never costs a request the pane isn't already
 * making.
 */
export function useProjectBreadcrumbTrail(input: {
  workspaceSlug: string | null;
  projectId: string | null;
  tab: ProjectTab | null;
  path: string | null;
}): ProjectBreadcrumbCrumb[] {
  const t = useT();
  const { workspaceSlug, projectId, tab, path } = input;

  const pagePath = projectId && tab === "pages" && path ? path : null;
  const tableId =
    projectId && tab === "tables" && path?.startsWith(DB_TABLE_PATH_PREFIX)
      ? path.slice(DB_TABLE_PATH_PREFIX.length)
      : null;
  // The standalone dashboard/file viewer's leaf comes off the filename — already
  // in the URL, so unlike the other leaves it costs no lookup. `widgets`, `apps`
  // and `assets` are the tab's pre-rename URLs, kept until the shell's normalize
  // effect rewrites them.
  const assetPath =
    projectId && (tab === "dashboards" || tab === "widgets" || tab === "apps" || tab === "assets") && path ? path : null;

  const { page } = useProjectPage(projectId, pagePath);
  const { table } = useDbTable(projectId, tableId);

  return React.useMemo(() => {
    if (!projectId || !tab || tab === "overview" || tab === "tasks") return [];
    let leaf: string | null = null;
    if (pagePath) {
      leaf = page
        ? !page.title || isGeneratedTitle(page.title)
          ? t("Untitled")
          : page.title
        : "…";
    } else if (tableId) {
      leaf = table?.title ?? "…";
    } else if (assetPath) {
      // An app's name, the way its card and its caption say it — `.html` is
      // how the bundle stores the thing, not what the thing is called.
      leaf = assetDisplayName(assetPath);
    }
    const tabTarget: ProjectTab = tab === "graph" || assetPath ? "pages" : tab === "members" ? "settings" : tab;
    const crumbs: ProjectBreadcrumbCrumb[] = [
      {
        label: t(TAB_LABELS[tab]),
        // Clickable only when something deeper is open — otherwise it's the leaf.
        onClick: leaf
          ? () => updateShellUrl(projectUrl(workspaceSlug, projectId, tabTarget))
          : undefined,
      },
    ];
    if (leaf) crumbs.push({ label: leaf });
    return crumbs;
  }, [projectId, tab, pagePath, tableId, assetPath, page, table, workspaceSlug, t]);
}
