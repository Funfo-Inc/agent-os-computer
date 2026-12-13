"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import * as React from "react";

import {
  connectionLaneStatusQuery,
  laneIdentity,
  laneStateFor,
  useConnectionTenantId,
} from "@/components/agents/connections-checklist";
import { useMcpConnectionsQuery } from "@/components/agents/mcp-connections";
import type { ConnectionMarkKind } from "@/components/chat/connection-chips";
import { useRuntimeAgentsFetch } from "@/components/chat/hooks";
import type { RuntimeAgentRow } from "@/components/shell/types";
import { larkAuthDomainsForAgent } from "@/lib/agents/lark-auth";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { profileConnectionState, type ProfileConnectionState } from "@/lib/connections/agent-profile-connections";
import { connectionLanesForAgent, type ConnectionLane } from "@/lib/connections/lanes";
import { attachedMcpConnections, mcpConnectionState } from "@/lib/connections/mcp-connection-state";
import { useT } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";

/**
 * The accounts an agent works with, as its profile card lists them and the
 * badge on its picture sums them up (agent-profile-card.tsx).
 *
 * They are the composer's connection chips, without their menus: the same services
 * (`connectionLanesForAgent`, the agent's tool servers), the same status
 * routes and cache, the same reading. Those routes decide who may see an
 * agent's connections, so neither surface shows a viewer anything the agent's
 * chat page would not. The cache is also the connect card's, so an account
 * connected from a card in the conversation reads as connected here at once.
 */

export type ProfileConnectionRow = {
  key: string;
  name: string;
  mark: ConnectionMarkKind;
  state: ProfileConnectionState;
  /** Who it is connected as, when the service says. */
  account: string | null;
  /**
   * The account's lane, when the agent asks for it with a connect card
   * (`request_connection`). Null for a tool server, which has no card.
   */
  lane: ConnectionLane | null;
  /** May the viewer connect it? False until the status says, and when it says no. */
  canManage: boolean;
};

/**
 * The agent's own row, from the list the shell already holds. It follows that
 * list (a picture can be drawn before the list has arrived) and never asks
 * for a newer one: the shell keeps it current. The fetch is the list's shared
 * one, used only by a view that has no list yet.
 */
export function useKnownAgent(agentSlug: string): RuntimeAgentRow | null {
  const workspaceSlug = useWorkspaceSlug();
  const fetchRuntimeAgents = useRuntimeAgentsFetch();
  const { data } = useQuery({
    queryKey: chatKeys.runtimeAgents(workspaceSlug),
    enabled: Boolean(workspaceSlug),
    staleTime: Infinity,
    queryFn: ({ signal }) => fetchRuntimeAgents(signal),
  });
  return React.useMemo(
    () => data?.agents.find((agent) => agent.slug === agentSlug) ?? null,
    [agentSlug, data],
  );
}

export function useProfileConnections(
  agent: RuntimeAgentRow | null,
  agentSlug: string,
  /** How long an answer counts as current for this surface. The default is the app's. */
  options: { staleTime?: number } = {},
): { rows: ProfileConnectionRow[]; /** Its tool servers are still on their way: the rows are not all of them yet. */ serversPending: boolean } {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const tenantId = useConnectionTenantId();
  // Without the row, the slug still names a pre-built agent's services.
  const lanes = React.useMemo(
    () => connectionLanesForAgent(agent ?? { slug: agentSlug }).filter((lane) => lane.checklistRow),
    [agent, agentSlug],
  );
  const laneReads = useQueries({
    queries: lanes.map((lane) => ({
      ...connectionLaneStatusQuery(apiFetch, tenantId, lane.id, agentSlug),
      enabled: Boolean(tenantId),
      retry: false,
      ...(options.staleTime === undefined ? {} : { staleTime: options.staleTime }),
    })),
  });
  const larkAreas = React.useMemo(
    () => larkAuthDomainsForAgent(agentSlug, agent?.template_id),
    [agent?.template_id, agentSlug],
  );
  const serverIds = agent?.mcp_client_ids ?? null;
  const hasServers = (serverIds?.length ?? 0) > 0;
  const servers = useMcpConnectionsQuery(agentSlug, hasServers);

  const rows: ProfileConnectionRow[] = lanes.map((lane, index) => {
    const read = laneReads[index];
    const status = read?.data ?? null;
    const state = profileConnectionState(
      read?.isError ? "failed" : status ? "loaded" : "loading",
      status ? laneStateFor(lane, status, lane.id === "lark" ? larkAreas : []) : null,
    );
    return {
      key: `lane:${lane.id}`,
      name: t(lane.brand),
      mark: lane.logo ? { kind: "logo", src: lane.logo } : { kind: "text" },
      state,
      account: state === "connected" ? laneIdentity(lane, status, t) : null,
      lane,
      // The chips' own reading (`connection-chips.tsx`): the route names who
      // may not, and says nothing for someone who may.
      canManage: status ? status.canManage !== false : false,
    };
  });
  if (hasServers && servers.data) {
    for (const server of attachedMcpConnections(servers.data, serverIds)) {
      rows.push({
        key: `mcp:${server.clientId} ${server.serverKey ?? ""}`,
        name: server.name,
        mark: { kind: "mcp" },
        state: profileConnectionState("loaded", mcpConnectionState(server.status)),
        // A tool server names no account: its tool count is not one.
        account: null,
        lane: null,
        canManage: false,
      });
    }
  }
  return { rows, serversPending: hasServers && servers.isPending };
}
