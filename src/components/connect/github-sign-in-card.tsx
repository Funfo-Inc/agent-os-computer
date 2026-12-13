"use client";

import * as React from "react";

import { CliSignInPanel, useComputerSignIn } from "@/components/connect/cli-sign-in-panel";
import type { ComputerSignInAction, SignInLaneStatus } from "@/lib/connections/computer-sign-in-view";
import { useT } from "@/lib/i18n";
import { settingsKeys } from "@/lib/query/keys";

/**
 * GitHub for an agent in the Mac app: GitHub's own sign-in (`gh auth login`),
 * made on the agent computer with a one-time code typed at
 * github.com/login/device. The Mac app has no GitHub app of ours to send the
 * person through, and needs none: `gh` keeps the sign-in in the agent's own
 * folder on the agent computer, and nothing is stored in the database.
 *
 * Query key and route are the `github` lane's, so the connections checklist
 * row and this card share one fetch.
 */
export function GithubSignInCard({ agentSlug }: { agentSlug: string }) {
  const t = useT();
  const agent = encodeURIComponent(agentSlug);
  const signIn = useComputerSignIn<SignInLaneStatus>({
    queryKey: settingsKeys.runtime(`connections:github:${agentSlug}`),
    statusUrl: React.useCallback(
      (id: string) => `/api/admin/tenants/${id}/connections/github?agent=${agent}`,
      [agent],
    ),
    step: React.useCallback(
      (id: string, action: ComputerSignInAction, text?: string) => ({
        url: `/api/admin/tenants/${id}/connections/github`,
        body: { agentSlug, action, ...(text ? { text } : {}) },
      }),
      [agentSlug],
    ),
    signOutUrl: React.useCallback(
      (id: string) => `/api/admin/tenants/${id}/connections/github?agent=${agent}`,
      [agent],
    ),
  });
  return (
    <CliSignInPanel
      tool="GitHub"
      vendor="GitHub"
      status={signIn.data}
      busy={signIn.busy}
      error={signIn.error}
      onAction={signIn.send}
      intro={t(
        "This agent works in your GitHub repositories as you: it can read and push to what your account can, and open pull requests. Sign in with the one-time code GitHub shows below.",
      )}
    />
  );
}
