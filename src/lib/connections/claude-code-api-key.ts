import "server-only";

import { isRuntimeAsleepResponse, tenantRuntimeFetch } from "@/lib/runtime/client";

import { parseClaudeCodeApiKey, type ClaudeCodeApiKeyState } from "./claude-code-api-key-view";

export { withClaudeCodeApiKey, type ClaudeCodeApiKeyState } from "./claude-code-api-key-view";

/**
 * Ask the agent computer whether this agent's Claude Code can run on its
 * Anthropic API key (claude-code-api-key-view.ts). Null when it isn't known:
 * the agent computer is asleep (looking at a card must not wake it), predates
 * this (404), or did not answer.
 */
export async function readClaudeCodeApiKey(
  tenantId: string,
  agentSlug: string,
): Promise<ClaudeCodeApiKeyState | null> {
  try {
    const { response } = await tenantRuntimeFetch(
      tenantId,
      `/admin/claude-code/api-key?agent=${encodeURIComponent(agentSlug)}`,
      { method: "GET", passive: true },
    );
    if (isRuntimeAsleepResponse(response) || !response.ok) return null;
    return parseClaudeCodeApiKey(await response.json().catch(() => null));
  } catch {
    return null;
  }
}
