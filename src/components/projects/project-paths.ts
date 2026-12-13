// Shell-path helpers for project content. Pure functions over the runtime's
// tree response — shared by the Pages overview, the shell's URL mapping, and
// the module sidebar.

import { isHtmlPagePath } from "@/lib/projects/artifact-anchors";
import { parsePageFormat, type FixedPageFormat } from "./page-format";
import { isGeneratedTitle } from "./project-identity";
import type { ContentAuthorship, TreeEntry } from "./types";

/** Shell-path marker for a database Table — `~` can't appear in a bundle
 * file path (slugify strips it), so `~<id>` never collides with a page path. */
export const DB_TABLE_PATH_PREFIX = "~";

export type ProjectTab =
  | "chats"
  | "overview"
  | "pages"
  | "tables"
  | "dashboards"
  | "settings"
  // Legacy surfaces — still parsed so old links resolve, but the shell
  // normalizes them away: `graph` → Pages' `?view=graph`, `members` →
  // Settings, `widgets`, `apps` and `assets` → Dashboards (the tab's three
  // pre-rename URLs),
  // `discussion` → Overview with the project channel's dock open (the topics
  // view is gone), `tasks` → the task at /hq/tasks/<id> or the Overview (a
  // task no longer belongs to a Project).
  | "tasks"
  | "graph"
  | "members"
  | "widgets"
  | "apps"
  | "assets"
  | "discussion";

