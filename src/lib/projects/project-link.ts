/**
 * Agents hand out Project links with no workspace in them —
 * `<app>/projects/<id>/pages/…` from the runtime's `projectContentUrl` — so a
 * link survives an agent computer rename. Opening one has to put the
 * workspace back, and the project decides which: project ids belong to one
 * agent computer, while the reader may be a member of several and was last
 * active in whichever tab rendered most recently.
 *
 * Pure: the route that re-roots the link does the lookup.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The project a workspace-less path names (`["projects", "<id>", …]`), or
 * null when the path isn't a project link.
 */
export function projectIdFromWorkspacelessPath(segments: readonly string[]): string | null {
  const [module, projectId] = segments;
  if (module !== "projects" || !projectId || !UUID_RE.test(projectId)) return null;
  return projectId.toLowerCase();
}
