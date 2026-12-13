import type { NextRequest } from "next/server";

import { completeGithubOAuth, peekGithubOAuthState } from "@/lib/serverless/github-oauth";
import { oauthCallbackGate, oauthCallbackUrl } from "@/lib/oauth/callback-gate";
import { oauthResultPage } from "@/lib/oauth/callback-rules";

/**
 * OAuth callback for the per-agent GitHub connection. GitHub redirects here
 * after authorization. Unauthenticated by design — the tenant + agent are
 * carried in the HMAC-signed `state`, which maps back to exactly one in-flight
 * `tenant_llm_oauth_creds` row. Runs first-party in a top-level popup.
 *
 * A GitHub App connection (read-only, or read & write on picked repositories)
 * can land here twice: once from the consent screen
 * (`code` + `state`), and — when the token reaches no repository yet — again
 * from the app's install screen the lib bounces the popup to, carrying the
 * install state plus GitHub's `installation_id` / `setup_action` and, with
 * "request user authorization during installation" on the app, a fresh
 * `code`. The lib tells the two legs apart; this route only decides between
 * "bounce onward", "done" and "failed".
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function html(ok: boolean, message: string): Response {
  return oauthResultPage({
    ok,
    title: ok ? "GitHub connected" : "GitHub connection failed",
    message,
    messageType: "funfo:github-oauth",
  });
}

function repositoriesLine(count: number | null, verb: "read" | "work in"): string {
  if (count === null || count === 0) return "";
  return count === 1
    ? ` It can ${verb} 1 repository.`
    : ` It can ${verb} ${count} repositories.`;
}

export async function GET(request: NextRequest): Promise<Response> {
  const url = await oauthCallbackUrl(request);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const setupAction = url.searchParams.get("setup_action");
  const providerError = url.searchParams.get("error");

  if (providerError) {
    const description = url.searchParams.get("error_description");
    return html(false, description ? `${providerError}: ${description}` : providerError);
  }
  if (!state) return html(false, "Missing state in the callback.");
  // The install screen may return without a code (the app's setup redirect);
  // the consent screen never does.
  if (!code && !setupAction) return html(false, "Missing state or code in the callback.");


  // Before the code is traded for a token: the link must be fresh, and the
  // browser must be the person who started it or say yes to what it connects.
  const gate = await oauthCallbackGate({
    request,
    url,
    start: peekGithubOAuthState(state),
    providerLabel: "GitHub",
    messageType: "funfo:github-oauth",
  });
  if (gate) return gate;

  const result = await completeGithubOAuth({ state, code: code || null });
  if (!result.ok) return html(false, result.error);
  if (result.next === "install" && result.installUrl) {
    // Same popup, next screen: GitHub's repository picker for the app the
    // person consented to. It returns here with the install state.
    return Response.redirect(result.installUrl, 302);
  }
  if (result.preset === "read") {
    const repos = repositoriesLine(result.repositoryCount, "read");
    return html(
      true,
      repos
        ? `Your GitHub account is connected read-only.${repos} The agent can read code, issues, pull requests and Actions there, and cannot change anything.`
        : "Your GitHub account is connected read-only, but no repositories are selected yet. Use “Choose repositories” on the agent's page to pick them on GitHub.",
    );
  }
  if (result.preset === "write") {
    const repos = repositoriesLine(result.repositoryCount, "work in");
    return html(
      true,
      repos
        ? `Your GitHub account is connected to the repositories you picked.${repos} The agent can push, open pull requests and comment there, and cannot reach any other repository.`
        : "Your GitHub account is connected, but no repositories are selected yet. Use “Choose repositories” on the agent's page to pick them on GitHub.",
    );
  }
  return html(
    true,
    "Your GitHub account is connected. The agent can now work with repositories, issues and pull requests on its behalf.",
  );
}

/** The confirmation page posts the provider's parameters back here. */
export async function POST(request: NextRequest): Promise<Response> {
  return GET(request);
}
