/**
 * GitHub consent presets — the client-safe half of the `github` lane's scope
 * model. The server half (which GitHub app serves each preset, the install
 * round-trip) is src/lib/serverless/github-oauth.ts; the card copy per preset
 * is the lane's `oauthCard.presets` in lanes.ts.
 *
 *   `repo`  Full access. Rides the classic OAuth App: the agent acts as the
 *           connected account with everything that account can already see
 *           and change — write access included, in every organization.
 *   `read`  Read-only, on the repositories picked on GitHub. Rides a GitHub
 *           App whose permissions are all read-only. The person still
 *           authorizes as themselves, but the token is capped at the app's
 *           permissions and reaches only the repositories the app is
 *           installed on — which they pick on GitHub's own install screen
 *           during connect.
 *   `write` Read & write, on the repositories picked on GitHub. The same
 *           shape as `read`, through a second GitHub App whose permissions
 *           include writing code, issues and pull requests: it can push to
 *           the picked repositories and to nothing else.
 *
 * Which presets are AVAILABLE depends on which apps the operator registered
 * (`availablePresets` on the lane status — the card offers a choice only when
 * more than one is); the one a card starts on is `pickOauthPreset` in lanes.ts.
 */
export const GITHUB_SCOPE_SETS = ["repo", "read", "write"] as const;
export type GithubScopeSet = (typeof GITHUB_SCOPE_SETS)[number];

export function isGithubScopeSet(value: unknown): value is GithubScopeSet {
  return typeof value === "string" && (GITHUB_SCOPE_SETS as readonly string[]).includes(value);
}

/**
 * Presets served by a GitHub App: their tokens reach only the repositories the
 * app is installed on, picked on GitHub's install screen.
 */
export function isSelectedRepositoriesPreset(preset: GithubScopeSet): boolean {
  return preset === "read" || preset === "write";
}
