import "server-only";

import { pullRequestStateFromGithub, type PullRequestState } from "@/lib/chat/pull-request-state";
import { isLocalEdition } from "@/lib/local-edition";
import { macPullRequestStates, type PullAnswer, type PullRef } from "@/lib/local/github-pulls";
import { mintGithubAccessToken } from "@/lib/serverless/github-oauth";

/**
 * The states of the pull requests a coding chat mentions, for its row in the
 * chat list (`/api/chat/sessions/<id>/coding-info`).
 *
 * Whose GitHub answers:
 * - The Mac app: the Mac's own `gh`, the sign-in the Mac's Claude Code and
 *   Codex open their pull requests with (`src/lib/local/github-pulls.ts`).
 * - The cloud: the agent's GitHub connection, or else the old connection of
 *   the person asking (`mintGithubAccessToken`, the same rule as the agent's
 *   own `gh`). With neither, no state is shown: GitHub without a sign-in is
 *   rate-limited per address, and every agent computer's request would share
 *   ours.
 *
 * Answers are kept for a while so the chat list does not ask GitHub on every
 * look: an open pull request briefly (it is the one that changes), a merged
 * one for long (it cannot change back), and a failed lookup for a minute.
 */
export type PullStateScope = { tenantId: string; agentId: string; userId: string };

const GITHUB_API_URL = "https://api.github.com";
const MAX_ENTRIES = 1000;
const LIFETIME: Record<PullRequestState | "unknown", number> = {
  open: 30_000,
  draft: 30_000,
  closed: 5 * 60_000,
  merged: 60 * 60_000,
  unknown: 60_000,
};

const cache = new Map<string, { state: PullRequestState | null; until: number }>();

function remember(key: string, state: PullRequestState | null, now: number) {
  cache.delete(key);
  cache.set(key, { state, until: now + LIFETIME[state ?? "unknown"] });
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

/** Exposed for tests. */
export function clearPullRequestStateCache() {
  cache.clear();
}

export async function pullRequestStates(
  scope: PullStateScope,
  pulls: PullRef[],
  lookup: (pulls: PullRef[]) => Promise<PullAnswer[]> = defaultLookup(scope),
  now = Date.now(),
): Promise<PullAnswer[]> {
  const local = isLocalEdition();
  const prefix = local ? "mac" : `${scope.tenantId}:${scope.agentId}:${scope.userId}`;
  const keyOf = (pull: PullRef) => `${prefix}|${pull.repository.toLowerCase()}#${pull.number}`;
  const known: PullAnswer[] = [];
  const missing: PullRef[] = [];
  for (const pull of pulls) {
    const hit = cache.get(keyOf(pull));
    if (hit && hit.until > now) {
      if (hit.state) known.push({ ...pull, state: hit.state });
    } else {
      missing.push(pull);
    }
  }
  if (missing.length === 0) return known;
  const found = await lookup(missing).catch(() => [] as PullAnswer[]);
  for (const pull of missing) {
    const answer = found.find((f) => f.repository.toLowerCase() === pull.repository.toLowerCase() && f.number === pull.number);
    remember(keyOf(pull), answer?.state ?? null, now);
    if (answer) known.push({ ...pull, state: answer.state });
  }
  return known;
}

function defaultLookup(scope: PullStateScope) {
  return (pulls: PullRef[]) => isLocalEdition() ? macPullRequestStates(pulls) : cloudPullRequestStates(scope, pulls);
}

async function cloudPullRequestStates(scope: PullStateScope, pulls: PullRef[]): Promise<PullAnswer[]> {
  const minted = await mintGithubAccessToken(scope.tenantId, { agentId: scope.agentId, ownerUserId: scope.userId });
  if (!minted.ok) return [];
  const answers = await Promise.all(pulls.map(async (pull) => {
    try {
      const response = await fetch(`${GITHUB_API_URL}/repos/${pull.repository}/pulls/${pull.number}`, {
        headers: {
          authorization: `Bearer ${minted.accessToken}`,
          accept: "application/vnd.github+json",
          "user-agent": "agent-os",
          "x-github-api-version": "2022-11-28",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) return null;
      const state = pullRequestStateFromGithub(await response.json());
      return state ? { ...pull, state } : null;
    } catch {
      return null;
    }
  }));
  return answers.filter((answer): answer is PullAnswer => answer !== null);
}
