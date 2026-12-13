"use client";

import type { PreviewAnswer } from "@/lib/local/preview-programs";

/**
 * The servers agents are running now, as the Mac app lists them
 * (`/api/local/preview`). One cached answer for everything that shows them:
 * the Browser tab's button beside the address, and the marks in the chat list.
 */
export const LOCAL_PREVIEW_KEY = ["local-preview"] as const;

export async function readLocalPreview(signal?: AbortSignal): Promise<PreviewAnswer> {
  const response = await fetch("/api/local/preview", { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`The preview list answered ${response.status}`);
  return (await response.json()) as PreviewAnswer;
}

/** A fetch that knows the workspace (`useWorkspaceApi`). */
export type WorkspaceFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** In the cloud: one chat's list, for its Browser tab only. */
export function agentServersKey(agentSlug: string, threadId: string | null) {
  return ["agent-servers", agentSlug, threadId] as const;
}

/**
 * In the cloud: the servers a chat's agent is running that this person may
 * see (`/api/agents/<agent>/servers`). Asked only while the tab's live view
 * is connected, which the route takes as the computer being up (`live=1`).
 */
export async function readAgentServers(
  apiFetch: WorkspaceFetch,
  agentSlug: string,
  threadId: string,
  signal?: AbortSignal,
): Promise<PreviewAnswer> {
  const query = new URLSearchParams({ thread: threadId, live: "1" });
  const response = await apiFetch(`/api/agents/${encodeURIComponent(agentSlug)}/servers?${query}`, {
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`The server list answered ${response.status}`);
  return (await response.json()) as PreviewAnswer;
}
