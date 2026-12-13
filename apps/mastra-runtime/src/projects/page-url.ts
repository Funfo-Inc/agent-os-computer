/**
 * Web links to Project content, for the tools that hand a result back to an
 * agent (`project_upsert`, `project_search`). An agent that just filed a Page
 * has no other way to produce one: the app's base URL lives in this process's
 * env, not in any prompt, and the shell's path shape is not something to teach
 * a model to guess — the Pages tab and the bundle path BOTH start with
 * `pages`, so the real link doubles it (`/pages/pages/clip-….md`) and an
 * invented one drops it.
 *
 * The link deliberately carries no workspace slug. `/projects/<id>/…` is a
 * workspace-less module path: the app re-roots it onto the reader's own
 * workspace (`src/app/[workspaceSlug]/[[...slug]]/page.tsx`), which also means
 * it survives a workspace rename. Mirrors `projectSearchHitUrl` in
 * `src/components/projects/project-paths.ts` — keep the two in sync.
 */

import { DB_TABLE_DOC_PREFIX } from "./tables-index.js";

/** Percent-encode each path segment, leaving the `/` separators intact — the
 * shell decodes segment by segment. */
function encodeSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Deep link to one piece of Project content, or `null` when this runtime has
 * no `APP_URL` configured (older provisioning) — callers surface the absence
 * rather than a guess.
 *
 * `bundlePath` is what the Project tools speak: a Page's bundle path
 * (`pages/clip-2026-08-26-slack-code.md`) or a database-Table search doc
 * (`~<tableId>`, `~<tableId>/<rowId>`). A row link opens its Table — the grid
 * is the only surface a row has.
 */
export function projectContentUrl(
  appBaseUrl: string | null,
  projectId: string,
  bundlePath: string,
): string | null {
  if (!appBaseUrl) return null;
  const base = appBaseUrl.replace(/\/+$/, "");
  const project = `${base}/projects/${encodeURIComponent(projectId)}`;
  if (bundlePath.startsWith(DB_TABLE_DOC_PREFIX)) {
    const tableId = bundlePath.slice(DB_TABLE_DOC_PREFIX.length).split("/")[0] ?? "";
    return `${project}/tables/${encodeSegments(`${DB_TABLE_DOC_PREFIX}${tableId}`)}`;
  }
  return `${project}/pages/${encodeSegments(bundlePath)}`;
}
