import "server-only";

import { execFile } from "node:child_process";

import { isGithubRepository } from "@/lib/chat/coding-repository";
import { isPullRequestState, pullRequestStateFromGithub, type PullRequestState } from "@/lib/chat/pull-request-state";

import { findCliBinary } from "./find-cli";
import { bridgeRequest, hostBridge } from "./host-bridge";

export type PullRef = { repository: string; number: number };
export type PullAnswer = PullRef & { state: PullRequestState };

/**
 * Pull request states as the Mac's own GitHub CLI (`gh`) sees them.
 *
 * In the Mac app a coding run in a folder on the Mac is the Mac's own Claude
 * Code or Codex, which opens its pull requests with the Mac's `gh`. So the same
 * `gh` is asked here, with the sign-in the person made on the Mac. Only the
 * state comes back: no token leaves `gh`.
 *
 * Inside the Mac app's VM the Mac app runs `gh` (`/host/github/pulls`,
 * Bridge.swift). When the web app runs on the Mac itself (`local/up.sh`) it
 * runs `gh` directly. A Mac without `gh`, or an app from before this, answers
 * with nothing, and the chat list shows the pull request without a state.
 */
export async function macPullRequestStates(pulls: PullRef[]): Promise<PullAnswer[]> {
  if (pulls.length === 0) return [];
  if (hostBridge()) {
    const answer = await bridgeRequest<{ pulls?: unknown }>("/host/github/pulls", { pulls }, 15_000).catch(() => null);
    return Array.isArray(answer?.pulls) ? answer.pulls.filter(isPullAnswer) : [];
  }
  const gh = await findCliBinary("gh");
  if (!gh) return [];
  const answers = await Promise.all(pulls.map(async (pull) => {
    const state = pullRequestStateFromGithub(await ghApi(gh, `repos/${pull.repository}/pulls/${pull.number}`));
    return state ? { ...pull, state } : null;
  }));
  return answers.filter((answer): answer is PullAnswer => answer !== null);
}

function ghApi(gh: string, path: string): Promise<unknown> {
  return new Promise((resolve) => {
    execFile(gh, ["api", path], { timeout: 10_000, maxBuffer: 2_000_000 }, (error, stdout) => {
      if (error) return resolve(null);
      try {
        resolve(JSON.parse(stdout));
      } catch {
        resolve(null);
      }
    });
  });
}

function isPullAnswer(value: unknown): value is PullAnswer {
  if (!value || typeof value !== "object") return false;
  const pull = value as Record<string, unknown>;
  return isGithubRepository(pull.repository) && Number.isSafeInteger(pull.number) && (pull.number as number) > 0
    && isPullRequestState(pull.state);
}
