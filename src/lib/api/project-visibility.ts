/**
 * Who may **see** a Project (docs/architecture/projects.md §5). Pure helpers,
 * split from the server-only `projects.ts` so they can be unit-tested — same
 * pattern as src/lib/api/public-pages-helpers.ts.
 *
 * This is the list-level twin of `projectCapabilitiesForUser`'s `canRead`:
 * everyone — workspace owners and admins included — sees only the Projects
 * they are a member of. The two must agree. A listing that is wider than the
 * per-Project check is not a cosmetic bug — it hands someone nobody added to a
 * Project its name, its id, and a working deep link, and the shell around that
 * link then renders as if they belonged there.
 */

import type { ProjectRole } from "./projects";

/** A `project_members` row reduced to what visibility needs. */
export type ProjectMembershipRow = {
  project_id: string | null;
  member_kind: string | null;
  user_id: string | null;
};

/**
 * Project ids `userId` is personally a member of, from `project_members` rows.
 *
 * Agent rows never count. An agent being a member says nothing about whether
 * the human reading this list was added to the Project — and every workspace
 * has agents that are members of Projects their operator's teammates cannot
 * see.
 */
export function memberProjectIds(
  rows: readonly ProjectMembershipRow[],
  userId: string,
): Set<string> {
  const ids = new Set<string>();
  for (const row of rows) {
    if (!isOwnMembership(row, userId)) continue;
    if (row.project_id) ids.add(row.project_id);
  }
  return ids;
}

function isOwnMembership(row: ProjectMembershipRow, userId: string): boolean {
  return row.member_kind === "user" && Boolean(row.user_id) && row.user_id === userId;
}

/**
 * `userId`'s own role on one Project, from that Project's membership rows, or
 * null when they are not a member of it.
 *
 * `GET /api/projects` asks the database for the caller's own row only, and
 * still passes what comes back through here. That query's filter is easy to
 * lose in an edit: without it the rows still arrive and still typecheck, and
 * every member would be listed every Project in the agent computer, each with
 * someone else's role. This check is the one with tests.
 */
export function ownProjectRole(
  rows: readonly (ProjectMembershipRow & { role: string | null })[],
  userId: string,
): ProjectRole | null {
  const role = rows.find((row) => isOwnMembership(row, userId))?.role;
  return role === "viewer" || role === "contributor" || role === "owner" ? role : null;
}

/**
 * The subset of `projects` the caller may see: the ones they are a member of.
 * Workspace role grants nothing here — an owner/admin who was never invited
 * does not see the Project (§5). Order is preserved, so callers keep whatever
 * sort the query asked for.
 */
export function visibleProjects<T extends { id: string }>(
  projects: readonly T[],
  opts: { memberProjectIds: ReadonlySet<string> },
): T[] {
  return projects.filter((project) => opts.memberProjectIds.has(project.id));
}
