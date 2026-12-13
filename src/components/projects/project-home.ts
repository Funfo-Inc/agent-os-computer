import { INTRO_PAGE_PATH } from "@/lib/projects/intro-page";

import { assetDisplayName } from "./project-identity";
import { DB_TABLE_PATH_PREFIX, listProjectPages } from "./project-paths";
import type { DbTableRef, ProjectAssetItem, TreeEntry } from "./types";

export type ProjectHomeItem = {
  tab: "pages" | "tables" | "dashboards";
  path: string;
  title: string | null;
  updatedAt?: string;
};

function timestamp(value?: string): number {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : 0;
}

/** The home uses the same page and dashboard boundaries as their full listings. */
export function projectHomeContent(entries: TreeEntry[], tables: DbTableRef[], assets: ProjectAssetItem[]) {
  const pages = listProjectPages(entries);
  const indexed = new Set(pages.map(page => page.path));
  const widgets = assets.filter(asset => /\.html?$/i.test(asset.path) && !indexed.has(asset.path));
  const recent: ProjectHomeItem[] = [
    ...pages.filter((page) => page.path !== INTRO_PAGE_PATH).map((page): ProjectHomeItem => ({
      tab: "pages", path: page.path, title: page.title, updatedAt: page.updated_at ?? page.created_at,
    })),
    ...tables.map((table): ProjectHomeItem => ({
      tab: "tables", path: `${DB_TABLE_PATH_PREFIX}${table.id}`, title: table.title,
      updatedAt: table.updated_at ?? table.created_at,
    })),
    ...widgets.map((widget): ProjectHomeItem => ({
      tab: "dashboards", path: widget.path, title: assetDisplayName(widget.path),
      updatedAt: widget.updated_at ?? widget.created_at,
    })),
  ];
  recent.sort((a, b) => timestamp(b.updatedAt) - timestamp(a.updatedAt) || a.path.localeCompare(b.path));
  return { pages, widgets, recent: recent.slice(0, 10), hasIntro: pages.some((page) => page.path === INTRO_PAGE_PATH) };
}