function encodeOkf(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/** Shell URL for a project surface. The Tables tab is the database surface
 * (projects-ui.md §3.2): the bare tab shows the table list, `/tables/~<id>`
 * opens a table's grid (any other `/tables/<x>` path falls back to the list).
 *
 * Lives in this pure module rather than next to the shell components: the chat
 * workspace tree links to Projects too, and importing it from `project-shell`
 * would drag the whole Projects module (graph, editors) into the
 * chat bundle. */
export function projectUrl(
  workspaceSlug: string | null,
  projectId: string,
  tab: ProjectTab,
  path?: string,
): string {
  const base = workspaceSlug ? `/${workspaceSlug}/projects/${projectId}` : `/projects/${projectId}`;
  return path ? `${base}/${tab}/${encodeOkf(path)}` : `${base}/${tab}`;
}

/** Raw bytes of a Project asset, before viewer-specific scripts are added. */
export function projectAssetApiPath(projectId: string, path: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/assets/${encodeOkf(path)}`;
}

/** Shell URL for the standalone dashboard/file viewer — the Dashboards tab with a
 * bundle path open (`/dashboards/<path>`), which renders the file through the same
 * sandboxed frame + data bridge as a page's `html:` embed. `tables` carries
 * the embed's `?table=` subscriptions so "open in new tab" keeps its live
 * data; without them the viewer feeds the project's own Tables. */
export function projectAssetViewerUrl(
  workspaceSlug: string | null,
  projectId: string,
  assetPath: string,
  tables: string[] = [],
): string {
  const base = projectUrl(workspaceSlug, projectId, "dashboards", assetPath);
  if (tables.length === 0) return base;
  const params = new URLSearchParams();
  for (const id of tables) params.append("table", id);
  return `${base}?${params.toString()}`;
}

/** Shell URL for a project-search hit. Hits under `~` are database Table docs
 * (`~<tableId>[/<rowId>]`) — preserve a row target when opening its table.
 * HTML dashboards open in the dashboard viewer; other bundle documents open as pages. Used by the top-bar contextual search and by the
 * workspace tree's link out of a mounted Project bundle. */
export function projectSearchHitUrl(
  workspaceSlug: string | null,
  projectId: string,
  hitPath: string,
  query?: string,
): string {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("find", query.trim());
  let url: string;
  if (hitPath.startsWith(DB_TABLE_PATH_PREFIX)) {
    const [tableId, rowId] = hitPath.slice(DB_TABLE_PATH_PREFIX.length).split("/");
    url = projectUrl(workspaceSlug, projectId, "tables", `${DB_TABLE_PATH_PREFIX}${tableId}`);
    if (rowId) params.set("row", rowId);
  } else {
    url = projectUrl(workspaceSlug, projectId, /\.html?$/i.test(hitPath) && !isHtmlPagePath(hitPath) ? "dashboards" : "pages", hitPath);
  }
  return params.size ? `${url}?${params}` : url;
}

/** The canonical top-level pages dir. Inside the Pages surface it is pure
 * chrome, so it never shows up as a folder on a page. */
const PAGES_DIR = "pages";

/** Reserved bundle files (projects.md §4) are infrastructure, not content:
 * `index.md`/`log.md` are generated listings (`_schema.md` is residue from the
 * removed file-collections feature). They must never surface as pages. */
function isReservedFile(entry: TreeEntry): boolean {
  return (
    entry.kind === "file" &&
    (entry.name === "_schema.md" || entry.name === "index.md" || entry.name === "log.md")
  );
}

export type ProjectPageItem = ContentAuthorship & {
  path: string;
  /** Display title, or `null` when the page carries only a machine slug
   * (`untitled-<ts>.md`) — the caller renders the localized "Untitled". */
  title: string | null;
  /** Folder the page lives in, `null` at the top level. */
  folder: string | null;
  /** Frontmatter `type` (`Page` unless the author declared something else). */
  type: string | null;
  /** When the file last changed. */
  updated_at?: string;
  /** The page's opening prose, for a card's preview. Absent when the page has
   * none to show — and on runtimes older than the release that added it. */
  excerpt?: string;
  /** The page's fixed shape. Absent on a flowing page — which is also how a
   * page reads on a runtime older than the release that added formats. */
  format?: FixedPageFormat;
};

/** Folder label for a bundle path — the `pages/` wrapper flattens away. */
export function pageFolder(path: string): string | null {
  const dir = path.split("/").slice(0, -1).join("/");
  if (dir === "" || dir === PAGES_DIR) return null;
  return dir.startsWith(`${PAGES_DIR}/`) ? dir.slice(PAGES_DIR.length + 1) : dir;
}

/** Display title for a page node: frontmatter title first, then the filename
 * — but never a machine slug (the runtime falls back to the filename as the
 * title, so the generated pattern has to be caught on both). */
export function pageTitle(entry: TreeEntry): string | null {
  const base = entry.name.replace(/\.(md|html?)$/i, "");
  if (entry.title && !isGeneratedTitle(entry.title)) return entry.title;
  return isGeneratedTitle(base) ? null : base;
}

/** Every page in the bundle, depth-first so a folder's pages stay together.
 * Reserved files drop out; folders contribute their contents, not themselves. */
export function listProjectPages(entries: TreeEntry[]): ProjectPageItem[] {
  const pages: ProjectPageItem[] = [];
  const walk = (nodes: TreeEntry[]): void => {
    for (const entry of nodes) {
      if (isReservedFile(entry)) continue;
      if (entry.kind === "file") {
        const page: ProjectPageItem = {
          path: entry.path,
          title: pageTitle(entry),
          folder: pageFolder(entry.path),
          type: entry.type ?? null,
        };
        // Authorship rides along exactly as given: a field the runtime did not
        // send stays absent rather than becoming a guess (§4.4).
        if (entry.created_at) page.created_at = entry.created_at;
        if (entry.created_by) page.created_by = entry.created_by;
        if (entry.created_by_kind) page.created_by_kind = entry.created_by_kind;
        if (entry.updated_at) page.updated_at = entry.updated_at;
        if (entry.excerpt) page.excerpt = entry.excerpt;
        const format = parsePageFormat(entry.format);
        if (format !== "continuous") page.format = format;
        pages.push(page);
        continue;
      }
      walk(entry.children ?? []);
    }
  };
  walk(entries);
  return pages;
}
