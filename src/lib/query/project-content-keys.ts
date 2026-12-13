/**
 * Which of a Project's cached queries hold CONTENT an agent can change — the
 * pages, tables, rows, bundle files, graph and search — as opposed to the
 * discussion streams that report on those changes. Pure, so the rule can be
 * tested and shared: the discussion hooks invalidate exactly these when an
 * agent's reply lands (`project-live-refresh.ts`), which is how the open
 * view catches up without a manual reload.
 *
 * Kinds are the second segment of every `projectsKeys.*` key (`keys.ts`);
 * the project id is the third. Membership and mentionables belong here too:
 * an agent can add a teammate during its turn. Only discussion queries stay
 * out, since refetching the stream from inside its own poll would loop.
 */
export const PROJECT_CONTENT_KINDS: ReadonlySet<string> = new Set([
  "detail",
  "members",
  "mentionables",
  "tree",
  "page",
  "assets",
  "db-tables",
  "db-table",
  "db-rows",
  "graph",
  "search",
  "publications",
]);

export function isProjectContentKey(queryKey: readonly unknown[], projectId: string): boolean {
  return (
    queryKey[0] === "projects" &&
    typeof queryKey[1] === "string" &&
    PROJECT_CONTENT_KINDS.has(queryKey[1]) &&
    queryKey[2] === projectId
  );
}

/** One poll's view of a discussion, as far as "did an agent just finish?" goes. */
export type DiscussionPollSnapshot = {
  /** Id of the newest agent-authored message, or null when there is none. */
  newestAgentMessageId: string | null;
  /** Agent runs still pending a reply. */
  pendingCount: number;
};

/**
 * True when the poll that produced `now` shows an agent finishing since
 * `prev`: a new agent message, or a pending run that is no longer pending
 * (a failed run may have written half its work before it failed — refetch
 * anyway). The first observation has nothing to compare against and never
 * refreshes: opening a dock must not refetch a project that hasn't changed.
 */
export function agentFinishedBetween(
  prev: DiscussionPollSnapshot | null,
  now: DiscussionPollSnapshot,
): boolean {
  if (!prev) return false;
  const replied =
    now.newestAgentMessageId !== null && now.newestAgentMessageId !== prev.newestAgentMessageId;
  const finished = now.pendingCount < prev.pendingCount;
  return replied || finished;
}
