/**
 * Orders the toolbar's discussion avatars with Project Managers first,
 * followed by the project's other agents in their existing roster order.
 * The complete stack is a single button opening the shared conversation.
 */

/**
 * Slug shape of a member's seeded Project Manager: `project-manager-<8 hex>`,
 * or the bare `project-manager` of the single workspace-wide manager seeded
 * before the per-member split (retired, but a row may linger on a project it
 * was added to back then).
 *
 * Restated here because `src/lib/mastra/agent-slugs.ts`, where these slugs
 * are minted, pulls in `node:crypto` to hash the user id and so cannot be
 * imported into a client bundle. The test next to this file imports both and
 * checks the pattern still matches what that module produces.
 */
const PROJECT_MANAGER_SLUG_PATTERN = /^project-manager(?:-[0-9a-f]{8})?$/i;

/** Is this slug a Project Manager's (any member's, or the retired shared one)? */
export function isProjectManagerSlug(slug: string): boolean {
  return PROJECT_MANAGER_SLUG_PATTERN.test(slug);
}

/** The dock's two groups, each in the roster's own order. */
export type DockRoster<T> = {
  /** Project Managers — usually one, but every member has their own. */
  managers: T[];
  /** Everyone else on the project. */
  others: T[];
};

/** Keep each group in roster order so the combined toolbar stack is stable. */
export function splitDockRoster<T extends { slug: string }>(agents: readonly T[]): DockRoster<T> {
  const managers: T[] = [];
  const others: T[] = [];
  for (const agent of agents) {
    (isProjectManagerSlug(agent.slug) ? managers : others).push(agent);
  }
  return { managers, others };
}
