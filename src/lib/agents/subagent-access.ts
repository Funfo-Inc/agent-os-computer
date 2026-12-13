/**
 * Which subagent picks a save is allowed to introduce.
 *
 * Delegation is a RUN: an `agent-<slug>` tool hands work to that agent and gets
 * its output back. Agent *config* is visible workspace-wide (the clone gallery
 * reads every row), so without this rule anyone who may edit an agent could
 * wire a teammate's private agent in as a subagent and read through it —
 * routing around the run grants in `run-access.ts`. The Subagents tab only
 * offers runnable agents; this is the same rule on the save path, where the
 * request body is whatever the caller sent.
 *
 * Only *newly added* slugs are checked. A list that already contains a
 * restricted slug stays saveable so unrelated edits (and the UI's
 * echo-back-the-other-lists save) don't dead-end on an inherited pick — e.g. an
 * admin editing a shared agent whose roster a member set up. Removing one is
 * always allowed; re-adding it is not.
 *
 * Pure module (unit-tested); the DB-backed guard lives in
 * `src/lib/api/subagent-guard.ts`.
 */

export type SubagentRunAccess = {
  /** Slugs the user may run (`canRunAgentSync` over the tenant's agents). */
  runnable: ReadonlySet<string>;
  /**
   * Slugs whose run access can't be decided — no control-plane row exists yet
   * (a just-created agent is mirrored on the next agents read). Not this
   * rule's call to make:
   * allowed, and the runtime still rejects slugs that exist nowhere.
   */
  unknown?: ReadonlySet<string>;
};

export function forbiddenSubagentSlugs(params: {
  /** The full replacement list the caller wants to save. */
  requested: readonly string[];
  /** The agent's currently saved list — these are grandfathered. */
  current: readonly string[];
} & SubagentRunAccess): string[] {
  const held = new Set(params.current);
  const seen = new Set<string>();
  return params.requested.filter((slug) => {
    if (held.has(slug) || params.runnable.has(slug) || params.unknown?.has(slug)) return false;
    if (seen.has(slug)) return false;
    seen.add(slug);
    return true;
  });
}

/**
 * The subset of a COPIED roster the new owner may keep. A clone is owned by
 * and private to the member who took it, so a roster entry pointing at someone
 * else's private agent would let the clone delegate — and read — where its
 * owner has no access. Nothing is grandfathered here: every entry is new to
 * this agent. Order and duplicates are preserved; the caller decides whether a
 * drop is worth reporting.
 */
export function runnableSubagentSlugs(
  params: { requested: readonly string[] } & SubagentRunAccess,
): string[] {
  const denied = new Set(forbiddenSubagentSlugs({ ...params, current: [] }));
  return params.requested.filter((slug) => !denied.has(slug));
}
