"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";

import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import type { McpConnection } from "@/lib/connections/mcp-connection-state";
import { onOAuthPopupResult } from "@/lib/oauth/popup-result";
import { agentsKeys } from "@/lib/query/keys";

/**
 * THIS AGENT's runtime-lane MCP connections on ONE shared React Query key:
 * the detail page's Connections tab, its unauthorized-count badge and the
 * composer's connection chips all read this cache, so a refresh from any of
 * them — the tab's Refresh button, the OAuth popup's postMessage, the
 * window-focus refetch after consent finished in another tab — updates all
 * of them. (They used to hold independent useState snapshots, which let the
 * amber badge go stale and contradict an all-green checklist.)
 *
 * Sourced from the control plane (/api/agents/mcp-connections →
 * agent_mcp_servers), no runtime call, so it works whether the tenant's
 * agent computer is awake or asleep. Statuses are resolved per-agent
 * (per-agent auth): a cloned agent reads as unconnected until it is
 * authorized itself, even while its source's connection is active.
 */
export function useMcpConnectionsQuery(agentSlug: string, enabled = true) {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  return useQuery({
    queryKey: agentsKeys.mcpConnections(workspaceSlug ?? "current", agentSlug),
    enabled,
    queryFn: async ({ signal }): Promise<McpConnection[]> => {
      const res = await apiFetch(
        `/api/agents/mcp-connections?agent=${encodeURIComponent(agentSlug)}`,
        { cache: "no-store", signal },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      const data = (await res.json()) as { connections?: McpConnection[] };
      return data.connections ?? [];
    },
  });
}

const MCP_OAUTH_MESSAGE_TYPES = ["funfo:mcp-oauth", "funfo:oauth"] as const;

/**
 * Refetch when an OAuth popup reports back: the callback page tells the app
 * ("funfo:mcp-oauth"; the older "funfo:oauth" too, `popup-result.ts`), so the
 * surface that launched the sign-in — and every other one on the same
 * cache — flips to connected without a reload.
 */
export function useMcpOauthCallbackRefetch(refetch: () => unknown, enabled = true): void {
  React.useEffect(() => {
    if (!enabled) return;
    return onOAuthPopupResult(MCP_OAUTH_MESSAGE_TYPES, () => void refetch());
  }, [enabled, refetch]);
}

/**
 * Start the consent flow for one MCP connection on behalf of `agentSlug`:
 * the control plane mints the authorization URL — scoped to THIS agent's own
 * connection row, so signing in on a clone authorizes the clone, never the
 * source agent — and the provider's page opens in a new tab. Resolves once
 * the tab is open; the grant itself lands later through
 * `useMcpOauthCallbackRefetch`. Throws with the route's error text when no
 * URL can be minted (no row, forbidden, provider metadata unreachable).
 */
export async function startMcpSignIn(
  apiFetch: ReturnType<typeof useWorkspaceApi>,
  conn: Pick<McpConnection, "clientId" | "serverKey">,
  agentSlug: string,
): Promise<void> {
  const res = await apiFetch("/api/agents/tools/mcp-clients/oauth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientId: conn.clientId,
      serverKey: conn.serverKey ?? undefined,
      agentSlug,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    authorizationUrl?: string;
    error?: string;
  };
  if (!res.ok) throw new Error(body.error ?? `reconnect ${res.status}`);
  if (body.authorizationUrl) {
    // NO `noopener`/`noreferrer`: the OAuth callback page notifies us via
    // `window.opener.postMessage` ("funfo:mcp-oauth"), which those flags
    // would sever — the row would then stay stale until a manual reload.
    window.open(body.authorizationUrl, "_blank");
  }
}

/**
 * Sign `agentSlug` out of one MCP connection: its own grant's tokens are
 * stripped, the client registration is kept, and the row goes back to
 * "Sign in". Throws with the route's error text.
 */
export async function disconnectMcpSignIn(
  apiFetch: ReturnType<typeof useWorkspaceApi>,
  conn: Pick<McpConnection, "clientId" | "serverKey">,
  agentSlug: string,
): Promise<void> {
  const res = await apiFetch("/api/agents/tools/mcp-clients/oauth", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientId: conn.clientId,
      serverKey: conn.serverKey ?? undefined,
      agentSlug,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `disconnect ${res.status}`);
}
