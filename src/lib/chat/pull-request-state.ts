/**
 * Where a pull request a coding chat mentions stands on GitHub, as the chat's
 * row in the chat list shows it next to "PR #123".
 *
 * Shared by the page and the server; the lookups themselves are in
 * `src/lib/github/pull-request-states.ts`.
 */
export type PullRequestState = "open" | "draft" | "merged" | "closed";

export const PULL_REQUEST_STATES: readonly PullRequestState[] = ["open", "draft", "merged", "closed"];

export function isPullRequestState(value: unknown): value is PullRequestState {
  return typeof value === "string" && (PULL_REQUEST_STATES as readonly string[]).includes(value);
}

/**
 * The state from GitHub's answer to `GET /repos/{owner}/{repo}/pulls/{number}`
 * (the REST API, and `gh api` prints the same object). A merged pull request is
 * also `closed` there, so `merged` decides first. Null for anything else.
 */
export function pullRequestStateFromGithub(value: unknown): PullRequestState | null {
  if (!value || typeof value !== "object") return null;
  const pull = value as { state?: unknown; draft?: unknown; merged?: unknown; merged_at?: unknown };
  if (pull.merged === true || (typeof pull.merged_at === "string" && pull.merged_at)) return "merged";
  if (pull.state === "closed") return "closed";
  if (pull.state === "open") return pull.draft === true ? "draft" : "open";
  return null;
}
